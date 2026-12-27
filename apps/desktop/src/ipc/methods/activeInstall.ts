// @effect-diagnostics nodeBuiltinImport:off
import { request } from "node:https";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { makeIpcMethod } from "../DesktopIpc.ts";
import { ACTIVE_INSTALL_CHANNEL } from "../channels.ts";

const beat = Schema.Struct({
  install: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  version: Schema.String.check(Schema.isPattern(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/)),
  os: Schema.Literals(["darwin", "win32", "linux"]),
  arch: Schema.Literals(["arm64", "x64"]),
});

export function installRequest({ install, version, os, arch }: typeof beat.Type) {
  const body = JSON.stringify({ install, version, os, arch });
  return {
    url: "https://www.xiaoxin666.cn/api/stardust",
    headers: {
      "User-Agent": "Stardust",
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
    },
    body,
  };
}

// No renderer headers, session cookies, redirects, retries or caller-supplied destination.
export const activeInstall = makeIpcMethod({
  channel: ACTIVE_INSTALL_CHANNEL,
  payload: beat,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.activeInstall")(function* (payload) {
    const { url, body, headers } = installRequest(payload);
    return yield* Effect.promise(() => new Promise<boolean>((resolve) => {
      const req = request(url, { method: "POST", headers, signal: AbortSignal.timeout(10_000) }, (res) => {
        res.on("error", () => resolve(false));
        res.resume();
        resolve((res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300);
      });
      req.on("error", () => resolve(false));
      req.end(body);
    }));
  }),
});
