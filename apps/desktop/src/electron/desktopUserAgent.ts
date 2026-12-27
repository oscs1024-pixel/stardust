import type { App } from "electron";

// Let Electron construct the complete native UA, including its Chromium version.
// Pin it synchronously before any session can cache the localized product name.
export function pinDesktopUserAgent(app: Pick<App, "name" | "setName" | "userAgentFallback">) {
  const originalName = app.name;
  try {
    app.setName("Stardust");
    const nativeUserAgent = app.userAgentFallback;
    app.userAgentFallback = nativeUserAgent;
  } finally {
    app.setName(originalName);
  }
}
