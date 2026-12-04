"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface SessionUser {
  id: number;
  email: string | null;
  phone: string | null;
  role: "student" | "tutor" | "admin";
  adminLevel: string | null;
  isDemo: boolean;
  emailVerified: boolean;
  phoneVerified: boolean;
  profile: {
    fullName: string;
    photoUrl: string | null;
    ageGroup: string | null;
    isMinor: boolean;
    province: string | null;
    district: string | null;
    school: string | null;
    educationLevel: string | null;
    gradeOrCourse: string | null;
    institution: string | null;
    interests: string[];
    guardianEmail: string | null;
    guardianConsent: boolean;
    language: string;
    lowData: boolean;
    memoryEnabled: boolean;
    notifPrefs: { emailNonEssential: boolean; inAppNonEssential: boolean };
  } | null;
  subscription: { id: number; plan: string; endsAt: string | null; isDemo: boolean } | null;
}

export class ClientApiError extends Error {
  status: number;
  code: string;
  details: unknown;
  constructor(status: number, message: string, code = "erro", details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function api<T = any>(
  path: string,
  opts: { method?: string; body?: unknown; formData?: FormData; signal?: AbortSignal } = {},
): Promise<T> {
  const headers: Record<string, string> = { "x-em-client": "web" };
  let body: BodyInit | undefined;
  if (opts.formData) {
    body = opts.formData;
  } else if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(path, { method: opts.method ?? (body ? "POST" : "GET"), headers, body, signal: opts.signal, credentials: "same-origin" });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    throw new ClientApiError(res.status, data?.error ?? `Erro ${res.status}`, data?.code, data?.details);
  }
  return data as T;
}

export function useApi<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!path) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api<T>(path, { signal: controller.signal })
      .then((d) => {
        if (mounted.current) {
          setData(d);
          setLoading(false);
        }
      })
      .catch((e) => {
        if (e?.name === "AbortError") return;
        if (mounted.current) {
          setError(e?.message ?? "Erro ao carregar");
          setLoading(false);
        }
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, tick, ...deps]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, reload, setData };
}

export function useCatalog() {
  return useApi<{
    grades: { id: number; code: string; name: string; level: string }[];
    subjects: { id: number; name: string; slug: string }[];
    languages: { value: string; label: string; validated: boolean }[];
    plans: Record<string, { key: string; name: string; priceMtn: number; durationHours: number; label: string }>;
    providers: { key: string; name: string; envVars: string[] }[];
    integrations: { key: string; label: string; configured: boolean; missing: string[]; docs: string }[];
  }>("/api/catalog");
}

const TZ = "Africa/Maputo";

export function fmtDate(value: string | Date | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("pt-MZ", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: TZ });
}

export function fmtDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("pt-MZ", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: TZ,
  });
}

export function fmtRelative(value: string | Date | null | undefined): string {
  if (!value) return "";
  const diff = Math.round((Date.now() - new Date(value).getTime()) / 1000);
  if (diff < 60) return "agora";
  if (diff < 3600) return `há ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `há ${Math.floor(diff / 3600)} h`;
  if (diff < 86400 * 30) return `há ${Math.floor(diff / 86400)} dias`;
  return fmtDate(value);
}

export function fmtMZN(value: number): string {
  return `${value.toLocaleString("pt-MZ")} MT`;
}
