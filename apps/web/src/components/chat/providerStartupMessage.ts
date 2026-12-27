import { uiText } from "../../i18n";

// An early process exit does not establish whether credentials or connectivity failed.
export function providerStartupMessage(message: string) {
  return /^Claude Code process exited with code \d+ before it started\. Check the server logs for the provider's output, then retry the turn\.$/.test(message)
    ? uiText("Claude could not start. Check your connection and sign-in, then try again.")
    : null;
}

export function welcomeStatusMessage(detail: string) {
  if (/^(?:Codex app-server provider probe failed|Claude Agent CLI failed)/i.test(detail)) {
    return uiText("Could not connect. Open setup to check your installation and sign-in.");
  }
  return providerStartupMessage(detail) ?? detail;
}
