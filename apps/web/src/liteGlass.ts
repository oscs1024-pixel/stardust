import { useEffect, useSyncExternalStore } from "react";
import { isElectron } from "./env";
import { useClientSettings, useClientSettingsHydrated } from "./hooks/useSettings";
import { platformProfile } from "./lib/PlatformProfile";
import { useLiteGlassActive } from "./liteGlassActive";
import "./liteGlass.css";

export interface LiteGlassSurface {
  /** Running in the desktop shell, not a browser tab. */
  readonly desktop: boolean;
  readonly platform: "mac" | "windows" | "linux";
  readonly phone: boolean;
}

export function liteGlassAvailable({ desktop, platform, phone }: LiteGlassSurface): boolean {
  return desktop && platform === "mac" && !phone;
}

/** The color themes liteGlass.css styles. Any other keeps its own solid surfaces. */
export const liteGlassTheme = (themeId: string | undefined) =>
  themeId === undefined || themeId === "apple" || themeId === "stardust";

export function liteGlassWanted(
  conditions: LiteGlassSurface & {
    readonly setting: boolean;
    readonly themeId: string | undefined;
    readonly reducedTransparency: boolean;
    readonly highContrast: boolean;
  },
): boolean {
  return (
    liteGlassAvailable(conditions) &&
    conditions.setting &&
    liteGlassTheme(conditions.themeId) &&
    !conditions.reducedTransparency &&
    !conditions.highContrast
  );
}

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

function useThemeId(): string | undefined {
  return useSyncExternalStore(
    (onChange) => {
      const observer = new MutationObserver(onChange);
      observer.observe(document.documentElement, { attributeFilter: ["data-theme-id"] });
      return () => observer.disconnect();
    },
    () => document.documentElement.dataset.themeId,
    () => undefined,
  );
}

export const useReducedTransparency = () => useMediaQuery("(prefers-reduced-transparency: reduce)");

export function useLiteGlass(phone: boolean): void {
  const setting = useClientSettings((settings) => settings.glassEffect);
  const hydrated = useClientSettingsHydrated();
  const themeId = useThemeId();
  const reducedTransparency = useReducedTransparency();
  const highContrast = useMediaQuery("(prefers-contrast: more)");
  const wanted =
    hydrated &&
    liteGlassWanted({
      desktop: isElectron,
      platform: platformProfile.id,
      phone,
      setting,
      themeId,
      reducedTransparency,
      highContrast,
    });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- switches the native window material and the page styling that depends on it together
  useEffect(() => {
    const bridge = window.desktopBridge;
    if (!wanted || !bridge?.setWindowGlass) return;
    let current = true;
    // The composer field has no rim for the pointer; tabbing around shows where the keyboard is.
    const listening = new AbortController();
    const options = { capture: true, passive: true, signal: listening.signal } as const;
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Tab") document.documentElement.dataset.liteKeyboard = "";
      },
      options,
    );
    window.addEventListener(
      "pointerdown",
      () => delete document.documentElement.dataset.liteKeyboard,
      options,
    );
    void bridge.setWindowGlass(true).then(
      (shown) => {
        if (!current || !shown) return;
        document.documentElement.dataset.glass = "lite";
        useLiteGlassActive.setState(true, true);
      },
      () => {},
    );
    return () => {
      current = false;
      listening.abort();
      delete document.documentElement.dataset.liteKeyboard;
      // The page turns solid before the material goes, so text is never over a clear window.
      delete document.documentElement.dataset.glass;
      useLiteGlassActive.setState(false, true);
      void bridge.setWindowGlass?.(false).catch(() => {});
    };
  }, [wanted]);
}
