import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("./liteGlass.css", () => ({}));
const { liteGlassAvailable, liteGlassWanted } = await import("./liteGlass");

const mac = { desktop: true, platform: "mac", phone: false } as const;
const on = {
  ...mac,
  setting: DEFAULT_CLIENT_SETTINGS.glassEffect,
  themeId: undefined,
  reducedTransparency: false,
  highContrast: false,
};

describe("lite glass", () => {
  it("is on by default for the macOS desktop app", () => {
    expect(liteGlassWanted(on)).toBe(true);
  });

  it.each([
    ["Windows", { platform: "windows" }],
    ["Linux", { platform: "linux" }],
    ["a browser", { desktop: false }],
    ["the phone layout", { phone: true }],
  ] as const)("is off and offers no switch on %s", (_name, surface) => {
    expect(liteGlassWanted({ ...on, ...surface })).toBe(false);
    expect(liteGlassAvailable({ ...mac, ...surface })).toBe(false);
  });

  it("stays solid under a color theme it does not style", () => {
    expect(liteGlassWanted({ ...on, themeId: "stardust" })).toBe(true);
    expect(liteGlassWanted({ ...on, themeId: "apple" })).toBe(true);
    expect(liteGlassWanted({ ...on, themeId: "nord" })).toBe(false);
  });

  it("falls back to solid under reduced transparency or more contrast, and when switched off", () => {
    expect(liteGlassWanted({ ...on, reducedTransparency: true })).toBe(false);
    expect(liteGlassWanted({ ...on, highContrast: true })).toBe(false);
    expect(liteGlassWanted({ ...on, setting: false })).toBe(false);
  });
});
