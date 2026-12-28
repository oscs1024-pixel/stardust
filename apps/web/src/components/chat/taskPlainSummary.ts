import { trailFailureKind } from "./taskTrailFailures";
import type { TrailActivity } from "./taskTrailModel";

/** The card says what happened in plain words; commands and file names are one click deeper. */
type Translate = (source: string, values?: Readonly<Record<string, unknown>>) => string;

export type WorkKind = "read" | "lookup" | "write" | "image" | "check" | "command" | "delegate";

const LOOKING =
  /^\s*(?:cd\s+\S+\s*&&\s*)?(?:rg|grep|git\s+grep|fd|find|ls|cat|head|tail|sed)(?=\s|$)/;
// A known checker, or a package or build tool asked to test, lint or build.
const CHECKING =
  /\b(?:vitest|jest|pytest|tsc|tsgo|oxlint|eslint|xcodebuild|clippy|typecheck)\b|\b(?:pnpm|npm|yarn|bun|vp|make|cargo|go|swift|gradle|mvn)\b[^|;&]*\b(?:test|lint|build|check)\b/;

export function workKind(activity: TrailActivity): WorkKind {
  if (activity.kind === "search") return "lookup";
  if (activity.kind !== "command") return activity.kind;
  const command = activity.command;
  if (!command) return "command";
  if (LOOKING.test(command)) return activity.path ? "read" : "lookup";
  return CHECKING.test(command) ? "check" : "command";
}

const distinct = (activities: readonly TrailActivity[]) =>
  new Set(activities.map((activity) => activity.path ?? activity.id)).size;

const counted = (count: number, one: string, many: string, text: Translate) =>
  text(count === 1 ? one : many, { count });

/** "Looked at 5 files · Changed 2 files · Ran 3 checks", or "" when there is nothing to tell. */
export function plainSummary(activities: readonly TrailActivity[], text: Translate): string {
  const of = (kind: WorkKind) => activities.filter((activity) => workKind(activity) === kind);
  const reads = distinct(of("read"));
  const lookups = of("lookup").length;
  const writes = distinct(of("write"));
  const images = distinct(of("image"));
  const checks = of("check");
  const delegates = of("delegate");
  const others = of("command").length;
  const parts: string[] = [];
  if (reads) parts.push(counted(reads, "Looked at {count} file", "Looked at {count} files", text));
  if (lookups)
    parts.push(counted(lookups, "Searched {count} time", "Searched {count} times", text));
  if (writes) parts.push(counted(writes, "Edited {count} file", "Edited {count} files", text));
  if (images) parts.push(counted(images, "Made {count} image", "Made {count} images", text));
  if (checks.length) {
    const ran = counted(checks.length, "Ran {count} check", "Ran {count} checks", text);
    // Only where things ended up matters: an earlier failure that a later check passed is noise.
    const last = checks.at(-1)!;
    parts.push(trailFailureKind(last) === "failed" ? `${ran}${text(" (last one failed)")}` : ran);
  }
  if (delegates.length) {
    const sent = counted(
      delegates.length,
      "Handed off {count} subtask",
      "Handed off {count} subtasks",
      text,
    );
    const lost = delegates.filter((activity) => activity.status === "failed").length;
    parts.push(lost ? `${sent}${text(" ({count} failed)", { count: lost })}` : sent);
  }
  if (others) parts.push(counted(others, "{count} other action", "{count} other actions", text));
  return parts.join(" · ");
}

/** What the model is doing right now, from the latest stretch of one kind of work. */
export function nowPhrase(activities: readonly TrailActivity[], text: Translate): string {
  const latest = activities.at(-1);
  if (!latest) return "";
  switch (workKind(latest)) {
    case "read":
    case "lookup":
      return text("Looking things up");
    case "write": {
      const files = distinct(activities.filter((activity) => workKind(activity) === "write"));
      return files > 1 ? text("Changing {count} files", { count: files }) : text("Changing a file");
    }
    case "image":
      return text("Making an image");
    case "check":
      return text("Running checks");
    case "delegate":
      return activities.some((entry) => entry.status === "running" || entry.status === "waiting")
        ? text("Handing off a subtask")
        : text("Thinking.");
    default:
      return text("Working on it");
  }
}
