import { afterEach, expect, it } from "vitest";
import { syncCustomLocale } from "../../i18n/customLocale";
import { assistantDisplayName } from "./assistantDisplayName";
import { providerStartupMessage } from "../chat/providerStartupMessage";

afterEach(() => syncCustomLocale("en"));

it("only localizes unchanged built-in assistant names", () => {
  const chief = { id: "bot-chief", name: "星尘总管家" };
  syncCustomLocale("en");
  expect(assistantDisplayName(chief)).toBe("Stardust chief");
  expect(assistantDisplayName({ ...chief, name: "Custom" })).toBe("Custom");
  expect(assistantDisplayName({ ...chief, id: "custom" })).toBe(chief.name);
  syncCustomLocale("zh");
  expect(assistantDisplayName(chief)).toBe(chief.name);
});

it("explains an early exit without guessing the cause or replacing unrelated failures", () => {
  const message = "Claude Code process exited with code 1 before it started. Check the server logs for the provider's output, then retry the turn.";
  syncCustomLocale("zh");
  expect(providerStartupMessage(message)).toContain("检查网络和账号");
  syncCustomLocale("en");
  expect(providerStartupMessage(message)).toContain("sign-in");
  expect(providerStartupMessage("permission denied")).toBeNull();
});
