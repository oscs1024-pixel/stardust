// @effect-diagnostics nodeBuiltinImport:off
import { lstatSync, readdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";

function untouched(directory: string): boolean {
  if (!isAbsolute(directory)) return false;
  try {
    if (!lstatSync(directory).isDirectory()) return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
  return readdirSync(directory).length === 0;
}

// Run before profile migration, the single-instance probe and server startup.
// An unknown or nonempty directory is never evidence of a new installation.
export function isBlankInstallation(input: {
  baseDir: string;
  profile: string;
  appDataDirectory: string;
  legacyState: string | null;
}) {
  try {
    if (!untouched(input.baseDir) || !untouched(input.profile)) return false;
    if (input.legacyState && !untouched(input.legacyState)) return false;
    return ["t3code-v2", "t3code", "T3 Code (Alpha)"].every((name) =>
      untouched(join(input.appDataDirectory, name)),
    );
  } catch {
    return false;
  }
}

let pending = false;
export function rememberBlankInstallation(blank: boolean) {
  pending = blank;
}

// The preload already merges only absent keys and flushes Chromium storage.
// Consume the seed once, never resurrecting a choice after a reload or reset.
export function firstWindowSettings(imported: Record<string, string> | null) {
  const seed = pending;
  pending = false;
  if (!seed || imported !== null) return imported;
  return {
    "stardust:welcome-once": "1",
    "t3code:workbench-mode:v1": JSON.stringify({
      state: { mode: "orca", resumeMode: "orca" },
      version: 0,
    }),
  };
}
