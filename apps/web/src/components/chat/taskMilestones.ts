import type { OrchestrationV2PlanStep } from "@t3tools/contracts";
import type { TrailActivity } from "./taskTrailModel";

export const MAX_MILESTONES = 6;

export type MilestoneStatus = "todo" | "run" | "need" | "problem" | "done";

export interface Milestone {
  readonly id: string;
  readonly name: string;
  readonly status: MilestoneStatus;
  readonly stepIds: readonly string[];
  readonly completedSteps: number;
  readonly operations: readonly TrailActivity[];
}

/**
 * Sizes of consecutive groups for `total` plan items: one each up to six, then
 * k = min(6, ceil(n / 2)) groups with the remainder given to the earliest groups.
 */
export function milestoneGroupSizes(total: number): number[] {
  if (total <= 0) return [];
  if (total <= MAX_MILESTONES) return Array.from({ length: total }, () => 1);
  const groups = Math.min(MAX_MILESTONES, Math.ceil(total / 2));
  const base = Math.floor(total / groups);
  const extra = total % groups;
  return Array.from({ length: groups }, (_, index) => base + (index < extra ? 1 : 0));
}

export interface MilestoneInput {
  readonly steps: readonly OrchestrationV2PlanStep[];
  readonly activities: Readonly<Record<string, readonly TrailActivity[]>>;
  /** The step that is waiting on the user, when there is one. */
  readonly waitingStepId?: string | undefined;
  /** The step the run broke on, when it failed. A single failed command is not that. */
  readonly failedStepId?: string | undefined;
  /** False once the turn is over (or unreachable): nothing is in progress any more. */
  readonly live?: boolean;
  /** One entry per step for the list; otherwise at most six, for the bar's segments. */
  readonly perStep?: boolean;
}

export function deriveMilestones({
  steps,
  activities,
  waitingStepId,
  failedStepId,
  live = true,
  perStep = false,
}: MilestoneInput): Milestone[] {
  let offset = 0;
  const sizes = perStep ? steps.map(() => 1) : milestoneGroupSizes(steps.length);
  return sizes.map((size, index) => {
    const group = steps.slice(offset, offset + size);
    offset += size;
    const completedSteps = group.filter((step) => step.status === "completed").length;
    const operations = group.flatMap((step) => activities[step.id] ?? []);
    const status: MilestoneStatus =
      completedSteps === group.length
        ? "done"
        : group.some((step) => step.id === waitingStepId)
          ? "need"
          : group.some((step) => step.id === failedStepId)
            ? "problem"
            : live && (group.some((step) => step.status === "running") || completedSteps > 0)
              ? "run"
              : "todo";
    const lead = group.find((step) => step.status !== "completed") ?? group.at(-1)!;
    return {
      // Rows follow their step, so adding or merging steps moves nothing else.
      id: perStep ? lead.id : `milestone-${index}`,
      name: lead.text,
      status,
      stepIds: group.map((step) => step.id),
      completedSteps,
      operations,
    };
  });
}

/** The milestone that holds attention: a wait first, then trouble, then the one running. */
export function currentMilestoneIndex(milestones: readonly Milestone[]): number {
  const rank = (status: MilestoneStatus) =>
    status === "need"
      ? 0
      : status === "problem"
        ? 1
        : status === "run"
          ? 2
          : status === "todo"
            ? 3
            : 4;
  let best = -1;
  milestones.forEach((milestone, index) => {
    if (milestone.status === "done") return;
    if (best < 0 || rank(milestone.status) < rank(milestones[best]!.status)) best = index;
  });
  return best;
}

export type CapsuleMode = "idle" | "run" | "need" | "problem" | "done";

/** Only two things take a loud colour: waiting on you, and a turn that really failed. */
export function capsuleMode(options: {
  readonly waiting: boolean;
  readonly complete: boolean;
  readonly failed: boolean;
  readonly working: boolean;
}): CapsuleMode {
  if (options.waiting) return "need";
  if (options.failed) return "problem";
  if (options.complete) return "done";
  return options.working ? "run" : "idle";
}
