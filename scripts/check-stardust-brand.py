"""Audit shipped copy and tracked image names. Run from the repository root with Python 3."""
from collections import Counter
from pathlib import Path
import re
import subprocess
import sys

# Old names in these specific contexts are inputs, not names for new UI.
exceptions = {
    "third-party dependency credits": r"T3 Screens fork",
    "generated native symbols and existing camera directory": r"T3\$\{name\}Stream|DIRECTORY_PICTURES\}/T3 Code",
    "internal MCP instructions": r"T3 MCP tools are deferred",
    "legacy installers and saved profiles": r"T3[- ]Stardust|Xiaoxin-T3-Code|T3 Code \((Alpha|Dev)\)|T3 星尘版",
    "recognition of old labels": r"stardustNames|\^T3 Code|T3 could not confirm Claude|T3 Code · |Orca.*T3|T3\|功能|\(\?:T3\|",
    "internal markup and command shims": r"T3-INSIGHT|Written by T3 Code|T3\.Env|Namespace T3|T3-Mode-Limit|T3-Head-Moved|T3: workflowApi",
    "external client identity and Git attribution": r"CODEX_CLIENT_NAME|agent_name_hint|GIT_(AUTHOR|COMMITTER)_NAME",
    "agent history and translation context": r"\$context:|approved memories|previous T3 Code orchestrator",
    "Linux AppImage release lookup": r"T3-Code-(Nightly-)?\$\{arch\}",
    "emulator and Android drawable resources": r"Pixel_Tablet_T3|t3_widget_hatch_tile\.png",
    "archive metadata and historical paths": r"T3\.(metadata|sha256)|T3 Code \(Alpha\)|startswith\('T3 Code'|T3-(archives|restored)|T3-['\"]",
}
roots = ("apps/web/", "apps/desktop/", "apps/mobile/", "apps/server/src/",
         "apps/marketing/", "docs/user/", ".agents/skills/", "assets/")
extra = {"AGENTS.md", "CLAUDE.md", "SECURITY.md", ".github/SECURITY.md", "docs/README.md",
         "scripts/build-desktop-artifact.ts", "packages/client-runtime/src/work-log/t3ToolSentences.ts"}
copy = re.compile(r"(?<![A-Za-z0-9_])T3(?![A-Za-z0-9_])|security@t3\.codes")
images = {".svg", ".png", ".ico", ".icns", ".webp", ".jpg", ".gif"}
counts = Counter()
errors = 0
files = subprocess.check_output(["git", "ls-files", "-z"]).decode().split("\0")
for name in files:
    p = Path(name)
    if not p.is_file():
        continue
    if p.suffix.lower() in images:
        if not re.search(r"(?i)(?:^|[-_])t3(?:mark|[-_.])", p.name):
            continue
        lines = [p.name]
    else:
        if not (name.startswith(roots) or name in extra or name.startswith("README")):
            continue
        if p.suffix not in {".ts", ".tsx", ".js", ".mjs", ".cjs", ".json", ".astro", ".html",
                            ".md", ".yaml", ".webmanifest", ".kt", ".swift", ".xml", ".mts"}:
            continue
        if re.search(r"\.test\.|\.fixture\.|/fixtures/|/testkit/|/tests/|/migrations/|UPSTREAM|LICENSE|NOTICE", name):
            continue
        lines = p.read_text().splitlines()
    for n, line in enumerate(lines, 1):
        if line.lstrip().startswith(("//", "/*", "*", "{/*", "-- ")):
            continue
        for hit in copy.finditer(line) if p.suffix not in images else [None]:
            text = line if hit is None else line[max(0, hit.start()-55):hit.end()+50]
            reason = next((k for k, pattern in exceptions.items() if re.search(pattern, text)), None)
            if reason:
                counts[reason] += 1
                if "--verbose" in sys.argv:
                    print(f"{name}:{n} [{reason}]")
            else:
                errors += 1
                print(f"{name}:{n} review")
for reason, total in sorted(counts.items()):
    print(f"{reason}: {total}")
print(f"Unclassified: {errors}")
sys.exit(int(errors > 0))
