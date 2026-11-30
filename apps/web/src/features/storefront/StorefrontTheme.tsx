import { Moon, Sun } from "lucide-react";
import { useStorefrontTheme } from "./useStorefrontTheme";

export function ThemeControl({ preference, choose }: ReturnType<typeof useStorefrontTheme>) {
  const isDark = preference === "dark" ||
    (preference === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const label = isDark ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => choose(isDark ? "light" : "dark")}
      className="ml-auto inline-flex size-9 shrink-0 items-center justify-center rounded border border-[var(--sf-line)] bg-[var(--sf-panel)] text-[var(--sf-ink)] cursor-pointer touch-manipulation hover:text-[var(--sf-caramel)] focus-visible:!outline-2 focus-visible:!outline-offset-2 focus-visible:!outline-[var(--sf-green)] min-[1200px]:ml-0"
    >
      {isDark ? <Moon size={18} aria-hidden="true" /> : <Sun size={18} aria-hidden="true" />}
    </button>
  );
}
