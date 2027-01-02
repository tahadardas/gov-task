import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

export type ThemePreference = "light" | "dark" | "system";
const key = "govtask.ui.theme";
const valid = (value: unknown): value is ThemePreference => value === "light" || value === "dark" || value === "system";

export function readThemePreference(storage: Pick<Storage, "getItem"> | null = typeof localStorage === "undefined" ? null : localStorage): ThemePreference {
  try { const value = storage?.getItem(key); return valid(value) ? value : "system"; } catch { return "system"; }
}

const ThemeContext = createContext<{ preference: ThemePreference; setPreference: (value: ThemePreference) => void }>({ preference: "system", setPreference: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setState] = useState<ThemePreference>(() => readThemePreference());
  useEffect(() => { document.documentElement.dataset.theme = preference; }, [preference]);
  const setPreference = useCallback((value: ThemePreference) => {
    setState(value);
    // Only a non-sensitive display preference is persisted.
    try { localStorage.setItem(key, value); } catch { /* storage may be disabled by policy; the in-memory choice still applies */ }
  }, []);
  return <ThemeContext.Provider value={{ preference, setPreference }}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
export const themeLabels: Record<ThemePreference, string> = { light: "نهاري", dark: "ليلي", system: "حسب النظام" };
