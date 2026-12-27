import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

const base = "https://github.com/zds-xiaoxin/stardust/releases/download/v1.2.10/";
const assets = {
  darwin: {
    name: "Stardust-v1.2.10-macOS-arm64.zip",
    sha256: "197a23dc2bb7cd92b97060fcc0a886ea941f986e89e0606cf9d87ef812abaa18",
  },
  win32: {
    name: "Stardust-v1.2.10-Windows-x64-Setup.exe",
    sha256: "24a1598f3b60f1ddeb6445b966d9747a6f060d6e9ebb627438b7edd41b5914bc",
  },
};

export async function verifyAsset(file, expected) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  assert.equal(hash.digest("hex"), expected, "Published SHA-256 does not match downloaded asset");
}

export async function downloadBaseInstaller(platform, directory, verifiedInput) {
  const asset = Object.hasOwn(assets, platform) ? assets[platform] : undefined;
  assert.ok(asset, "The upgrade fixture supports macOS arm64 and Windows x64");
  if (verifiedInput) {
    await verifyAsset(verifiedInput, asset.sha256);
    return { file: verifiedInput, sha256: asset.sha256 };
  }
  const file = join(directory, asset.name);
  const partial = file + ".partial";
  const response = await fetch(base + asset.name, { signal: AbortSignal.timeout(180_000) });
  assert.ok(response.ok && response.body, "Download of the public v1.2.10 installer failed");
  const handle = await open(partial, "wx", 0o600);
  try {
    await pipeline(response.body, handle.createWriteStream());
    await verifyAsset(partial, asset.sha256);
    await rename(partial, file);
  } finally {
    await handle.close();
    await rm(partial, { force: true });
  }
  return { file, sha256: asset.sha256 };
}

export const windowsBaselineSha256 = assets.win32.sha256;
