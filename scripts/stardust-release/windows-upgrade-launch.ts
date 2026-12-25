// @effect-diagnostics nodeBuiltinImport:off
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createWriteStream, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { finished } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type Browser, type Page } from "playwright-core";

export async function verifyWindowsLaunch(
  executable: string,
  version: string,
  env: NodeJS.ProcessEnv,
  logPrefix: string,
  verifyPage: (page: Page) => Promise<void>,
) {
  const metadata = JSON.parse(
    readFileSync(join(dirname(executable), "resources", "stardust-build.json"), "utf8"),
  );
  assert.equal(metadata.communityVersion, version);
  const probe = createServer();
  await new Promise<void>((done, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", done);
  });
  const address = probe.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((done, reject) =>
    probe.close((error) => (error ? reject(error) : done())),
  );
  const origin = `http://127.0.0.1:${address.port}`;
  const child = spawn(
    executable,
    ["--remote-debugging-address=127.0.0.1", `--remote-debugging-port=${address.port}`],
    { cwd: dirname(executable), env, stdio: ["ignore", "pipe", "pipe"] },
  );
  const stdout = createWriteStream(logPrefix + "-stdout.log");
  const stderr = createWriteStream(logPrefix + "-stderr.log");
  child.stdout.pipe(stdout);
  child.stderr.pipe(stderr);
  const exit = new Promise<{ code: number | null; signal: string | null; error?: string }>(
    (done) => {
      child.once("exit", (code, signal) => done({ code, signal }));
      child.once("error", (error) => done({ code: null, signal: null, error: error.message }));
    },
  );
  let browser: Browser | undefined;
  let stage = "DevTools endpoint";
  const startup = async () => {
    const deadline = Date.now() + 65_000;
    let endpoint: URL | undefined;
    while (Date.now() < deadline) {
      const response = await fetch(origin + "/json/version", { signal: AbortSignal.timeout(1200) })
        .then((result) => result.json())
        .catch(() => undefined);
      if (typeof response?.webSocketDebuggerUrl === "string") {
        endpoint = new URL(response.webSocketDebuggerUrl);
        break;
      }
      await delay(250, undefined, { ref: false });
    }
    assert.ok(endpoint && endpoint.protocol === "ws:" && endpoint.host === new URL(origin).host);
    stage = "connect to installed app";
    browser = await chromium.connectOverCDP(endpoint.href, { timeout: 10_000, noDefaults: true });
    stage = "main window";
    for (
      const limit = Date.now() + 65_000;
      Date.now() < limit;
      await delay(250, undefined, { ref: false })
    ) {
      const page = browser
        .contexts()
        .flatMap((context) => context.pages())
        .find((window) => !window.isClosed() && window.url().startsWith("t3code://app/"));
      if (page) {
        stage = "upgrade UI checks";
        await verifyPage(page);
        return browser;
      }
    }
    throw new Error("Installed Stardust did not open its main window");
  };
  try {
    const connectedBrowser = await Promise.race([
      startup(),
      exit.then((result) => {
        throw new Error(`Installed Stardust exited during ${stage}: ${JSON.stringify(result)}`);
      }),
    ]);
    assert.ok(connectedBrowser.isConnected(), "Installed Stardust closed before shutdown");
    const session = await connectedBrowser.newBrowserCDPSession();
    // Electron can exit before DevTools acknowledges Browser.close.
    const quit = session.send("Browser.close").catch((error: unknown) => {
      if (connectedBrowser.isConnected() && child.exitCode === null) throw error;
    });
    const result = await Promise.race([
      exit,
      quit.then(() => exit),
      delay(15_000, null, { ref: false }),
    ]);
    assert.equal(
      result?.code,
      0,
      `Installed Stardust did not quit cleanly: ${JSON.stringify(result)}`,
    );
    return result;
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try {
        execFileSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
          timeout: 10_000,
          stdio: "ignore",
        });
      } catch {
        child.kill();
      }
    }
    await Promise.race([
      browser?.close().catch(() => undefined),
      delay(5000, undefined, { ref: false }),
    ]);
    await Promise.race([
      Promise.all([finished(stdout), finished(stderr)]),
      delay(5000, undefined, { ref: false }),
    ]);
    console.log("Installed Stardust process", logPrefix, JSON.stringify(await exit));
  }
}
