/** Certificados: consulta, verificação pública e QR Code. */
import { db } from "@/db";
import { certificates, profiles } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { ApiError, requireAuth, type Ctx } from "../http";

export const certificateRoutes = [
  {
    method: "GET" as const,
    path: "/certificates",
    auth: true,
    handler: async (c: Ctx) => {
      const u = requireAuth(c);
      const rows = await db
        .select()
        .from(certificates)
        .where(eq(certificates.userId, u.id))
        .orderBy(desc(certificates.issuedAt));
      return { certificates: rows };
    },
  },
  {
    method: "GET" as const,
    path: "/certificates/verify/:code",
    handler: async (c: Ctx) => {
      const code = c.params.code.trim().toUpperCase();
      const [cert] = await db.select().from(certificates).where(eq(certificates.code, code)).limit(1);
      if (!cert) return { valid: false, message: "Não existe nenhum certificado com este código." };
      const [profile] = await db.select().from(profiles).where(eq(profiles.userId, cert.userId)).limit(1);
      return {
        valid: !cert.revoked,
        certificate: {
          code: cert.code,
          title: cert.title,
          kind: cert.kind,
          description: cert.description,
          issuedAt: cert.issuedAt,
          revoked: cert.revoked,
          revokedReason: cert.revokedReason,
          isDemo: cert.isDemo,
          holder: profile?.fullName ?? "Titular",
        },
        disclaimer:
          "Este certificado é emitido pela plataforma EDUCA MOZ e não equivale a um diploma oficial reconhecido pelo Estado.",
      };
    },
  },
  {
    method: "GET" as const,
    path: "/certificates/:code/qr",
    handler: async (c: Ctx) => {
      const code = c.params.code.trim().toUpperCase();
      const [cert] = await db.select().from(certificates).where(eq(certificates.code, code)).limit(1);
      if (!cert) throw new ApiError(404, "Certificado não encontrado");
      const QRCode = (await import("qrcode")).default;
      const url = `${c.url.origin}/certificados/verificar/${encodeURIComponent(cert.code)}`;
      const svg = await QRCode.toString(url, { type: "svg", margin: 1, width: 180, color: { dark: "#123B70", light: "#FFFFFF" } });
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" } });
    },
  },
];
