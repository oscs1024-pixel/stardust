import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const theme = { prefersReducedTransparency: false, shouldUseHighContrastColors: false };
vi.mock("electron", () => ({ nativeTheme: theme }));

const { keepWindowGlass, setWindowGlass, solidWindowColor } = await import("./WindowGlass.ts");

function fakeWindow() {
  const calls: string[] = [];
  return {
    calls,
    window: {
      setVibrancy: (value: string | null) => calls.push(`vibrancy:${value}`),
      setBackgroundColor: (value: string) => calls.push(`color:${value}`),
    } as never,
  };
}
const mac = { platform: "darwin", solidColor: "#ffffff" } as const;

describe("window glass", () => {
  beforeEach(() => {
    theme.prefersReducedTransparency = false;
    theme.shouldUseHighContrastColors = false;
  });

  it("puts the material in before the window turns see-through, and takes it out after", () => {
    const { window, calls } = fakeWindow();
    expect(setWindowGlass(window, true, mac)).toBe(true);
    expect(calls).toEqual(["vibrancy:under-window", "color:#00000000"]);
    calls.length = 0;
    expect(setWindowGlass(window, false, mac)).toBe(false);
    expect(calls).toEqual(["color:#ffffff", "vibrancy:null"]);
  });

  it.each(["win32", "linux"] as const)("never touches a window on %s", (platform) => {
    const { window, calls } = fakeWindow();
    expect(setWindowGlass(window, true, { platform, solidColor: "#ffffff" })).toBe(false);
    expect(calls).toEqual([]);
  });

  it("stays solid under reduced transparency or high contrast", () => {
    for (const flag of ["prefersReducedTransparency", "shouldUseHighContrastColors"] as const) {
      theme[flag] = true;
      const { window, calls } = fakeWindow();
      expect(setWindowGlass(window, true, mac)).toBe(false);
      expect(calls).toEqual([]);
      theme[flag] = false;
    }
  });

  it("keeps a glass window see-through across a theme change and drops it when asked to", () => {
    const { window, calls } = fakeWindow();
    expect(keepWindowGlass(window, "darwin", solidWindowColor(true))).toBe(false);
    setWindowGlass(window, true, mac);
    calls.length = 0;
    expect(keepWindowGlass(window, "darwin", solidWindowColor(true))).toBe(true);
    expect(setWindowGlass(window, true, mac)).toBe(true);
    expect(calls).toEqual([]);
    theme.prefersReducedTransparency = true;
    calls.length = 0;
    expect(keepWindowGlass(window, "darwin", solidWindowColor(true))).toBe(false);
    expect(calls).toEqual(["color:#000000", "vibrancy:null"]);
  });
});
