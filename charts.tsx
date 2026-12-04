"use client";

/** Gráficos SVG leves (sem dependências externas) — adequados a ligações lentas. */

export function BarChart({ data, title, height = 160 }: { data: { label: string; value: number }[]; title?: string; height?: number }) {
  if (!data.length) return null;
  const max = Math.max(...data.map((d) => d.value), 1);
  const width = 100;
  const barW = width / data.length;
  return (
    <figure className="my-2">
      {title && <figcaption className="mb-1 text-xs font-semibold text-slate-600">{title}</figcaption>}
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label={title ?? "Gráfico de barras"}>
        {data.map((d, i) => {
          const h = (d.value / max) * (height - 30);
          return (
            <g key={i}>
              <rect x={i * barW + barW * 0.15} y={height - 20 - h} width={barW * 0.7} height={h} rx="1.5" fill="#2878D0" />
              <text x={i * barW + barW / 2} y={height - 22 - h} textAnchor="middle" fontSize="6" fill="#123B70">
                {d.value}
              </text>
              <text x={i * barW + barW / 2} y={height - 8} textAnchor="middle" fontSize="5.5" fill="#475569">
                {d.label.slice(0, 10)}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

export function LineChart({ data, title, height = 150 }: { data: { label: string; value: number }[]; title?: string; height?: number }) {
  if (!data.length) return null;
  const max = Math.max(...data.map((d) => d.value), 100);
  const width = 300;
  const step = data.length > 1 ? (width - 30) / (data.length - 1) : 0;
  const points = data.map((d, i) => `${15 + i * step},${height - 25 - (d.value / max) * (height - 45)}`).join(" ");
  return (
    <figure className="my-2">
      {title && <figcaption className="mb-1 text-xs font-semibold text-slate-600">{title}</figcaption>}
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label={title ?? "Gráfico de linha"}>
        <line x1="15" y1={height - 25} x2={width - 15} y2={height - 25} stroke="#cbd5e1" strokeWidth="1" />
        <polyline fill="none" stroke="#2878D0" strokeWidth="2.5" points={points} />
        {data.map((d, i) => (
          <g key={i}>
            <circle cx={15 + i * step} cy={height - 25 - (d.value / max) * (height - 45)} r="3" fill="#123B70" />
            <text x={15 + i * step} y={height - 10} textAnchor="middle" fontSize="8" fill="#475569">
              {d.label}
            </text>
          </g>
        ))}
      </svg>
    </figure>
  );
}

export function Donut({ value, label, size = 96 }: { value: number; label: string; size?: number }) {
  const v = Math.max(0, Math.min(100, value));
  const r = 36;
  const c = 2 * Math.PI * r;
  return (
    <div className="flex items-center gap-3">
      <svg width={size} height={size} viewBox="0 0 96 96" role="img" aria-label={`${label}: ${v}%`}>
        <circle cx="48" cy="48" r={r} fill="none" stroke="#e2e8f0" strokeWidth="10" />
        <circle
          cx="48"
          cy="48"
          r={r}
          fill="none"
          stroke="#2878D0"
          strokeWidth="10"
          strokeDasharray={`${(v / 100) * c} ${c}`}
          transform="rotate(-90 48 48)"
          strokeLinecap="round"
        />
        <text x="48" y="52" textAnchor="middle" fontSize="18" fontWeight="bold" fill="#123B70">
          {Math.round(v)}%
        </text>
      </svg>
      <span className="text-sm text-slate-600">{label}</span>
    </div>
  );
}
