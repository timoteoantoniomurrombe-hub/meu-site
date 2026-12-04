import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = {
  title: {
    default: "EDUCA MOZ — Conhecimento ao teu alcance",
    template: "%s | EDUCA MOZ",
  },
  description:
    "Plataforma educativa digital para estudantes de Moçambique: Educa IA, biblioteca digital, cursos, exames, exercícios, comunidade académica e explicações.",
  applicationName: "EDUCA MOZ",
  keywords: ["educação", "Moçambique", "estudantes", "IA", "cursos", "exames"],
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#123B70",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt">
      <body className="min-h-screen bg-white text-slate-900 antialiased">
        <a href="#conteudo" className="skip-link">
          Saltar para o conteúdo principal
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
