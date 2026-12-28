// @effect-diagnostics nodeBuiltinImport:off -- Tests use a real temporary profile and synchronous startup APIs.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { canImportDesktopStorage, mergeLegacyLocalStorage } from "../legacyLocalStorageMerge.ts";
import { firstWindowSettings, isBlankInstallation, rememberBlankInstallation } from "./firstWorkbench.ts";

const key = "t3code:workbench-mode:v1";
const roots: string[] = [];
function setup() {
  const root = mkdtempSync(join(tmpdir(), "assistant-start-"));
  roots.push(root);
  return { baseDir: join(root, "data"), profile: join(root, "profile"), appDataDirectory: root, legacyState: join(root, "prior") };
}
afterEach(() => {
  rememberBlankInstallation(false);
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
it("seeds an empty desktop only once", () => {
  const paths = setup();
  mkdirSync(paths.profile);
  rememberBlankInstallation(isBlankInstallation(paths));
  expect(JSON.parse(firstWindowSettings(null)![key]!).state.mode).toBe("orca");
  expect(firstWindowSettings(null)).toBeNull();
});
for (const mode of ["custom", "orca"]) {
  it("preserves an existing " + mode + " choice including explicit opt-out", () => {
    const paths = setup();
    const value = JSON.stringify({ state: { mode, resumeMode: mode }, version: 0 });
    const store = new Map([[key, value]]);
    rememberBlankInstallation(isBlankInstallation(paths));
    mergeLegacyLocalStorage({getItem: k => store.get(k) ?? null, setItem: (k,v) => store.set(k,v)}, firstWindowSettings(null)!);
    expect(store.get(key)).toBe(value);
    mkdirSync(paths.profile);
    writeFileSync(join(paths.profile, "Preferences"), "{}");
    expect(isBlankInstallation(paths)).toBe(false);
  });
}
for (const settings of ["missing", "corrupt"]) {
  it("keeps unconfigured upgraded chats with " + settings + " settings in classic mode", () => {
    const paths = setup();
    const dir = join(paths.baseDir, "userdata");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "statev2.sqlite"), "fixture");
    if (settings === "corrupt") writeFileSync(join(dir, "settings.json"), "{");
    expect(isBlankInstallation(paths)).toBe(false);
  });
}
it("does not seed legacy, unknown or imported profiles", () => {
  const paths = setup();
  expect(isBlankInstallation({ ...paths, profile: "relative" })).toBe(false);
  writeFileSync(paths.legacyState, "unknown");
  expect(isBlankInstallation(paths)).toBe(false);
  rememberBlankInstallation(true);
  expect(firstWindowSettings({ prior: "yes" })).toEqual({ prior: "yes" });
});

it("does not consume the first preference in the initial empty document", () => {
  rememberBlankInstallation(true);
  const load = (scheme: string) => canImportDesktopStorage(scheme) ? firstWindowSettings(null) : null;
  expect(load("about:")).toBeNull();
  expect(load("data:")).toBeNull();
  expect(load("t3code:")?.[key]).toBeDefined();
  expect(load("t3code:")).toBeNull();
});
