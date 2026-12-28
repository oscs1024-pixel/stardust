import { expect, it } from "vite-plus/test";
import { installRequest } from "./activeInstall.ts";

it("rebuilds a fixed destination, four fields and version-free headers", () => {
  const sample = { install: "a".repeat(64), version: "1.3.0", os: "darwin", arch: "arm64" } as const;
  const input = { ...sample, account: "ignore", headers: { Cookie: "ignore" }, url: "invalid" };
  const r = installRequest(input);
  expect(r.url).toBe("https://www.xiaoxin666.cn/api/stardust");
  expect(JSON.parse(r.body)).toEqual(sample);
  expect(r.headers).toEqual({ "User-Agent": "Stardust", "Content-Type": "application/json", "Content-Length": Buffer.byteLength(r.body) });
});
