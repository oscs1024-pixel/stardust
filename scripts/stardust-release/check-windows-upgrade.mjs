import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { windowsBaselineSha256 } from "./upgrade-assets.mjs";

const [, , file, version] = process.argv;
assert.ok(version);
const receipt = JSON.parse(readFileSync(file, "utf8"));
assert.equal(receipt.platform, "win32");
assert.equal(receipt.target, version);
assert.equal(receipt.baselineSha256, windowsBaselineSha256);
assert.ok(!receipt.error);
for (const key of ["sameInstallPath", "uninstalled", "cleaned"]) {
  assert.equal(receipt[key], true, key);
}
for (const phase of ["before", "after", "restart"]) {
  const result = receipt[phase];
  assert.equal(result.version, phase === "before" ? "1.2.10" : version);
  for (const key of ["oldMessageVisible", "savedSettingRetained", "settingVisible", "picture"]) {
    assert.equal(result[key], true, phase + "." + key);
  }
  assert.equal(result.exit.code, 0);
}
