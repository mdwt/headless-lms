"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";

type Theme = "light" | "dark" | "system";

const STORAGE_KEY = "theme";
const listeners = new Set<() => void>();

const BOOT = `(function(){try{var theme=localStorage.getItem("${STORAGE_KEY}")||"system";var dark=theme==="dark"||(theme!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);var root=document.documentElement;root.classList.remove("light","dark");root.classList.add(dark?"dark":"light");root.style.colorScheme=dark?"dark":"light";}catch(e){}})();`;

function subscribeScript() {
  return () => {};
}

export function ThemeScript() {
  const duringServerRender = useSyncExternalStore(subscribeScript, () => false, () => true);
  if (!duringServerRender) return null;
  return <script dangerouslySetInnerHTML={{ __html: BOOT }} />;
}

function resolved(theme: string): "light" | "dark" {
  if (theme === "dark" || theme === "light") return theme;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function apply(theme: string) {
  const next = resolved(theme);
  const root = document.documentElement;
  root.classList.remove("light", "dark");
  root.classList.add(next);
  root.style.colorScheme = next;
}

function readTheme(): Theme {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === "light" || stored === "dark" || stored === "system") return stored;
  return "system";
}

function subscribe(onStoreChange: () => void) {
  listeners.add(onStoreChange);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) onStoreChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

function emitTheme() {
  for (const listener of listeners) listener();
}

const ThemeContext = createContext<{
  theme: Theme;
  setTheme: (theme: string) => void;
} | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const theme = useSyncExternalStore(subscribe, readTheme, () => "system" as const);

  useEffect(() => {
    apply(readTheme());
    if (readTheme() !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onMedia = () => apply("system");
    media.addEventListener("change", onMedia);
    return () => media.removeEventListener("change", onMedia);
  }, [theme]);

  const setTheme = useCallback((value: string) => {
    const next = value === "light" || value === "dark" || value === "system" ? value : "system";
    localStorage.setItem(STORAGE_KEY, next);
    apply(next);
    emitTheme();
  }, []);

  const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext) ?? { theme: "system" as Theme, setTheme: () => {} };
}
