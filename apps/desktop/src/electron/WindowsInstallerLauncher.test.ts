// @effect-diagnostics nodeBuiltinImport:off -- In-memory child process and readiness stream.
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vite-plus/test";
import { spawnWindowsInstaller } from "./WindowsInstallerLauncher.ts";

const spawn = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn }));
vi.mock("node:fs", () => ({ promises: { appendFile: async () => {} } }));

function helper() {
  const child = Object.assign(new EventEmitter(), {
    pid: 123,
    exitCode: null,
    stdout: new PassThrough(),
    unref: vi.fn(),
    kill: vi.fn(),
  });
  spawn.mockReset().mockReturnValue(child);
  return child;
}

it("waits for a complete script marker, not the console host spawn", async () => {
  const child = helper();
  const script = "Write-Output '星 尘''s'";
  const ready = spawnWindowsInstaller(script, "update.log");
  const [host, args, options] = spawn.mock.calls[0]!;
  expect(host).toMatch(/conhost\.exe$/);
  expect(args[0]).toBe("--headless");
  expect(args[1]).toMatch(/powershell\.exe$/);
  expect(Buffer.from(args.at(-1), "base64").toString("utf16le")).toBe(script);
  expect(options).toMatchObject({ detached: true, windowsHide: true });
  child.emit("spawn");
  child.stdout.write("STARDUST_");
  await Promise.resolve();
  expect(child.unref).not.toHaveBeenCalled();
  child.stdout.write("READY\r\n");
  await ready;
  expect(child.unref).toHaveBeenCalledOnce();
  expect(child.kill).not.toHaveBeenCalled();
});

it("rejects even a clean exit before the marker", async () => {
  const child = helper();
  const ready = spawnWindowsInstaller("exit 0", "update.log");
  child.emit("exit", 0);
  await expect(ready).rejects.toThrow("before readiness (0)");
});

it("stops an unresponsive helper on timeout", async () => {
  vi.useFakeTimers();
  try {
    const child = helper();
    const ready = spawnWindowsInstaller("", "update.log");
    vi.advanceTimersByTime(15000);
    await expect(ready).rejects.toThrow("timed out");
    expect(child.kill).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it("never starts an oversized encoded command", async () => {
  helper();
  await expect(spawnWindowsInstaller("长".repeat(13000), "update.log")).rejects.toThrow("too long");
  expect(spawn).not.toHaveBeenCalled();
});
