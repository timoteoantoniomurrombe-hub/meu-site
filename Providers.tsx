"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type SessionUser } from "@/lib/client";

/* ───────────── Autenticação ───────────── */
interface AuthCtx {
  user: SessionUser | null;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}
const AuthContext = createContext<AuthCtx>({ user: null, loading: true, refresh: async () => {}, logout: async () => {} });
export const useAuth = () => useContext(AuthContext);

/* ───────────── Acessibilidade e dados ───────────── */
interface A11yCtx {
  fontScale: number;
  setFontScale: (n: number) => void;
  highContrast: boolean;
  setHighContrast: (v: boolean) => void;
  lowData: boolean;
  setLowData: (v: boolean) => void;
  speak: (text: string) => void;
  stopSpeaking: () => void;
  speechSupported: boolean;
  recognitionSupported: boolean;
}
const A11yContext = createContext<A11yCtx>({
  fontScale: 1,
  setFontScale: () => {},
  highContrast: false,
  setHighContrast: () => {},
  lowData: false,
  setLowData: () => {},
  speak: () => {},
  stopSpeaking: () => {},
  speechSupported: false,
  recognitionSupported: false,
});
export const useA11y = () => useContext(A11yContext);

/* ───────────── Avisos (toasts) ───────────── */
interface Toast {
  id: number;
  message: string;
  type: "success" | "error" | "info";
}
interface ToastCtx {
  toast: (message: string, type?: Toast["type"]) => void;
}
const ToastContext = createContext<ToastCtx>({ toast: () => {} });
export const useToast = () => useContext(ToastContext);

export function Providers({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [fontScale, setFontScaleState] = useState(1);
  const [highContrast, setHighContrastState] = useState(false);
  const [lowData, setLowDataState] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [recognitionSupported, setRecognitionSupported] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const data = await api<{ user: SessionUser | null }>("/api/auth/me");
      setUser(data.user);
      if (data.user?.profile?.lowData !== undefined) setLowDataState(data.user.profile.lowData);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    try {
      const saved = JSON.parse(localStorage.getItem("em-a11y") || "{}");
      if (saved.fontScale) setFontScaleState(saved.fontScale);
      if (saved.highContrast) setHighContrastState(true);
      if (saved.lowData) setLowDataState(true);
    } catch {
      /* sem preferências guardadas */
    }
    setSpeechSupported(typeof window !== "undefined" && "speechSynthesis" in window);
    setRecognitionSupported(
      typeof window !== "undefined" && Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition),
    );
  }, [refresh]);

  useEffect(() => {
    const html = document.documentElement;
    html.style.setProperty("--font-scale", String(fontScale));
    html.classList.toggle("hc", highContrast);
    html.classList.toggle("low-data", lowData);
    try {
      localStorage.setItem("em-a11y", JSON.stringify({ fontScale, highContrast, lowData }));
    } catch {
      /* armazenamento indisponível */
    }
  }, [fontScale, highContrast, lowData]);

  const setFontScale = useCallback((n: number) => setFontScaleState(Math.min(1.5, Math.max(0.9, n))), []);
  const setHighContrast = useCallback((v: boolean) => setHighContrastState(v), []);
  const setLowData = useCallback((v: boolean) => {
    setLowDataState(v);
    if (user) void api("/api/profile", { method: "PUT", body: { ...profilePayload(user), lowData: v } }).catch(() => undefined);
  }, [user]);

  const speak = useCallback((text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const clean = text.replace(/[#*`>|]/g, " ").replace(/\s+/g, " ").trim();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = "pt-PT";
    utterance.rate = 0.95;
    window.speechSynthesis.speak(utterance);
  }, []);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }, []);

  const logout = useCallback(async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setUser(null);
  }, []);

  const toast = useCallback((message: string, type: Toast["type"] = "info") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, message, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  const authValue = useMemo(() => ({ user, loading, refresh, logout }), [user, loading, refresh, logout]);
  const a11yValue = useMemo(
    () => ({
      fontScale,
      setFontScale,
      highContrast,
      setHighContrast,
      lowData,
      setLowData,
      speak,
      stopSpeaking,
      speechSupported,
      recognitionSupported,
    }),
    [fontScale, setFontScale, highContrast, setHighContrast, lowData, setLowData, speak, stopSpeaking, speechSupported, recognitionSupported],
  );

  return (
    <AuthContext.Provider value={authValue}>
      <A11yContext.Provider value={a11yValue}>
        <ToastContext.Provider value={{ toast }}>
          {children}
          <div aria-live="polite" className="no-print fixed bottom-20 right-4 z-50 flex max-w-sm flex-col gap-2 md:bottom-6">
            {toasts.map((t) => (
              <div
                key={t.id}
                role="status"
                className={`rounded-xl px-4 py-3 text-sm shadow-lg ${
                  t.type === "error"
                    ? "bg-red-600 text-white"
                    : t.type === "success"
                      ? "bg-emerald-600 text-white"
                      : "bg-brand text-white"
                }`}
              >
                {t.message}
              </div>
            ))}
          </div>
        </ToastContext.Provider>
      </A11yContext.Provider>
    </AuthContext.Provider>
  );
}

/** Constrói o corpo completo do perfil a partir do utilizador autenticado. */
export function profilePayload(user: SessionUser) {
  const p = user.profile;
  return {
    fullName: p?.fullName ?? "",
    ageGroup: p?.ageGroup ?? null,
    province: p?.province ?? "",
    district: p?.district ?? "",
    school: p?.school ?? "",
    educationLevel: p?.educationLevel ?? "",
    gradeOrCourse: p?.gradeOrCourse ?? "",
    institution: p?.institution ?? "",
    interests: p?.interests ?? [],
    guardianEmail: p?.guardianEmail ?? "",
    guardianConsent: p?.guardianConsent ?? false,
    language: p?.language ?? "pt",
    lowData: p?.lowData ?? false,
    memoryEnabled: p?.memoryEnabled ?? true,
    notifPrefs: p?.notifPrefs ?? { emailNonEssential: true, inAppNonEssential: true },
  };
}
