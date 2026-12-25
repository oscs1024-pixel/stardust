// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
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
import { _electron, type ElectronApplication } from "playwright-core";
import { preparePlaywrightCopy } from "./playwright-copy.ts";
import { downloadBaseInstaller } from "./upgrade-assets.mjs";

const { values } = parseArgs({
  options: {
    output: { type: "string" },
    version: { type: "string" },
    package: { type: "string" },
    "baseline-only": { type: "boolean" },
    "baseline-package": { type: "string" },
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

function installWindows(setup: string, version: string) {
  windowsInstallAttempted = true;
  execFileSync(
    "pwsh",
    [
      "-NoProfile",
      "-File",
      join(import.meta.dirname, "windows-shell.ps1"),
      "-Action",
      "install",
      "-Setup",
      setup,
      "-Version",
      version,
      "-Output",
      executableFile,
    ],
    { stdio: "inherit" },
  );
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

// The disposable copy can register itself for t3code links, which the uninstaller then leaves behind.
const protocolKey = String.raw`HKCU\Software\Classes\t3code`;
const protocolFile = join(root, "protocol.reg");
function saveProtocol() {
  if (windows) execFileSync("reg", ["export", protocolKey, protocolFile, "/y"]);
}
function restoreProtocol() {
  if (windows) execFileSync("reg", ["import", protocolFile], { stdio: "pipe" });
}

async function verifyInstalled(executable: string, version: string, phase: string) {
  const scratch = join(root, phase);
  mkdirSync(scratch);
  const copy = await preparePlaywrightCopy(executable, scratch);
  const address = fixtureServer.address();
  assert.ok(address && typeof address !== "string");
  saveProtocol();
  const app = await _electron.launch({
    executablePath: copy,
    args: ["--no-sandbox", "--disable-background-networking"],
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      T3CODE_HOME: home,
      T3CODE_DESKTOP_USER_DATA_DIR: profile,
      T3CODE_ENVIRONMENT_LABEL: "Synthetic upgrade fixture",
      T3CODE_TELEMETRY_ENABLED: "false",
      STARDUST_UPDATE_FIXTURE_PORT: String(address.port),
    },
    timeout: 60_000,
  });
  const child = app.process();
  try {
    const actualVersion = await Promise.race([
      app.evaluate(({ app }) => app.getVersion()),
      delay(20_000, undefined, { ref: false }).then(() => {
        throw new Error("Timed out reading the installed app version");
      }),
    ]);
    assert.equal(actualVersion, version);
    // The first window can be a start screen that closes before the main window opens.
    const page = await mainWindow(app);
    await page
      .context()
      .route(/^https?:\/\/(?!127\.0\.0\.1(?::|\/)|localhost(?::|\/))/, (route) => route.abort());
    // The sidebar can keep the thread in a collapsed category, so open it by address.
    const environmentFile = join(userdata, "environment-id");
    for (const deadline = Date.now() + 30_000; !existsSync(environmentFile); await delay(250))
      assert.ok(Date.now() < deadline, "The app did not write its environment ID");
    const route = `#/${readFileSync(environmentFile, "utf8").trim()}/launch-check-thread`;
    await page.waitForLoadState("load");
    await page.locator("#root > *").first().waitFor({ state: "attached", timeout: 60_000 });
    await page.evaluate((hash) => {
      location.hash = hash;
    }, route);
    try {
      await page.getByText(message, { exact: true }).waitFor({ timeout: 60_000 });
    } catch (error) {
      await page
        .screenshot({ path: join(output, `upgrade-${phase}-failed.png`), timeout: 10_000 })
        .catch(() => undefined);
      evidence.failedAt = page.url();
      evidence.failedText = (await page.locator("body").innerText()).slice(0, 1500);
      throw error;
    }
    // The picture is extra evidence. A slow runner that cannot draw it does not fail the upgrade.
    const picture = await page
      .screenshot({ path: join(output, `upgrade-${phase}.png`), timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    return { version, oldMessageVisible: true, savedSettingRetained: true, picture };
  } finally {
    try {
      await Promise.race([app.close(), delay(10_000, undefined, { ref: false })]);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      restoreProtocol();
    }
  }
}

try {
  await new Promise<void>((done) => fixtureServer.listen(0, "127.0.0.1", done));
  const baseline = await downloadBaseInstaller(process.platform, root, values["baseline-package"]);
  evidence.baselineSha256 = baseline.sha256;
  const oldExe = windows ? installWindows(baseline.file, "1.2.10") : installMac(baseline.file);
  seed();
  evidence.before = await verifyInstalled(oldExe, "1.2.10", "before");
  checkDisk();
  if (candidate) {
    // The updated bundle replaces the old macOS bundle at the same path. Keep the data
    // profile intact. Windows uses the candidate's real in-place NSIS installation.
    if (!windows) renameSync(installedMac, join(root, "old-Stardust.app"));
    const newExe = windows ? installWindows(candidate, values.version) : installMac(candidate);
    if (windows)
      assert.equal(dirname(newExe), dirname(oldExe), "Upgrade changed install directory");
    evidence.after = await verifyInstalled(newExe, values.version, "after");
    checkDisk();
  }
} catch (error) {
  evidence.error = String(error);
  throw error;
} finally {
  try {
    if (windowsInstallAttempted) {
      execFileSync(
        "pwsh",
        [
          "-NoProfile",
          "-File",
          join(import.meta.dirname, "windows-shell.ps1"),
          "-Action",
          "uninstall",
        ],
        { stdio: "inherit" },
      );
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
    evidence.cleaned = true;
  } finally {
    fixtureServer.close();
    writeFileSync(join(output, "upgrade-result.json"), JSON.stringify(evidence, null, 2) + "\n");
  }
}
