"use client";

import { useState } from "react";
import { AppShell } from "@/components/AppShell";
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Input, Select, Spinner, Tabs } from "@/components/ui";
import { useAuth, useToast } from "@/components/Providers";
import { api, ClientApiError, fmtDateTime, useApi } from "@/lib/client";

export default function AdminConfiguracoesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [tab, setTab] = useState("integracoes");
  const { data: settings } = useApi<{ integrations: any[] }>(tab === "integracoes" ? "/api/admin/settings" : null, [tab]);
  const { data: audit } = useApi<{ logs: any[] }>(tab === "auditoria" ? "/api/admin/audit" : null, [tab]);
  const { data: outbox } = useApi<{ messages: any[] }>(tab === "outbox" ? "/api/admin/outbox" : null, [tab]);
  const { data: certs, reload: reloadCerts } = useApi<{ certificates: any[] }>(tab === "certificados" ? "/api/admin/certificates" : null, [tab]);
  const [certForm, setCertForm] = useState({ userId: "", title: "", kind: "programa" });
  const [subjectName, setSubjectName] = useState("");

  return (
    <AppShell title="Configurações e auditoria">
      <Tabs
        tabs={[
          { key: "integracoes", label: "Integrações" },
          { key: "auditoria", label: "Auditoria" },
          { key: "outbox", label: "Caixa de saída" },
          { key: "certificados", label: "Certificados" },
          { key: "disciplinas", label: "Disciplinas" },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === "integracoes" && (
        <div className="space-y-3">
          <Alert tone="info">
            As credenciais são configuradas apenas no servidor, através de variáveis de ambiente. Nunca são expostas no navegador. Consulta{" "}
            <code>docs/CONFIGURACAO.md</code> para os passos de configuração.
          </Alert>
          {!settings && <Spinner />}
          {settings?.integrations.map((i) => (
            <Card key={i.key}>
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-brand">{i.label}</h3>
                <Badge tone={i.configured ? "green" : "amber"}>{i.configured ? "Configurado" : "Não configurado"}</Badge>
              </div>
              <p className="mt-1 text-sm text-slate-600">{i.docs}</p>
              {!i.configured && <p className="mt-1 text-xs text-amber-700">Variáveis em falta: <code>{i.missing.join(", ")}</code></p>}
            </Card>
          ))}
        </div>
      )}

      {tab === "auditoria" && (
        <Card>
          <h2 className="font-bold text-brand">Registos de auditoria</h2>
          {!audit && <Spinner />}
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
                  <th className="py-2">Data</th>
                  <th>Actor</th>
                  <th>Acção</th>
                  <th>Alvo</th>
                  <th>Detalhes</th>
                </tr>
              </thead>
              <tbody>
                {audit?.logs.map((l) => (
                  <tr key={l.id} className="border-b border-slate-100 align-top">
                    <td className="whitespace-nowrap py-2 text-xs">{fmtDateTime(l.createdAt)}</td>
                    <td>{l.actorName ?? l.actorRole ?? "sistema"}</td>
                    <td className="font-medium text-brand">{l.action}</td>
                    <td className="text-xs">{l.targetType} {l.targetId}</td>
                    <td className="max-w-xs truncate text-xs text-slate-600">{JSON.stringify(l.details)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "outbox" && (
        <Card>
          <h2 className="font-bold text-brand">Caixa de saída (e-mail e SMS)</h2>
          <p className="mt-1 text-xs text-slate-600">Registo das mensagens enviadas ou pendentes por falta de provedor. Visível apenas para super administradores e gestores.</p>
          <div className="mt-3 space-y-2">
            {outbox?.messages.map((m) => (
              <div key={m.id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium text-slate-800">{m.channel} → {m.target}</p>
                  <Badge tone={m.providerStatus === "sent" ? "green" : m.providerStatus === "not_configured" ? "amber" : "red"}>{m.providerStatus}</Badge>
                </div>
                {m.subject && <p className="text-xs font-semibold text-brand">{m.subject}</p>}
                <p className="mt-1 whitespace-pre-wrap text-xs text-slate-700">{m.body}</p>
                <p className="text-[11px] text-slate-400">{m.purpose} · {fmtDateTime(m.createdAt)}</p>
              </div>
            ))}
            {outbox && !outbox.messages.length && <EmptyState title="Sem mensagens" />}
          </div>
        </Card>
      )}

      {tab === "certificados" && (
        <div className="grid gap-4 lg:grid-cols-12">
          <Card className="lg:col-span-4">
            <h2 className="font-bold text-brand">Emitir certificado</h2>
            <form
              className="mt-3 space-y-3"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api("/api/admin/certificates", { body: { ...certForm, userId: Number(certForm.userId) } });
                  toast("Certificado emitido", "success");
                  setCertForm({ userId: "", title: "", kind: "programa" });
                  reloadCerts();
                } catch (err) {
                  toast(err instanceof ClientApiError ? err.message : "Erro", "error");
                }
              }}
            >
              <Input label="ID do utilizador" type="number" value={certForm.userId} onChange={(e) => setCertForm({ ...certForm, userId: e.target.value })} required />
              <Input label="Título" value={certForm.title} onChange={(e) => setCertForm({ ...certForm, title: e.target.value })} required />
              <Select label="Tipo" value={certForm.kind} onChange={(e) => setCertForm({ ...certForm, kind: e.target.value })}>
                <option value="programa">Programa especial</option>
                <option value="formacao">Formação</option>
                <option value="curso">Curso</option>
                <option value="avaliacao">Avaliação</option>
              </Select>
              <Button type="submit" className="w-full">Emitir</Button>
            </form>
          </Card>
          <div className="space-y-2 lg:col-span-8">
            {!certs && <Spinner />}
            {certs?.certificates.map((c) => (
              <Card key={c.id}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="mb-1 flex gap-1">
                      <Badge tone="blue">{c.kind}</Badge>
                      {c.revoked && <Badge tone="red">Revogado</Badge>}
                    </div>
                    <p className="font-bold text-brand">{c.title}</p>
                    <p className="text-xs text-slate-600">{c.holder} · {c.code} · {fmtDateTime(c.issuedAt)}</p>
                  </div>
                  {!c.revoked && user?.adminLevel === "super" && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={async () => {
                        try {
                          await api(`/api/admin/certificates/${c.id}/revoke`, { body: { reason: "Revogado pela administração" } });
                          toast("Certificado revogado", "info");
                          reloadCerts();
                        } catch (err) {
                          toast(err instanceof ClientApiError ? err.message : "Erro", "error");
                        }
                      }}
                    >
                      Revogar
                    </Button>
                  )}
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {tab === "disciplinas" && (
        <Card className="max-w-md">
          <h2 className="font-bold text-brand">Adicionar disciplina</h2>
          <form
            className="mt-3 flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api("/api/admin/subjects", { body: { name: subjectName } });
                toast("Disciplina criada", "success");
                setSubjectName("");
              } catch (err) {
                toast(err instanceof ClientApiError ? err.message : "Erro", "error");
              }
            }}
          >
            <Input aria-label="Nome da disciplina" value={subjectName} onChange={(e) => setSubjectName(e.target.value)} required />
            <Button type="submit" size="sm">Adicionar</Button>
          </form>
        </Card>
      )}
    </AppShell>
  );
}
