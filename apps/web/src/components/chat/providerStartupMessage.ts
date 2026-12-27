import { uiText } from "../../i18n";

// An early process exit does not establish whether credentials or connectivity failed.
export function providerStartupMessage(message: string) {
  return /^Claude Code process exited with code \d+ before it started\. Check the server logs for the provider's output, then retry the turn\.$/.test(message)
    ? uiText("Claude could not start. Check your connection and sign-in, then try again.")
    : null;
}
