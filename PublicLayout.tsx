"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Menu, X } from "lucide-react";
import { Brand, Logo } from "./Brand";
import { useAuth } from "./Providers";
import { Button } from "./ui";

const NAV = [
  { href: "/#educa-ia", label: "Educa IA" },
  { href: "/#servicos", label: "Serviços" },
  { href: "/#biblioteca", label: "Biblioteca" },
  { href: "/#cursos", label: "Cursos" },
  { href: "/#exames", label: "Exames" },
  { href: "/#explicacoes", label: "Explicações" },
  { href: "/planos", label: "Planos" },
  { href: "/#perguntas", label: "FAQ" },
  { href: "/contactos", label: "Contactos" },
];

export function PublicHeader() {
  const { user, loading } = useAuth();
  const [open, setOpen] = useState(false);
  return (
    <header className="no-print sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
        <Link href="/" aria-label="EDUCA MOZ — página inicial">
          <Brand />
        </Link>
        <nav aria-label="Navegação do site" className="hidden items-center gap-5 lg:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="text-sm font-medium text-slate-700 hover:text-brand-2">
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="hidden items-center gap-2 sm:flex">
          {!loading && user ? (
            <Button href={user.role === "admin" ? "/admin" : "/painel"} size="sm">
              Ir para o painel
            </Button>
          ) : (
            <>
              <Button href="/entrar" variant="outline" size="sm">
                Iniciar sessão
              </Button>
              <Button href="/registo" size="sm">
                Criar conta
              </Button>
            </>
          )}
        </div>
        <button onClick={() => setOpen((o) => !o)} aria-label="Abrir menu" aria-expanded={open} className="rounded-lg p-2 text-slate-600 lg:hidden">
          {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
        </button>
      </div>
      {open && (
        <div className="border-t border-slate-100 bg-white px-4 py-3 lg:hidden">
          <nav className="flex flex-col gap-2">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} onClick={() => setOpen(false)} className="rounded-lg px-2 py-1.5 text-sm font-medium text-slate-700 hover:bg-surface">
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="mt-3 flex gap-2">
            {!loading && user ? (
              <Button href={user.role === "admin" ? "/admin" : "/painel"} size="sm" className="w-full">
                Ir para o painel
              </Button>
            ) : (
              <>
                <Button href="/entrar" variant="outline" size="sm" className="flex-1">
                  Iniciar sessão
                </Button>
                <Button href="/registo" size="sm" className="flex-1">
                  Criar conta
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="no-print bg-brand text-white">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <div className="flex items-center gap-2">
            <Logo size={40} light />
            <div>
              <p className="text-lg font-extrabold">EDUCA MOZ</p>
              <p className="text-xs text-blue-200">«Conhecimento ao teu alcance.»</p>
            </div>
          </div>
          <p className="mt-3 text-sm text-blue-100">
            Plataforma educativa digital para os estudantes de Moçambique, do ensino primário ao superior.
          </p>
        </div>
        <div>
          <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-blue-200">Plataforma</h3>
          <ul className="space-y-2 text-sm">
            <li><Link href="/#educa-ia" className="hover:underline">Educa IA</Link></li>
            <li><Link href="/#biblioteca" className="hover:underline">Biblioteca Digital</Link></li>
            <li><Link href="/#cursos" className="hover:underline">Centro de Cursos</Link></li>
            <li><Link href="/#exames" className="hover:underline">Centro de Exames</Link></li>
            <li><Link href="/#explicacoes" className="hover:underline">Centro de Explicações</Link></li>
          </ul>
        </div>
        <div>
          <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-blue-200">Conta</h3>
          <ul className="space-y-2 text-sm">
            <li><Link href="/registo" className="hover:underline">Criar conta</Link></li>
            <li><Link href="/entrar" className="hover:underline">Iniciar sessão</Link></li>
            <li><Link href="/recuperar" className="hover:underline">Recuperar palavra-passe</Link></li>
            <li><Link href="/planos" className="hover:underline">Planos e pagamentos</Link></li>
            <li><Link href="/certificados/verificar" className="hover:underline">Verificar certificado</Link></li>
          </ul>
        </div>
        <div>
          <h3 className="mb-3 text-sm font-bold uppercase tracking-wide text-blue-200">Institucional</h3>
          <ul className="space-y-2 text-sm">
            <li><Link href="/contactos" className="hover:underline">Contactos</Link></li>
            <li><Link href="/termos" className="hover:underline">Termos e condições</Link></li>
            <li><Link href="/privacidade" className="hover:underline">Política de privacidade</Link></li>
            <li><Link href="/regras" className="hover:underline">Regras da comunidade</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-white/15 px-4 py-4 text-center text-xs text-blue-200">
        © {new Date().getFullYear()} EDUCA MOZ. Os certificados emitidos pela plataforma não equivalem a diplomas oficiais reconhecidos pelo Estado.
      </div>
    </footer>
  );
}

export function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <PublicHeader />
      <main id="conteudo" className="flex-1">
        {children}
      </main>
      <PublicFooter />
    </div>
  );
}
