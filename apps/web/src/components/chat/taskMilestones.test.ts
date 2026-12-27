import { expect, it } from "vite-plus/test";
import type { OrchestrationV2PlanStep } from "@t3tools/contracts";

import {
  capsuleMode,
  currentMilestoneIndex,
  deriveMilestones,
  milestoneGroupSizes,
} from "./taskMilestones";
import type { TrailActivity } from "./taskTrailModel";

const steps = (statuses: OrchestrationV2PlanStep["status"][]): OrchestrationV2PlanStep[] =>
  statuses.map((status, index) => ({ id: `s${index}`, text: `Step ${index + 1}`, status }));
const command = (
  id: string,
  line: string,
  status: NonNullable<TrailActivity["status"]>,
): TrailActivity => ({
  id,
  kind: "command",
  label: line,
  command: line,
  status,
});

it("shows at most six milestones and merges longer plans in order", () => {
  expect(milestoneGroupSizes(0)).toEqual([]);
  expect(milestoneGroupSizes(4)).toEqual([1, 1, 1, 1]);
  expect(milestoneGroupSizes(6)).toEqual([1, 1, 1, 1, 1, 1]);
  expect(milestoneGroupSizes(7)).toEqual([2, 2, 2, 1]);
  expect(milestoneGroupSizes(14)).toEqual([3, 3, 2, 2, 2, 2]);
  for (const total of [7, 9, 12, 13, 20, 41]) {
    const sizes = milestoneGroupSizes(total);
    expect(sizes.length).toBeGreaterThanOrEqual(3);
    expect(sizes.length).toBeLessThanOrEqual(6);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(total);
  }
});

it("names a merged milestone after its first unfinished step and derives its status", () => {
  const milestones = deriveMilestones({
    steps: steps([
      "completed",
      "completed",
      "completed",
      "running",
      "pending",
      "pending",
      "pending",
    ]),
    activities: {},
  });
  expect(milestones.map((m) => [m.name, m.status])).toEqual([
    ["Step 2", "done"],
    ["Step 4", "run"],
    ["Step 5", "todo"],
    ["Step 7", "todo"],
  ]);
  expect(deriveMilestones({ steps: steps(["completed", "completed"]), activities: {} })).toEqual([
    expect.objectContaining({ name: "Step 1", status: "done" }),
    expect.objectContaining({ name: "Step 2", status: "done" }),
  ]);
  const [first] = deriveMilestones({
    steps: steps([
      "completed",
      "completed",
      "completed",
      "completed",
      "completed",
      "completed",
      "completed",
    ]),
    activities: {},
  });
  expect(first).toMatchObject({ name: "Step 2", status: "done", completedSteps: 2 });
});

it("never turns a step red for a failed command, only for the step a failed run broke on", () => {
  const activities = { s0: [command("a", "pnpm test", "failed")] };
  const [running] = deriveMilestones({ steps: steps(["running", "pending"]), activities });
  expect(running!.status).toBe("run");
  const broken = deriveMilestones({
    steps: steps(["running", "pending"]),
    activities,
    failedStepId: "s0",
    live: false,
  });
  expect(broken.map((m) => m.status)).toEqual(["problem", "todo"]);
});

it("shows nothing in progress once the turn is over, however the steps were left", () => {
  const left = steps(["completed", "running", "pending"]);
  expect(
    deriveMilestones({ steps: left, activities: {}, live: false }).map((m) => m.status),
  ).toEqual(["done", "todo", "todo"]);
  // A merged segment that was half done is not in progress either.
  const merged = steps([
    "completed",
    "running",
    "pending",
    "pending",
    "pending",
    "pending",
    "pending",
  ]);
  expect(
    deriveMilestones({ steps: merged, activities: {}, live: false }).map((m) => m.status),
  ).toEqual(["todo", "todo", "todo", "todo"]);
});

it("lists every step by its own id when asked, so adding one moves no other row", () => {
  const many = steps(Array.from({ length: 14 }, () => "pending" as const));
  const rows = deriveMilestones({ steps: many, activities: {}, perStep: true });
  expect(rows.map((row) => row.id)).toEqual(many.map((step) => step.id));
  const grown = deriveMilestones({
    steps: [...many, { id: "new", text: "New", status: "pending" }],
    activities: {},
    perStep: true,
  });
  expect(grown.slice(0, 14).map((row) => [row.id, row.name])).toEqual(
    rows.map((row) => [row.id, row.name]),
  );
});

it("puts a wait before trouble before work in flight", () => {
  const milestones = deriveMilestones({
    steps: steps(["running", "pending", "pending"]),
    activities: {},
    failedStepId: "s0",
    waitingStepId: "s1",
  });
  expect(milestones.map((m) => m.status)).toEqual(["problem", "need", "todo"]);
  expect(currentMilestoneIndex(milestones)).toBe(1);
  const calm = { waiting: false, complete: false, failed: false, working: false };
  expect(capsuleMode({ ...calm, waiting: true, failed: true })).toBe("need");
  expect(capsuleMode({ ...calm, failed: true, working: true })).toBe("problem");
  expect(capsuleMode({ ...calm, working: true })).toBe("run");
  expect(capsuleMode({ ...calm, complete: true })).toBe("done");
  expect(capsuleMode(calm)).toBe("idle");
  expect(
    currentMilestoneIndex(deriveMilestones({ steps: steps(["completed"]), activities: {} })),
  ).toBe(-1);
});
