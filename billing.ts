/**
 * Subscrições e pagamentos.
 *
 * Regras de segurança:
 *  - Nenhuma subscrição é activada por clique do utilizador.
 *  - A activação ocorre apenas por webhook autenticado por assinatura HMAC
 *    (com protecção contra repetição) ou por confirmação manual auditada
 *    com referência do extracto do provedor.
 *  - Sem credenciais do provedor, o pagamento fica «pendente» e nada é activado.
 */
import { db } from "@/db";
import { payments, paymentWebhookEvents, subscriptions } from "@/db/schema";
import { and, desc, eq, or } from "drizzle-orm";
import { ApiError, requireAuth, type Ctx } from "../http";
import { paymentInitSchema } from "@/lib/validation";
import { PAYMENT_PROVIDERS, PLANS, type PlanKey, type PaymentProviderKey } from "@/lib/constants";
import { paymentReference, sha256, verifyHmac } from "@/lib/crypto";
import { activateSubscription, audit, getActiveSubscription, notify, paymentProviderConfigured } from "../services";
import { expireSubscriptions } from "../services";

export const billingRoutes = [
  {
    method: "GET" as const,
    path: "/billing/plans",
    handler: async () => ({
      plans: Object.values(PLANS),
      providers: Object.values(PAYMENT_PROVIDERS).map((p) => ({
        key: p.key,
        name: p.name,
        configured: paymentProviderConfigured(p.key),
        requiredEnv: p.envVars,
      })),
      note: "Todos os planos dão acesso às mesmas funcionalidades; apenas muda a duração. Não existe renovação automática.",
    }),
  },
  {
    method: "GET" as const,
    path: "/billing/subscription",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      await expireSubscriptions(u.id);
      const [current, history, txs] = await Promise.all([
        getActiveSubscription(u.id),
        db.select().from(subscriptions).where(eq(subscriptions.userId, u.id)).orderBy(desc(subscriptions.createdAt)).limit(20),
        db.select().from(payments).where(eq(payments.userId, u.id)).orderBy(desc(payments.createdAt)).limit(30),
      ]);
      return { subscription: current, history, payments: txs };
    },
  },
  {
    method: "POST" as const,
    path: "/billing/payments",
    auth: true,
    rate: { limit: 6, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const data = paymentInitSchema.parse(c.body);
      const plan = PLANS[data.plan as PlanKey];
      const provider = PAYMENT_PROVIDERS[data.provider as PaymentProviderKey];
      const reference = paymentReference(provider.key.toUpperCase().slice(0, 3));
      const configured = paymentProviderConfigured(provider.key);

      const [payment] = await db
        .insert(payments)
        .values({
          userId: u.id,
          provider: provider.key,
          plan: plan.key,
          amountMtn: plan.priceMtn,
          reference,
          phone: data.phone,
          status: "pending",
        })
        .returning();

      await audit({
        actorId: u.id,
        action: "pagamento_iniciado",
        targetType: "payment",
        targetId: payment.id,
        details: { provider: provider.key, plan: plan.key, amount: plan.priceMtn, reference },
        ip: c.ip,
      });

      if (!configured) {
        return {
          payment,
          providerConfigured: false,
          requiredEnv: provider.envVars,
          message: `O provedor ${provider.name} não está configurado neste servidor. O pagamento ficou registado como pendente e nenhuma subscrição foi activada. O administrador tem de configurar: ${provider.envVars.join(", ")}.`,
        };
      }

      // Adaptador genérico: o endpoint e o formato devem ser validados com a API oficial do provedor.
      const base = (process.env[`${provider.key.toUpperCase()}_API_BASE_URL`] as string).replace(/\/$/, "");
      try {
        const res = await fetch(`${base}/payments`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env[`${provider.key.toUpperCase()}_API_KEY`]}`,
          },
          body: JSON.stringify({
            reference,
            amount: plan.priceMtn,
            currency: "MZN",
            phone: data.phone,
            description: `EDUCA MOZ — ${plan.name}`,
            callback_url: `${c.url.origin}/api/billing/webhook/${provider.key}`,
          }),
        });
        const text = await res.text();
        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(text);
        } catch {
          payload = { raw: text.slice(0, 500) };
        }
        if (!res.ok) {
          await db
            .update(payments)
            .set({ status: "failed", rawPayload: payload, updatedAt: new Date() })
            .where(eq(payments.id, payment.id));
          throw new ApiError(502, `O provedor ${provider.name} recusou o pedido (${res.status}).`, "provedor_recusou", {
            ...payload,
            paymentId: payment.id,
            reference,
          });
        }
        const externalRef = String(payload.transactionId ?? payload.id ?? payload.reference ?? "");
        const [updated] = await db
          .update(payments)
          .set({ externalRef: externalRef || null, rawPayload: payload, updatedAt: new Date() })
          .where(eq(payments.id, payment.id))
          .returning();
        return {
          payment: updated,
          providerConfigured: true,
          message: "Pedido enviado ao provedor. A subscrição só será activada após a confirmação do pagamento pelo provedor.",
        };
      } catch (e) {
        if (e instanceof ApiError) throw e;
        await db.update(payments).set({ status: "failed", updatedAt: new Date() }).where(eq(payments.id, payment.id));
        throw new ApiError(502, `Não foi possível contactar o provedor ${provider.name}: ${(e as Error).message}`, "provedor_indisponivel", {
          paymentId: payment.id,
          reference,
        });
      }
    },
  },
  {
    method: "POST" as const,
    path: "/billing/webhook/:provider",
    public: true,
    rawBody: true,
    rate: { limit: 60, windowMs: 60_000 },
    handler: async (c: Ctx) => {
      const providerKey = c.params.provider as PaymentProviderKey;
      const provider = PAYMENT_PROVIDERS[providerKey];
      if (!provider) throw new ApiError(404, "Provedor desconhecido");
      const secret = process.env[`${providerKey.toUpperCase()}_WEBHOOK_SECRET`];
      if (!secret) throw new ApiError(503, "Webhook não configurado (falta o segredo do provedor)", "nao_configurado");

      const raw = c.rawBody ?? "";
      const signature =
        c.req.headers.get("x-signature") ??
        c.req.headers.get(`x-${providerKey}-signature`) ??
        c.req.headers.get("x-hub-signature-256");
      const signatureValid = verifyHmac(secret, raw, signature);

      let payload: Record<string, any> = {};
      try {
        payload = raw ? JSON.parse(raw) : {};
      } catch {
        throw new ApiError(400, "JSON inválido");
      }
      const eventId = String(payload.id ?? payload.eventId ?? payload.transactionId ?? sha256(raw).slice(0, 32));

      // A assinatura é verificada antes de qualquer processamento (incluindo repetições).
      if (!signatureValid) {
        await db
          .insert(paymentWebhookEvents)
          .values({ provider: providerKey, eventId, signatureValid: false, payload, status: "rejected" })
          .onConflictDoNothing();
        await audit({ action: "webhook_assinatura_invalida", targetType: "payment_provider", targetId: providerKey, details: { eventId }, ip: c.ip });
        throw new ApiError(401, "Assinatura inválida", "assinatura_invalida");
      }

      // Protecção contra repetição (idempotência)
      const inserted = await db
        .insert(paymentWebhookEvents)
        .values({ provider: providerKey, eventId, signatureValid: true, payload, status: "received" })
        .onConflictDoNothing()
        .returning();

      if (!inserted.length) {
        return { ok: true, status: "duplicate" };
      }

      const reference = String(payload.reference ?? "");
      const externalRef = String(payload.transactionId ?? payload.id ?? "");
      const [payment] = await db
        .select()
        .from(payments)
        .where(
          reference
            ? or(eq(payments.reference, reference), eq(payments.externalRef, externalRef))
            : eq(payments.externalRef, externalRef),
        )
        .limit(1);
      if (!payment) {
        await db.update(paymentWebhookEvents).set({ status: "rejected" }).where(eq(paymentWebhookEvents.id, inserted[0].id));
        throw new ApiError(404, "Pagamento não encontrado");
      }
      if (payment.status === "confirmed") {
        await db.update(paymentWebhookEvents).set({ status: "duplicate" }).where(eq(paymentWebhookEvents.id, inserted[0].id));
        return { ok: true, status: "already_confirmed" };
      }

      const status = String(payload.status ?? "").toLowerCase();
      const success = ["success", "successful", "completed", "confirmed", "paid"].includes(status);
      const amount = Number(payload.amount ?? payment.amountMtn);
      if (success && amount !== payment.amountMtn) {
        await db.update(paymentWebhookEvents).set({ status: "rejected" }).where(eq(paymentWebhookEvents.id, inserted[0].id));
        throw new ApiError(400, "O valor confirmado não corresponde ao valor do pagamento", "valor_divergente");
      }

      if (success) {
        await db
          .update(payments)
          .set({
            status: "confirmed",
            signatureVerified: true,
            externalRef: externalRef || payment.externalRef,
            rawPayload: payload,
            confirmedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(payments.id, payment.id));
        const sub = await activateSubscription({ userId: payment.userId, plan: payment.plan as PlanKey, paymentId: payment.id });
        await db.update(payments).set({ rawPayload: { ...payload, subscriptionId: sub.id } }).where(eq(payments.id, payment.id));
        await audit({
          action: "pagamento_confirmado",
          targetType: "payment",
          targetId: payment.id,
          details: { provider: providerKey, eventId, amount, subscriptionId: sub.id },
          ip: c.ip,
        });
      } else {
        await db
          .update(payments)
          .set({ status: "failed", rawPayload: payload, updatedAt: new Date() })
          .where(eq(payments.id, payment.id));
        await notify({
          userId: payment.userId,
          type: "pagamento_falhado",
          title: "Pagamento não confirmado",
          body: `O provedor ${provider.name} comunicou que o pagamento ${payment.reference} não foi concluído.`,
          link: "/subscricao",
          essential: true,
        });
      }
      await db.update(paymentWebhookEvents).set({ status: "processed" }).where(eq(paymentWebhookEvents.id, inserted[0].id));
      return { ok: true, status: success ? "confirmed" : "failed" };
    },
  },
];

void and;
