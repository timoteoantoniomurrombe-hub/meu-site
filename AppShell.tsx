"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  Award,
  Bell,
  Bot,
  ClipboardCheck,
  CreditCard,
  FileText,
  GraduationCap,
  HandHelping,
  LayoutDashboard,
  Library,
  LogOut,
  Menu,
  PencilRuler,
  Settings,
  Shield,
  TrendingUp,
  UserCog,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { Brand, Logo } from "./Brand";
import { useA11y, useAuth } from "./Providers";
import { api, useApi } from "@/lib/client";
import { Spinner } from "./ui";

const STUDENT_NAV = [
  { href: "/painel", label: "Painel", icon: LayoutDashboard },
  { href: "/ia", label: "Educa IA", icon: Bot },
  { href: "/biblioteca", label: "Biblioteca", icon: Library },
  { href: "/cursos", label: "Meus Cursos", icon: GraduationCap },
  { href: "/exames", label: "Exames", icon: ClipboardCheck },
  { href: "/exercicios", label: "Exercícios", icon: PencilRuler },
  { href: "/comunidade", label: "Comunidade", icon: Users },
  { href: "/explicacoes", label: "Explicações", icon: HandHelping },
  { href: "/certificados", label: "Certificados", icon: Award },
  { href: "/progresso", label: "Meu Progresso", icon: TrendingUp },
  { href: "/notificacoes", label: "Notificações", icon: Bell },
  { href: "/subscricao", label: "Subscrição", icon: CreditCard },
  { href: "/conta", label: "Minha Conta", icon: UserCog },
];

const ADMIN_NAV = [
  { href: "/admin", label: "Visão geral", icon: LayoutDashboard },
  { href: "/admin/ia", label: "Educa IA", icon: Bot },
  { href: "/admin/utilizadores", label: "Utilizadores", icon: Users },
  { href: "/admin/conteudos", label: "Conteúdos", icon: FileText },
  { href: "/admin/pedidos", label: "Pedidos de materiais", icon: Library },
  { href: "/admin/explicadores", label: "Explicadores", icon: HandHelping },
  { href: "/admin/financeiro", label: "Financeiro", icon: Wallet },
  { href: "/admin/moderacao", label: "Moderação", icon: Shield },
  { href: "/admin/configuracoes", label: "Configurações", icon: Settings },
];

function A11yMenu() {
  const { fontScale, setFontScale, highContrast, setHighContrast, lowData, setLowData } = useA11y();
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Opções de acessibilidade e dados"
        className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm font-semibold text-brand hover:bg-surface"
      >
        Aa
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-64 rounded-2xl border border-slate-200 bg-white p-3 shadow-xl">
          <p className="mb-2 text-xs font-semibold uppercase text-slate-500">Acessibilidade</p>
          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm">Tamanho da letra</span>
            <div className="flex gap-1">
              <button onClick={() => setFontScale(fontScale - 0.1)} aria-label="Diminuir letra" className="rounded-lg border px-2 py-1 text-sm">
                A−
              </button>
              <button onClick={() => setFontScale(1)} aria-label="Tamanho normal" className="rounded-lg border px-2 py-1 text-sm">
                A
              </button>
              <button onClick={() => setFontScale(fontScale + 0.1)} aria-label="Aumentar letra" className="rounded-lg border px-2 py-1 text-sm">
                A+
              </button>
            </div>
          </div>
          <label className="mb-2 flex items-center justify-between text-sm">
            <span>Contraste elevado</span>
            <input type="checkbox" checked={highContrast} onChange={(e) => setHighContrast(e.target.checked)} className="h-4 w-4" />
          </label>
          <label className="flex items-center justify-between text-sm">
            <span>Modo de baixo consumo de dados</span>
            <input type="checkbox" checked={lowData} onChange={(e) => setLowData(e.target.checked)} className="h-4 w-4" />
          </label>
        </div>
      )}
    </div>
  );
}

export function AppShell({ children, title }: { children: ReactNode; title?: string }) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [drawer, setDrawer] = useState(false);
  const { data: notif } = useApi<{ unread: number }>(user ? "/api/notifications" : null);

  useEffect(() => {
    if (!loading && !user) router.replace(`/entrar?next=${encodeURIComponent(pathname)}`);
  }, [loading, user, router, pathname]);

  useEffect(() => {
    setDrawer(false);
  }, [pathname]);

  if (loading || !user) return <Spinner label="A verificar a sessão…" />;
  const isAdminArea = pathname.startsWith("/admin");
  if (isAdminArea && user.role !== "admin") {
    return (
      <div className="mx-auto max-w-lg p-8 text-center">
        <p className="text-lg font-bold text-brand">Área reservada a administradores</p>
        <Link href="/painel" className="mt-3 inline-block text-brand-2 underline">
          Voltar ao painel
        </Link>
      </div>
    );
  }
  const nav = isAdminArea ? ADMIN_NAV : STUDENT_NAV;
  const unread = notif?.unread ?? 0;
  const mobileNav = STUDENT_NAV.slice(0, 4);

  return (
    <div className="flex min-h-screen bg-surface">
      {/* Barra lateral (computador) */}
      <aside className="no-print hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <Link href="/" className="flex items-center gap-2 border-b border-slate-100 px-5 py-4">
          <Logo size={36} />
          <span className="text-base font-extrabold text-brand">
            EDUCA<span className="text-brand-2"> MOZ</span>
          </span>
        </Link>
        <nav aria-label="Navegação principal" className="flex-1 space-y-1 overflow-y-auto p-3">
          {nav.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || (item.href !== "/admin" && pathname.startsWith(`${item.href}/`));
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  active ? "bg-brand text-white" : "text-slate-700 hover:bg-surface"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden />
                {item.label}
                {item.href === "/notificacoes" && unread > 0 && (
                  <span className="ml-auto rounded-full bg-brand-2 px-2 py-0.5 text-[10px] text-white">{unread}</span>
                )}
              </Link>
            );
          })}
          {user.role === "admin" && (
            <Link
              href={isAdminArea ? "/painel" : "/admin"}
              className="mt-4 flex items-center gap-3 rounded-xl border border-dashed border-brand px-3 py-2.5 text-sm font-semibold text-brand hover:bg-surface"
            >
              <Shield className="h-4 w-4" aria-hidden />
              {isAdminArea ? "Voltar à área do estudante" : "Painel Administrativo"}
            </Link>
          )}
        </nav>
        <div className="border-t border-slate-100 p-3">
          <button
            onClick={async () => {
              await logout();
              router.push("/");
            }}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm text-slate-600 hover:bg-surface"
          >
            <LogOut className="h-4 w-4" aria-hidden /> Encerrar sessão
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Barra superior */}
        <header className="no-print sticky top-0 z-30 border-b border-slate-200 bg-white">
          <div className="flex items-center justify-between gap-2 px-3 py-2.5 sm:px-5">
            <div className="flex items-center gap-2">
              <button onClick={() => setDrawer(true)} aria-label="Abrir menu" className="rounded-lg p-2 text-slate-600 hover:bg-surface lg:hidden">
                <Menu className="h-5 w-5" />
              </button>
              <Link href="/" className="lg:hidden">
                <Logo size={30} />
              </Link>
              <h1 className="hidden text-base font-bold text-brand sm:block lg:text-lg">{title ?? (isAdminArea ? "Administração" : "EDUCA MOZ")}</h1>
            </div>
            <div className="flex items-center gap-2">
              <A11yMenu />
              <Link href="/notificacoes" aria-label={`Notificações${unread ? `, ${unread} por ler` : ""}`} className="relative rounded-lg p-2 text-slate-600 hover:bg-surface">
                <Bell className="h-5 w-5" />
                {unread > 0 && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-red-500" />}
              </Link>
              <Link href="/conta" className="flex items-center gap-2 rounded-xl border border-slate-200 px-2.5 py-1.5 text-sm hover:bg-surface">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand text-xs font-bold text-white">
                  {(user.profile?.fullName ?? "U").charAt(0).toUpperCase()}
                </span>
                <span className="hidden max-w-[120px] truncate font-medium text-slate-700 md:block">{user.profile?.fullName}</span>
              </Link>
            </div>
          </div>
          {user.isDemo && (
            <p className="bg-amber-50 px-3 py-1 text-center text-xs text-amber-900">
              Sessão de demonstração — os dados presented são exemplos identificados como tal.
            </p>
          )}
          {!user.emailVerified && !user.phoneVerified && (
            <p className="bg-blue-50 px-3 py-1 text-center text-xs text-brand">
              Confirma o teu e-mail ou telemóvel para publicar e usar o Educa IA.{" "}
              <Link href="/verificar" className="font-semibold underline">
                Verificar agora
              </Link>
            </p>
          )}
        </header>

        <main id="conteudo" className="mx-auto w-full max-w-6xl flex-1 px-3 py-4 pb-24 sm:px-5 lg:pb-10">
          {children}
        </main>

        {/* Navegação inferior (telemóvel) */}
        <nav aria-label="Navegação rápida" className="no-print fixed bottom-0 left-0 right-0 z-30 flex border-t border-slate-200 bg-white lg:hidden">
          {mobileNav.map((item) => {
            const Icon = item.icon;
            const active = pathname.startsWith(item.href);
            return (
              <Link key={item.href} href={item.href} className={`flex flex-1 flex-col items-center py-2 text-[11px] ${active ? "text-brand-2" : "text-slate-500"}`}>
                <Icon className="h-5 w-5" aria-hidden />
                {item.label}
              </Link>
            );
          })}
          <button onClick={() => setDrawer(true)} className="flex flex-1 flex-col items-center py-2 text-[11px] text-slate-500">
            <Menu className="h-5 w-5" aria-hidden />
            Mais
          </button>
        </nav>

        {/* Botão de acesso rápido ao Educa IA */}
        {pathname !== "/ia" && (
          <Link
            href="/ia"
            aria-label="Abrir o Educa IA"
            className="no-print fixed bottom-20 right-4 z-30 flex items-center gap-2 rounded-full bg-brand px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-brand-dark lg:bottom-6"
          >
            <Bot className="h-5 w-5" aria-hidden />
            <span className="hidden sm:inline">Educa IA</span>
          </Link>
        )}
      </div>

      {/* Menu lateral (telemóvel) */}
      {drawer && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="fixed inset-0 bg-black/50" onClick={() => setDrawer(false)} />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white">
            <div className="flex items-center justify-between border-b border-slate-100 p-4">
              <Brand size={32} />
              <button onClick={() => setDrawer(false)} aria-label="Fechar menu" className="rounded-lg p-1 text-slate-500">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 overflow-y-auto p-3">
              {(isAdminArea ? [...ADMIN_NAV, ...STUDENT_NAV] : STUDENT_NAV).map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium ${active ? "bg-brand text-white" : "text-slate-700 hover:bg-surface"}`}
                  >
                    <Icon className="h-4 w-4" aria-hidden />
                    {item.label}
                  </Link>
                );
              })}
              {user.role === "admin" && (
                <Link href={isAdminArea ? "/painel" : "/admin"} className="flex items-center gap-3 rounded-xl border border-dashed border-brand px-3 py-2.5 text-sm font-semibold text-brand">
                  <Shield className="h-4 w-4" aria-hidden />
                  {isAdminArea ? "Área do estudante" : "Painel Administrativo"}
                </Link>
              )}
            </nav>
            <button
              onClick={async () => {
                await logout();
                router.push("/");
              }}
              className="flex items-center gap-2 border-t border-slate-100 px-4 py-3 text-sm text-slate-600"
            >
              <LogOut className="h-4 w-4" aria-hidden /> Encerrar sessão
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function useMarkNotificationRead() {
  return (id: number) => api(`/api/notifications/${id}/read`, { method: "POST" });
}
