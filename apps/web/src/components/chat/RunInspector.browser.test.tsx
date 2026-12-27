import { expect, it } from "vite-plus/test";
import { render } from "../../../test/render";
import { RunQuota } from "./RunInspector";

it("shows unreadable quota without inventing 0 or available", async () => {
  await using screen = await render(<RunQuota limits={undefined} connected now={0} />);
  expect(screen.container.textContent).toContain("Temporarily unreadable");
  expect(screen.container.textContent).not.toContain("0%");
  expect(screen.container.textContent).not.toContain("available");
});
it("labels failed cached windows as last known", async () => {
  const limits = {
    checkedAt: "2026-10-26T00:00:00Z",
    unavailable: { reason: "probeFailed" as const },
    windows: [{ id: "weekly", label: "Weekly", kind: "weekly" as const, usedPercent: 60 }],
  };
  await using screen = await render(
    <RunQuota limits={limits} connected now={Date.parse(limits.checkedAt)} />,
  );
  expect(screen.container.textContent).toContain("Last known");
  expect(screen.container.textContent).toContain("40% remaining");
  expect(screen.container.textContent).toContain("Temporarily unreadable");
});

it("shows only child task rows and navigates into the child conversation", async () => {
  const { SubtaskList } = await import("./RunInspector");
  const { EnvironmentId, NodeId, ProviderDriverKind, ProviderInstanceId, ThreadId } =
    await import("@t3tools/contracts");
  const DateTime = await import("effect/DateTime");
  const env = EnvironmentId.make("c64-local");
  const task = {
    id: NodeId.make("child"),
    threadId: ThreadId.make("parent"),
    runId: null,
    parentNodeId: NodeId.make("parent"),
    origin: "app_owned" as const,
    createdBy: "agent" as const,
    driver: ProviderDriverKind.make("claudeAgent"),
    providerInstanceId: ProviderInstanceId.make("sample-sub-a"),
    providerThreadId: null,
    childThreadId: ThreadId.make("child-thread"),
    nativeTaskRef: null,
    prompt: "Review",
    title: "复核配色",
    model: "claude-sonnet-5-5",
    dispatchReason: { kind: "quota", window: "weekly", remainingPercent: 21 } as const,
    status: "waiting" as const,
    result: null,
    startedAt: null,
    completedAt: null,
    updatedAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
  };
  const parent = { environmentId: env, threadId: task.threadId };
  await using screen = await render(
    <SubtaskList tasks={[task]} environmentId={env} parent={parent} />,
  );
  expect(screen.container.querySelector(".plan-capsule")).toBeNull();
  expect(screen.container.querySelector("details")).toBeNull();
  expect(screen.container.textContent).toContain("Claude · claude-sonnet-5-5");
  expect(screen.container.querySelector("[data-subtask-attention]")).toBeNull();
  await screen.getByRole("button", { name: /复核配色/ }).click();
  expect(screen.router?.state.location.pathname).toBe("/c64-local/child-thread");
  expect(screen.router?.state.location.state.subtaskConversationParent).toEqual(parent);
  const child = { environmentId: env, threadId: task.childThreadId };
  const { RuntimeRequestId } = await import("@t3tools/contracts");
  const approval = {
    thread: child,
    title: task.title,
    approval: {
      requestId: RuntimeRequestId.make("approval"),
      requestKind: "command" as const,
      createdAt: "2026-01-01T00:00:00Z",
      detail: "Review the requested command",
      responseCapability: "live" as const,
    },
  };
  const state = (status: "failed" | "running" | "completed", title: string) => ({
    ...task,
    status,
    title,
    id: NodeId.make(status),
    childThreadId: ThreadId.make(status),
    result:
      status === "failed"
        ? "Files conflict ".repeat(32)
        : status === "completed"
          ? "Report ready"
          : null,
  });
  await screen.rerender(
    <SubtaskList
      environmentId={env}
      tasks={[
        task,
        state("failed", "Sync failed"),
        state("running", "Inspect logs"),
        state("completed", "Verify download"),
      ]}
      approvals={[approval]}
      selectedThread={child}
    />,
  );
  const panel = screen.container.querySelector("[data-subtask-panel]")!;
  expect(panel.querySelectorAll("[data-subtask-attention]")).toHaveLength(2);
  expect(panel.querySelector('[data-subtask-attention="approval"]')?.textContent).toContain(
    "Review the requested command",
  );
  expect(panel.querySelector('[data-subtask-attention="failed"]')?.textContent).toContain(
    "Files conflict",
  );
  expect([...panel.querySelectorAll("h3")].map((heading) => heading.textContent)).toEqual([
    "Your decision2",
    "Running",
    "Completed",
  ]);
  const failure = panel.querySelector<HTMLElement>('[data-subtask-attention="failed"]')!;
  const reason = failure.querySelector<HTMLElement>('[title^="Files conflict"]')!;
  const hint = failure.querySelector<HTMLElement>(":scope > span[aria-hidden]")!;
  for (const width of [240, 320, 480]) {
    failure.style.width = width + "px";
    const before = failure.getBoundingClientRect();
    failure.querySelector("button")!.focus();
    expect(reason.getBoundingClientRect().right).toBeLessThanOrEqual(
      hint.getBoundingClientRect().left,
    );
    expect(failure.getBoundingClientRect().height).toBe(before.height);
    expect(failure.scrollWidth).toBeLessThanOrEqual(failure.clientWidth);
  }
  const approvalRow = panel.querySelector('[data-subtask-attention="approval"]');
  expect(approvalRow?.querySelector('[aria-current="true"]')?.textContent).toBe("复核配色");
  expect(screen.getByRole("button", { name: "Approve", exact: true })).toBeDefined();
  expect(panel.textContent).not.toContain("View subtask conversation");
  const doneRow = panel.querySelector('[data-subtask-phase="done"]');
  expect(doneRow?.textContent).toContain("Verify download");
  expect(doneRow?.textContent).not.toContain("Report ready");
  expect(doneRow?.textContent).not.toContain("Claude");
  await screen.getByRole("button", { name: "Sync failed", exact: true }).click();
  expect(screen.router?.state.location.pathname).toBe("/c64-local/failed");
  // One child that ran twice owns two rows. Only the newest reads as current.
  await screen.rerender(
    <SubtaskList
      environmentId={env}
      tasks={[
        { ...task, id: NodeId.make("first-run"), status: "completed", title: "First run" },
        { ...task, id: NodeId.make("second-run"), status: "running", title: "Second run" },
      ]}
      selectedThread={child}
    />,
  );
  const current = [...screen.container.querySelectorAll("[data-subtask-selected]")];
  expect(current).toHaveLength(1);
  expect(current[0]!.textContent).toContain("Second run");
  expect(screen.container.querySelectorAll('[aria-current="true"]')).toHaveLength(1);
  expect(getComputedStyle(current[0]!, "::after").content).toBe("none");
  await screen.rerender(<SubtaskList tasks={[]} environmentId={env} />);
  expect(screen.container.querySelector("section")).toBeNull();
});
