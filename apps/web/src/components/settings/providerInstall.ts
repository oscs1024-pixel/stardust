import type { ExecutionEnvironmentPlatformOs } from "@t3tools/contracts";
import { resolveOnboardingProviderInstallCommand } from "../../onboarding/providerReadiness.logic";

const guides = new Map<string, string>([
  ["claudeAgent", "https://code.claude.com/docs/en/setup"],
  ["codex", "https://developers.openai.com/codex/cli/"],
  ["cursor", "https://cursor.com/docs/cli/installation"],
  ["fx", "https://fx.sh/"],
  ["grok", "https://x.ai/cli"],
  ["kiro", "https://kiro.dev/docs/cli/"],
  ["muse", "https://dev.meta.ai/docs/muse-code"],
  ["opencode", "https://opencode.ai/docs/"],
  ["pi", "https://pi.dev/"],
  ["antigravity", "https://antigravity.google/docs/cli"],
]);

export function providerInstall(
  driver: string,
  os: ExecutionEnvironmentPlatformOs,
  canOperate: boolean,
  documentationUrl?: string | null,
) {
  const docs = guides.get(driver) ?? documentationUrl;
  if (!docs || !URL.canParse(docs)) return null;
  const url = new URL(docs);
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const native: "codex" | "claudeAgent" | null =
    driver === "claudeAgent" || driver === "codex" ? driver : null;
  const command =
    native && canOperate && os !== "unknown"
      ? resolveOnboardingProviderInstallCommand(native, os)
      : undefined;
  return {
    docs,
    native,
    command,
    source: command ? (native === "codex" ? "chatgpt.com" : "claude.ai") : url.hostname,
  };
}
