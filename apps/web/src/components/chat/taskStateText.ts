import type { TaskProgressSnapshot } from "../../taskProgress";
import { formatStepDuration } from "./TaskProgressSteps";

type Translate = (source: string, values?: Readonly<Record<string, unknown>>) => string;

/** A turn that is over. Its card says so, then folds into one row of the conversation. */
export function isOver(state: TaskProgressSnapshot["state"]): boolean {
  return state === "complete" || state === "incomplete" || state === "stopped";
}

/**
 * What a finished turn left behind. Ticks are the model's own report, so this never says the
 * work was checked, and unticked steps are said as they are rather than called a failure.
 */
export function endedTitle(
  progress: TaskProgressSnapshot,
  durationMs: number | undefined,
  text: Translate,
): string {
  const open = progress.total - progress.completed;
  const counted = (one: string, many: string, count: number) =>
    text(count === 1 ? one : many, { count });
  if (progress.state === "failed") {
    return open === 0
      ? text("Stopped by an error")
      : counted(
          "Stopped by an error, {count} step not ticked",
          "Stopped by an error, {count} steps not ticked",
          open,
        );
  }
  if (progress.state === "stopped") {
    return open === 0
      ? text("Stopped")
      : counted("Stopped, {count} step not ticked", "Stopped, {count} steps not ticked", open);
  }
  if (open > 0) {
    return counted("Ended, {count} step not ticked", "Ended, {count} steps not ticked", open);
  }
  return [
    counted("{count} step ticked off", "All {count} steps ticked off", progress.total),
    ...(durationMs === undefined
      ? []
      : [text("Took {duration}", { duration: formatStepDuration(durationMs) })]),
  ].join(" · ");
}
