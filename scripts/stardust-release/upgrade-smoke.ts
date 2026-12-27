// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { preparePlaywrightCopy } from "./playwright-copy.ts";
import { verifyWindowsLaunch } from "./windows-upgrade-launch.ts";
import { downloadBaseInstaller } from "./upgrade-assets.mjs";

const { values } = parseArgs({
  options: {
    output: { type: "string" },
    version: { type: "string" },
    package: { type: "string" },
    "baseline-only": { type: "boolean" },
    "baseline-package": { type: "string" },
    "diagnose-windows-copy": { type: "boolean" },
  },
});
assert.ok(values.output && values.version && (values.package || values["baseline-only"]));
const windows = process.platform === "win32";
assert.ok(
  (windows && process.arch === "x64" && process.env.GITHUB_ACTIONS === "true") ||
    (process.platform === "darwin" && process.arch === "arm64"),
  "Use an Apple silicon test machine or a disposable Windows Actions runner",
);
const output = resolve(values.output);
const candidate = values.package && resolve(values.package);
assert.ok(!values["diagnose-windows-copy"] || (windows && values["baseline-only"]));
mkdirSync(output, { recursive: true });
const root = mkdtempSync(join(tmpdir(), "stardust-upgrade-"));
const home = join(root, "home");
const userdata = join(home, "userdata");
const profile = join(home, "electron-profile");
const workspace = join(root, "fixture-project");
const database = join(userdata, "statev2.sqlite");
const settings = join(userdata, "settings.json");
const installedMac = join(root, "Stardust.app");
const executableFile = join(root, "installed.txt");
// The first message of the thread in the desktop-launch fixture.
const message = "Does the release open?";
const evidence: Record<string, unknown> = { target: values.version, platform: process.platform };
const fixtureServer = createServer((_request, response) => response.writeHead(404).end());
let windowsInstallAttempted = false;

function windowsShell(action: string, args: string[] = []) {
  execFileSync(
    "pwsh",
    [
      "-NoProfile",
      "-File",
      join(import.meta.dirname, "windows-shell.ps1"),
      "-Action",
      action,
      ...args,
    ],
    { stdio: "inherit" },
  );
}

function installWindows(setup: string, version: string) {
  windowsInstallAttempted = true;
  windowsShell("install", ["-Setup", setup, "-Version", version, "-Output", executableFile]);
  return readFileSync(executableFile, "utf8").trim();
}

function installMac(archive: string) {
  execFileSync("/usr/bin/ditto", ["-x", "-k", archive, root]);
  const name = execFileSync(
    "/usr/libexec/PlistBuddy",
    ["-c", "Print :CFBundleExecutable", join(installedMac, "Contents/Info.plist")],
    { encoding: "utf8" },
  ).trim();
  return join(installedMac, "Contents/MacOS", name);
}

function seed() {
  mkdirSync(userdata, { recursive: true });
  mkdirSync(workspace);
  writeFileSync(
    settings,
    JSON.stringify({
      enableProviderUpdateChecks: false,
      // Differs from the default, which the app would drop when it saves.
      responseStreamingMode: "turn",
      providerInstances: {
        codex: { driver: "codex", enabled: false },
        claudeAgent: { driver: "claudeAgent", enabled: false },
      },
    }),
  );
  writeFileSync(
    join(userdata, "client-settings.json"),
    JSON.stringify({
      language: "en",
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    }),
  );
  cpSync(join(import.meta.dirname, "../fixtures/desktop-launch/statev2.sqlite"), database);
  const db = new DatabaseSync(database);
  try {
    db.prepare("UPDATE projection_projects SET workspace_root = ?").run(workspace);
    assert.ok(db.prepare("SELECT 1 FROM projection_thread_messages WHERE text = ?").get(message));
  } finally {
    db.close();
  }
}

function checkDisk() {
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    assert.ok(
      db
        .prepare("SELECT 1 FROM projection_thread_messages WHERE thread_id = ? AND text = ?")
        .get("launch-check-thread", message),
    );
    assert.equal(JSON.parse(readFileSync(settings, "utf8")).responseStreamingMode, "turn");
  } finally {
    db.close();
  }
}

async function mainWindow(app: ElectronApplication) {
  for (const deadline = Date.now() + 60_000; Date.now() < deadline; await delay(250)) {
    const page = app.windows().find((window) => window.url().startsWith("t3code://app/"));
    if (page) return page;
  }
  throw new Error(`No main window. Open: ${app.windows().map((window) => window.url())}`);
}

const protocolKey = String.raw`HKCU\Software\Classes\t3code`;
const protocolFile = join(root, "protocol.reg");
const currentProtocolFile = join(root, "current-protocol.reg");
function exportProtocol(file: string) {
  execFileSync("reg", ["export", protocolKey, file, "/y"], { stdio: "pipe" });
  return readFileSync(file);
}

function restoreProtocol() {
  const expected = readFileSync(protocolFile);
  let actual: Buffer | undefined;
  try {
    actual = exportProtocol(currentProtocolFile);
  } catch {
    // Restore the original registration if the app removed it.
  }
  if (!actual?.equals(expected)) {
    execFileSync("reg", ["import", protocolFile], { stdio: "pipe" });
    assert.deepEqual(exportProtocol(currentProtocolFile), expected);
  }
}

function copyAppLogs(phase: string) {
  const appData = join(home, "AppData", "Roaming");
  for (const [prefix, directory] of [
    ["desktop", appData],
    ["app", join(userdata, "logs")],
  ]) {
    if (!existsSync(directory)) continue;
    const files = readdirSync(directory, { withFileTypes: true, recursive: true });
    let count = 0;
    for (const file of files) {
      if (!file.isFile() || !/\.(?:log|ndjson|jsonl)(?:\.\d+)?$/.test(file.name)) continue;
      const content = readFileSync(join(file.parentPath, file.name));
      writeFileSync(
        join(output, `upgrade-${phase}-${prefix}-${count++}-${file.name}`),
        content.subarray(-512_000),
      );
    }
  }
}

function launchEnv(): Record<string, string> {
  const address = fixtureServer.address();
  assert.ok(address && typeof address !== "string");
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    T3CODE_HOME: home,
    T3CODE_DESKTOP_USER_DATA_DIR: profile,
    T3CODE_ENVIRONMENT_LABEL: "Synthetic upgrade fixture",
    T3CODE_TELEMETRY_ENABLED: "false",
    STARDUST_UPDATE_FIXTURE_PORT: String(address.port),
  };
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

async function openRoute(page: Page, route: string) {
  await page.evaluate((hash) => {
    location.hash = hash;
  }, route);
}

async function verifyConversation(page: Page) {
  const environmentFile = join(userdata, "environment-id");
  for (const deadline = Date.now() + 30_000; !existsSync(environmentFile); await delay(250))
    assert.ok(Date.now() < deadline, "The app did not write its environment ID");
  const route = `#/${readFileSync(environmentFile, "utf8").trim()}/launch-check-thread`;
  await page.waitForLoadState("load");
  await page.locator("#root > *").first().waitFor({ state: "attached", timeout: 60_000 });
  await openRoute(page, route);
  await page.getByText(message, { exact: true }).waitFor({ timeout: 60_000 });
}

async function verifyCopiedApp(executable: string, version: string, phase: string) {
  const scratch = join(root, phase);
  mkdirSync(scratch);
  const copy = await preparePlaywrightCopy(executable, scratch);
  const app = await _electron.launch({
    executablePath: copy,
    args: ["--no-sandbox", "--disable-background-networking"],
    env: launchEnv(),
    timeout: 60_000,
  });
  const child = app.process();
  if (windows) {
    child.stdout?.on("data", (data) => process.stdout.write(data));
    child.stderr?.on("data", (data) => process.stderr.write(data));
  }
  child.once("exit", (code, signal) => console.log("Playwright copy exited", { code, signal }));
  try {
    const actualVersion = await Promise.race([
      app.evaluate(({ app }) => app.getVersion()),
      delay(20_000, undefined, { ref: false }).then(() => {
        throw new Error("Timed out reading the installed app version");
      }),
    ]);
    assert.equal(actualVersion, version);
    const page = await mainWindow(app);
    const external = /^https?:\/\/(?!127\.0\.0\.1(?::|\/)|localhost(?::|\/))/;
    if (values["diagnose-windows-copy"]) {
      const windowsAtRoute = app
        .windows()
        .map((window) => ({ window, url: window.url().split("#")[0] }));
      try {
        await page.context().route(external, (route) => route.abort());
      } catch (error) {
        evidence.copyContextRoute = {
          error: String(error),
          code: child.exitCode,
          signal: child.signalCode,
          mainWindowClosed: page.isClosed(),
          windows: windowsAtRoute.map(({ window, url }) => ({
            url: url.startsWith("data:") ? "splash" : url,
            closed: window.isClosed(),
          })),
        };
        console.log("Playwright context routing failed before teardown", evidence.copyContextRoute);
      }
    }
    // Context-wide interception can race the connecting splash closing as the main window opens.
    await page.route(external, (route) => route.abort());
    try {
      await verifyConversation(page);
    } catch (error) {
      await page
        .screenshot({ path: join(output, `upgrade-${phase}-failed.png`), timeout: 10_000 })
        .catch(() => undefined);
      evidence.failedAt = page.url();
      evidence.failedText = await page
        .locator("body")
        .innerText({ timeout: 2000 })
        .then((text) => text.slice(0, 1500))
        .catch(() => undefined);
      throw error;
    }
    const picture = await page
      .screenshot({ path: join(output, `upgrade-${phase}.png`), timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    return { version, oldMessageVisible: true, savedSettingRetained: true, picture };
  } finally {
    const wasRunning = child.exitCode === null && child.signalCode === null;
    try {
      await Promise.race([
        app.close().catch(() => undefined),
        delay(10_000, undefined, { ref: false }),
      ]);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      if (windows)
        evidence.copyProcess = { wasRunning, code: child.exitCode, signal: child.signalCode };
    }
  }
}

async function verifyInstalled(executable: string, version: string, phase: string) {
  if (!windows) return verifyCopiedApp(executable, version, phase);
  const env = launchEnv();
  if (!values["diagnose-windows-copy"]) {
    Object.assign(env, {
      APPDATA: join(home, "AppData", "Roaming"),
      LOCALAPPDATA: join(home, "AppData", "Local"),
      CODEX_HOME: join(home, "codex"),
      T3CODE_DISABLE_AUTO_UPDATE: "true",
      NO_PROXY: "127.0.0.1,localhost",
      no_proxy: "127.0.0.1,localhost",
    });
    for (const key of [
      "GH_TOKEN",
      "GITHUB_TOKEN",
      "ACTIONS_RUNTIME_TOKEN",
      "ELECTRON_RUN_AS_NODE",
      "VITE_DEV_SERVER_URL",
      "T3CODE_DEV_SERVER_URL",
      "NODE_OPTIONS",
    ])
      delete env[key];
  }
  exportProtocol(protocolFile);
  try {
    if (values["diagnose-windows-copy"]) return await verifyCopiedApp(executable, version, phase);
    const logPrefix = join(output, `upgrade-${phase}`);
    const exit = await verifyWindowsLaunch(executable, version, env, logPrefix, async (page) => {
      try {
        await verifyConversation(page);
        await page.screenshot({ path: logPrefix + ".png", timeout: 30_000 });
        await openRoute(page, "#/settings/threads");
        const responseStreaming = page.getByRole("combobox", { name: "Response streaming" });
        if (!(await responseStreaming.isVisible()))
          await page
            .getByRole("button", { name: "Advanced", exact: true })
            .click({ timeout: 15_000 });
        await responseStreaming
          .getByText("Wait for the full response", { exact: true })
          .waitFor({ timeout: 30_000 });
        await responseStreaming.scrollIntoViewIfNeeded();
        await page.screenshot({ path: logPrefix + "-settings.png", timeout: 30_000 });
      } catch (error) {
        await page
          .screenshot({ path: logPrefix + "-failed.png", timeout: 5000 })
          .catch(() => undefined);
        throw error;
      }
    });
    return {
      version,
      oldMessageVisible: true,
      savedSettingRetained: true,
      settingVisible: true,
      picture: true,
      exit,
    };
  } finally {
    copyAppLogs(phase);
    restoreProtocol();
  }
}

try {
  await new Promise<void>((done) => fixtureServer.listen(0, "127.0.0.1", done));
  const baseline = await downloadBaseInstaller(process.platform, root, values["baseline-package"]);
  evidence.baselineSha256 = baseline.sha256;
  if (windows) windowsShell("assert-stopped");
  const oldExe = windows ? installWindows(baseline.file, "1.2.10") : installMac(baseline.file);
  seed();
  evidence.before = await verifyInstalled(oldExe, "1.2.10", "before");
  checkDisk();
  if (candidate) {
    // The updated bundle replaces the old macOS bundle at the same path. Keep the data
    // profile intact. Windows uses the candidate's real in-place NSIS installation.
    if (!windows) renameSync(installedMac, join(root, "old-Stardust.app"));
    if (windows) windowsShell("assert-stopped");
    const newExe = windows ? installWindows(candidate, values.version) : installMac(candidate);
    if (windows) {
      assert.equal(
        newExe.toLowerCase(),
        oldExe.toLowerCase(),
        "Upgrade changed the installed executable path",
      );
      evidence.sameInstallPath = true;
    }
    evidence.after = await verifyInstalled(newExe, values.version, "after");
    checkDisk();
    if (windows) {
      windowsShell("assert-stopped");
      evidence.restart = await verifyInstalled(newExe, values.version, "restart");
      checkDisk();
    }
  }
} catch (error) {
  evidence.error = String(error);
  throw error;
} finally {
  try {
    if (windowsInstallAttempted) {
      windowsShell("assert-stopped");
      windowsShell("uninstall", ["-RequireInstalled"]);
      evidence.uninstalled = true;
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
    evidence.cleaned = true;
  } finally {
    fixtureServer.close();
    writeFileSync(join(output, "upgrade-result.json"), JSON.stringify(evidence, null, 2) + "\n");
  }
}
