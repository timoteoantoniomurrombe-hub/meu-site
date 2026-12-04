/** Identidade visual: logótipo (globo + livro aberto) e lema. */
export function Logo({ size = 40, light = false }: { size?: number; light?: boolean }) {
  const primary = light ? "#FFFFFF" : "#123B70";
  const secondary = light ? "#BBD9FF" : "#2878D0";
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="Logótipo EDUCA MOZ: globo e livro aberto">
      {/* Globo */}
      <circle cx="32" cy="24" r="17" fill="none" stroke={primary} strokeWidth="3" />
      <ellipse cx="32" cy="24" rx="8" ry="17" fill="none" stroke={secondary} strokeWidth="2.2" />
      <path d="M15 24h34M18 14h28M18 34h28" stroke={secondary} strokeWidth="2.2" fill="none" strokeLinecap="round" />
      {/* Livro aberto */}
      <path d="M8 44c8-4 16-4 24 2 8-6 16-6 24-2v12c-8-4-16-4-24 2-8-6-16-6-24-2z" fill="#FFFFFF" stroke={primary} strokeWidth="3" strokeLinejoin="round" />
      <path d="M32 46v12" stroke={primary} strokeWidth="3" strokeLinecap="round" />
      <path d="M14 50c5-2 10-2 14 1M50 50c-5-2-10-2-14 1" stroke={secondary} strokeWidth="2" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export function BrandName({ light = false, ai = false }: { light?: boolean; ai?: boolean }) {
  return (
    <span className="flex flex-col leading-none">
      <span className={`text-lg font-extrabold tracking-tight ${light ? "text-white" : "text-brand"}`}>
        EDUCA<span className={light ? "text-blue-200" : "text-brand-2"}> MOZ</span>
      </span>
      <span className={`mt-0.5 text-[11px] font-medium ${light ? "text-blue-100" : "text-slate-500"}`}>
        {ai ? "Professor virtual inteligente" : "Conhecimento ao teu alcance."}
      </span>
    </span>
  );
}

export function Brand({ light = false, size = 40 }: { light?: boolean; size?: number }) {
  return (
    <span className="flex items-center gap-2">
      <Logo size={size} light={light} />
      <BrandName light={light} />
    </span>
  );
}
