"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { BookOpen, ExternalLink, Globe, Sparkles, Volume2 } from "lucide-react";
import { BarChart } from "./charts";
import { useA11y } from "./Providers";

function inline(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g);
  return parts.map((p, i) => {
    if (p.startsWith("**") && p.endsWith("**")) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith("*") && p.endsWith("*")) return <em key={i}>{p.slice(1, -1)}</em>;
    if (p.startsWith("`") && p.endsWith("`"))
      return (
        <code key={i} className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.9em]">
          {p.slice(1, -1)}
        </code>
      );
    const link = p.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link) {
      const href = link[2];
      const external = href.startsWith("http");
      return external ? (
        <a key={i} href={href} target="_blank" rel="noopener noreferrer" className="text-brand-2 underline">
          {link[1]}
        </a>
      ) : (
        <Link key={i} href={href} className="text-brand-2 underline">
          {link[1]}
        </Link>
      );
    }
    return <span key={i}>{p}</span>;
  });
}

const SECTIONS: Record<string, { title: string; className: string; icon: ReactNode }> = {
  "informação encontrada nos manuais": {
    title: "Informação encontrada nos manuais",
    className: "border-blue-200 bg-blue-50/70",
    icon: <BookOpen className="h-4 w-4 text-brand-2" aria-hidden />,
  },
  "explicação complementar da ia": {
    title: "Explicação complementar da IA",
    className: "border-amber-200 bg-amber-50/70",
    icon: <Sparkles className="h-4 w-4 text-amber-600" aria-hidden />,
  },
  "fontes externas": {
    title: "Fontes externas (Internet)",
    className: "border-slate-300 bg-slate-50",
    icon: <Globe className="h-4 w-4 text-slate-600" aria-hidden />,
  },
  "fontes consultadas": {
    title: "Fontes consultadas",
    className: "border-emerald-200 bg-emerald-50/60",
    icon: <ExternalLink className="h-4 w-4 text-emerald-700" aria-hidden />,
  },
};

function SectionBlock({ title, children }: { title: string; children: ReactNode }) {
  const def = SECTIONS[title.toLowerCase().trim()];
  if (!def) return <div className="my-2">{children}</div>;
  return (
    <section className={`my-3 rounded-xl border p-3 ${def.className}`}>
      <h4 className="mb-2 flex items-center gap-2 text-sm font-bold text-brand">
        {def.icon}
        {def.title}
      </h4>
      <div className="space-y-2 text-sm leading-relaxed text-slate-800">{children}</div>
    </section>
  );
}

/** Renderizador Markdown leve, com separação visual das secções de fontes. */
export function Markdown({ text }: { text: string }) {
  const { speak, speechSupported } = useA11y();
  const lines = text.replace(/\r/g, "").split("\n");
  const blocks: ReactNode[] = [];
  let section: string | null = null;
  let sectionContent: ReactNode[] = [];
  let i = 0;

  const flush = () => {
    if (section && sectionContent.length) blocks.push(<SectionBlock key={`s-${blocks.length}`} title={section} children={sectionContent} />);
    else if (sectionContent.length) blocks.push(<div key={`s-${blocks.length}`} className="my-2 space-y-2 text-sm leading-relaxed">{sectionContent}</div>);
    sectionContent = [];
    section = null;
  };

  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("## ")) {
      flush();
      section = line.slice(3).trim();
      i++;
      continue;
    }
    if (line.startsWith("```")) {
      const lang = line.slice(3).trim();
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) {
        body.push(lines[i]);
        i++;
      }
      i++;
      if (lang === "chart") {
        try {
          const parsed = JSON.parse(body.join("\n"));
          const data = (parsed.data ?? parsed) as { label: string; value: number }[];
          sectionContent.push(<BarChart key={`c-${i}`} data={data} title={parsed.title} />);
        } catch {
          sectionContent.push(<pre key={`c-${i}`} className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs text-white">{body.join("\n")}</pre>);
        }
      } else {
        sectionContent.push(
          <pre key={`c-${i}`} className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-xs text-white">
            {body.join("\n")}
          </pre>,
        );
      }
      continue;
    }
    if (line.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) {
        quote.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      sectionContent.push(
        <blockquote key={`q-${i}`} className="border-l-4 border-brand-2 bg-white/80 py-1 pl-3 text-slate-700">
          {quote.map((q, k) => (
            <p key={k}>{inline(q)}</p>
          ))}
        </blockquote>,
      );
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
        i++;
      }
      sectionContent.push(
        <ul key={`u-${i}`} className="list-disc space-y-1 pl-5">
          {items.map((it, k) => (
            <li key={k}>{inline(it)}</li>
          ))}
        </ul>,
      );
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      sectionContent.push(
        <ol key={`o-${i}`} className="list-decimal space-y-1 pl-5">
          {items.map((it, k) => (
            <li key={k}>{inline(it)}</li>
          ))}
        </ol>,
      );
      continue;
    }
    if (line.startsWith("|") && lines[i + 1]?.startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith("|")) {
        rows.push(
          lines[i]
            .split("|")
            .slice(1, -1)
            .map((c) => c.trim()),
        );
        i++;
      }
      const header = rows[0];
      const body = rows.slice(1).filter((r) => !r.every((c) => /^[-:]+$/.test(c)));
      sectionContent.push(
        <div key={`t-${i}`} className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                {header.map((h, k) => (
                  <th key={k} className="border border-slate-300 bg-white px-2 py-1 text-left font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((r, k) => (
                <tr key={k}>
                  {r.map((c, j) => (
                    <td key={j} className="border border-slate-300 px-2 py-1">
                      {inline(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (line.trim() === "") {
      i++;
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() !== "" && !lines[i].startsWith("## ") && !lines[i].startsWith("```") && !lines[i].startsWith(">")) {
      paragraph.push(lines[i]);
      i++;
    }
    sectionContent.push(<p key={`p-${i}`}>{inline(paragraph.join(" "))}</p>);
  }
  flush();

  return (
    <div>
      {blocks}
      {speechSupported && (
        <button
          type="button"
          onClick={() => speak(text)}
          className="mt-2 inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-surface"
        >
          <Volume2 className="h-3.5 w-3.5" aria-hidden /> Ouvir esta resposta
        </button>
      )}
    </div>
  );
}
