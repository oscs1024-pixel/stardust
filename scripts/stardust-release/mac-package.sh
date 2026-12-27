#!/usr/bin/env bash
set -euo pipefail
out="$(cd "$T3CODE_DESKTOP_OUTPUT_DIR" && pwd -P)"
built="$(find "$out" -maxdepth 3 -name '*.app' -path '*mac-arm64*' -print -quit)"
test -n "$built"
plist="$built/Contents/Info.plist"
for key in CFBundleIdentifier CFBundleName CFBundleExecutable; do
  /usr/libexec/PlistBuddy -c "Print :$key" "$plist" > "$out/$key.original"
done
[[ "$(cat "$out/CFBundleIdentifier.original")" == com.opensourcexiaoxin.stardust ]]
staged="$out/Stardust.app"
rm -rf "$staged"
ditto "$built" "$staged"
plist="$staged/Contents/Info.plist"
resources="$staged/Contents/Resources"
# V8 bytecode can contain absolute build paths (including UTF-16 strings).
# The server generates its local cache on first start when no seed is present.
rm -rf "$resources/server-compile-cache"
# Keep both node-pty launch paths executable in the signed and archived bundle.
pty_helpers="$resources/app.asar.unpacked/node_modules/node-pty"
for binary in "$pty_helpers"/build/Release/{pty.node,spawn-helper}; do
  /usr/bin/strip -S "$binary"
done
for helper in build/Release/spawn-helper prebuilds/darwin-arm64/spawn-helper; do
  test -f "$pty_helpers/$helper"
  chmod 0755 "$pty_helpers/$helper"
  [[ "$(stat -f '%Lp' "$pty_helpers/$helper")" == 755 ]]
done
plutil -replace CFBundleDisplayName -string Stardust "$plist"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$plist"
plutil -replace LSHasLocalizedDisplayName -bool YES "$plist"

mkdir -p "$resources"/{en,zh-Hans,zh_CN}.lproj
chinese="$(dirname "$0")/zh-Hans.lproj/InfoPlist.strings"
english="$resources/en.lproj/InfoPlist.strings"
plutil -create xml1 "$english"
plutil -convert json -o - "$chinese" | jq -r 'keys[]' | while IFS= read -r key; do
  value="$(plutil -extract "$key" raw "$plist")"
  # The menu bar uses CFBundleName. Localize it only: the base value locates the helpers and saved sign-ins.
  if [[ "$key" == CFBundleName ]]; then value=Stardust; fi
  [[ "$value" == *Stardust* ]]
  plutil -insert "$key" -string "$value" "$english"
done
for locale in zh-Hans zh_CN; do
  cp "$chinese" "$resources/$locale.lproj/InfoPlist.strings"
done

for helper_plist in "$staged"/Contents/Frameworks/*.app/Contents/Info.plist; do
  display_name="$(plutil -extract CFBundleDisplayName raw "$helper_plist")"
  plutil -replace CFBundleDisplayName -string "Stardust Helper${display_name#* Helper}" "$helper_plist"
done
commit="$(git rev-parse HEAD)"
node -e '
  const fs = require("node:fs");
  const meta = {
    customBuild: "v" + process.env.VERSION + "-ci-stardust",
    communityVersion: process.env.VERSION,
    sourceCommit: process.argv[1],
    releaseChannel: "stable",
  };
  for (const f of ["stardust-build.json"]) {
    fs.writeFileSync(process.argv[2] + "/Contents/Resources/" + f, JSON.stringify(meta, null, 2) + "\n");
  }
' "$commit" "$staged"
codesign --force --deep --sign - "$staged"
codesign --verify --deep --strict "$staged"
for key in CFBundleIdentifier CFBundleName CFBundleExecutable; do
  [[ "$(/usr/libexec/PlistBuddy -c "Print :$key" "$staged/Contents/Info.plist")" == "$(cat "$out/$key.original")" ]]
done
zip_name="Stardust-v${VERSION}-macOS-arm64.zip"
ditto -c -k --sequesterRsrc --keepParent "$staged" "$out/$zip_name"
(cd "$out" && shasum -a 256 "$zip_name") | tee "$out/SHA256SUMS-macos-arm64.txt"
ls -lh "$out/$zip_name"
executable="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$staged/Contents/Info.plist")"
printf '%s/Contents/MacOS/%s\n' "$staged" "$executable" > "$out/executable.txt"
