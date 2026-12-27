import { expect, it } from "vite-plus/test";
import { pinDesktopUserAgent } from "./desktopUserAgent.ts";

it.each(["星尘", "Stardust"])("keeps the native UA stable while displaying %s", (name) => {
  let fallback: string | undefined;
  const app = {
    name: "Stardust Beta",
    setName(value: string) {
      this.name = value;
    },
    get userAgentFallback(): string {
      return fallback ?? `Mozilla/5.0 ${this.name.replaceAll(" ", "")}/1.2.9 Chrome/152 Electron/44`;
    },
    set userAgentFallback(value: string) {
      fallback = value;
    },
  };
  pinDesktopUserAgent(app);
  expect(app.name).toBe("Stardust Beta");
  const sessionUA = app.userAgentFallback;
  expect(sessionUA).toBe("Mozilla/5.0 Stardust/1.2.9 Chrome/152 Electron/44");
  for (let i = 0; i < 2; i++) {
    app.setName(name);
    expect(app.name).toBe(name);
    expect(app.userAgentFallback).toBe(sessionUA);
  }
});
