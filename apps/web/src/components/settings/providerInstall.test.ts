import { expect, it } from "vite-plus/test";
import { providerInstall } from "./providerInstall";
import { resolveOnboardingProviderInstallCommand } from "../../onboarding/providerReadiness.logic";

it.each(["darwin", "linux", "windows"] as const)(
  "reuses the official welcome commands on %s",
  (os) => {
    for (const driver of ["claudeAgent", "codex"] as const) {
      const plan = providerInstall(driver, os, true);
      expect(plan?.command).toBe(resolveOnboardingProviderInstallCommand(driver, os));
      expect(plan?.command).toContain(plan!.source);
      expect(providerInstall(driver, os, false)?.command).toBeUndefined();
      expect(providerInstall(driver, "unknown", true)?.command).toBeUndefined();
    }
  },
);

it.each(["cursor", "fx", "grok", "kiro", "muse", "opencode", "pi", "antigravity"])(
  "offers %s official instructions without guessing a shell command",
  (driver) => {
    const plan = providerInstall(driver, "darwin", true);
    expect(plan?.docs).toMatch(/^https:\/\//);
    expect(plan?.command).toBeUndefined();
  },
);
it("does not invent installation routes or trust executable URLs", () => {
  expect(providerInstall("other", "darwin", true)).toBeNull();
  expect(providerInstall("acpRegistry", "darwin", true, "javascript:example")).toBeNull();
  expect(providerInstall("acpRegistry", "darwin", true, "https://example.org/setup")?.source).toBe(
    "example.org",
  );
});
