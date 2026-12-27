import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { act, fakeTimers, render } from "../../../test/render";
import type { TaskProgressSnapshot } from "../../taskProgress";
import { ComposerFloatAnchor } from "./ComposerBannerStack";
import { TaskPlanCapsule } from "./TaskPlanCapsule";
import { TaskPlanSummary } from "./TaskPlanSummary";
import type { TrailActivity, TrailDetails } from "./taskTrailModel";

function plan(
  total: number,
  completed: number,
  state: TaskProgressSnapshot["state"] = "running",
): TaskProgressSnapshot {
  return {
    planId: "plan",
    steps: Array.from({ length: total }, (_, index) => ({
      id: `s${index}`,
      text: `Step ${index + 1}`,
      status: index < completed ? "completed" : index === completed ? "running" : "pending",
      ...(index < completed ? { durationMs: 60_000 } : {}),
    })),
    completed,
    total,
    remaining: total - completed,
    state,
    stale: false,
  };
}
const command = (id: string, line: string, status: TrailActivity["status"]): TrailActivity => ({
  id,
  kind: "command",
  label: line,
  command: line,
  status: status ?? "completed",
});
const details = (activities: TrailDetails["activities"], durationMs?: number): TrailDetails => ({
  activities,
  choices: [],
  ...(durationMs === undefined ? {} : { durationMs }),
});
const bar = (container: HTMLElement) => container.querySelector<HTMLButtonElement>(".plan-bar")!;

it("collapses a long plan to one row and at most six stages, with operations out of sight", async () => {
  await using screen = await render(
    <TaskPlanCapsule
      progress={plan(14, 4)}
      details={details({
        s4: [command("a", "pnpm test", "failed"), command("b", "pnpm test", "completed")],
      })}
    />,
  );
  expect(bar(screen.container).getBoundingClientRect().height).toBe(40);
  expect(screen.container.querySelector(".plan-card")!.getBoundingClientRect().height).toBe(40);
  // The bar draws at most six segments; the list behind it names all fourteen steps.
  expect(screen.container.querySelectorAll(".plan-segments > i")).toHaveLength(6);
  expect(screen.container.querySelectorAll(".plan-stage")).toHaveLength(14);
  expect(screen.container.querySelectorAll(".task-command-row")).toHaveLength(0);
  expect(screen.container.querySelector(".plan-pill")).toBeNull();
  expect(screen.container.querySelector(".plan-count")?.textContent).toBe("4/14");
  expect(screen.container.querySelector(".plan-panel-body")?.hasAttribute("inert")).toBe(true);
});

it("opens a bounded panel that tells each step in plain words and keeps commands a click away", async () => {
  const open = vi.fn();
  await using screen = await render(
    <TaskPlanCapsule
      progress={plan(4, 1)}
      onOpenFile={open}
      details={details({
        s1: [
          { id: "r", kind: "read", label: "Read", path: "notes.md", status: "failed" },
          command("a", "pnpm build", "failed"),
          command("b", "pnpm build", "completed"),
          { id: "w", kind: "write", label: "Write", path: "out.md", status: "completed" },
        ],
      })}
    />,
  );
  await act(() => bar(screen.container).click());
  expect(bar(screen.container).getAttribute("aria-expanded")).toBe("true");
  // No title bar: the pill is the one way in and out.
  expect(screen.container.querySelector(".plan-panel-body button:not(.plan-stage-row)")).toBeNull();
  const body = screen.container.querySelector<HTMLElement>(".plan-panel-body")!;
  await expect.poll(() => body.getBoundingClientRect().height).toBeGreaterThan(100);
  expect(body.getBoundingClientRect().height).toBeLessThanOrEqual(480);
  const row = screen.container.querySelector('[data-stage-id="s1"] .plan-stage-row')!;
  expect(row.querySelector(".plan-stage-did")?.textContent).toBe(
    "Looked at 1 file · Edited 1 file · Ran 2 checks",
  );
  // The mark says it is running; no word on the row repeats it.
  expect(row.querySelector(".plan-stage-note")).toBeNull();
  expect(row.querySelectorAll("svg.plan-stage-chevron")).toHaveLength(1);
  expect(screen.container.querySelectorAll(".task-command-row")).toHaveLength(0);
  await act(() =>
    screen.container.querySelector<HTMLButtonElement>('[data-stage-id="s1"] button')!.click(),
  );
  await expect.poll(() => screen.container.querySelectorAll(".task-command-row").length).toBe(4);
  await expect.element(screen.getByText("Technical detail")).toBeVisible();
  await screen.getByRole("button", { name: "out.md" }).click();
  expect(open).toHaveBeenCalledWith("out.md");
  expect(
    screen.container.querySelector('[data-activity-id="r"]')?.getAttribute("data-failure"),
  ).toBe("no-result");
  expect(screen.container.querySelector(".plan-pill")).toBeNull();
});

it("folds on Esc keeping focus, folds on a press outside, and never loops an animation", async () => {
  await using screen = await render(<TaskPlanCapsule progress={plan(4, 1)} />);
  await userEvent.tab();
  expect(document.activeElement).toBe(bar(screen.container));
  const ring = getComputedStyle(bar(screen.container));
  expect([ring.outlineStyle, ring.outlineWidth]).toEqual(["solid", "2px"]);
  await userEvent.keyboard("{Enter}");
  expect(bar(screen.container).getAttribute("aria-expanded")).toBe("true");
  const looping = document
    .getAnimations()
    .filter(
      (animation) => animation.effect?.getComputedTiming().iterations === Number.POSITIVE_INFINITY,
    );
  expect(looping).toHaveLength(0);
  await userEvent.keyboard("{Escape}");
  expect(bar(screen.container).getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(bar(screen.container));
  await act(() => bar(screen.container).click());
  expect(bar(screen.container).getAttribute("aria-expanded")).toBe("true");
  await act(() => {
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  });
  expect(bar(screen.container).getAttribute("aria-expanded")).toBe("false");
});

it("keeps failed commands calm and turns loud only for a failed turn or a wait", async () => {
  const failing = details({ s1: [command("x", "pnpm build", "failed")] });
  await using screen = await render(<TaskPlanCapsule progress={plan(4, 1)} details={failing} />);
  const capsule = () => screen.container.querySelector(".plan-capsule")!;
  const pill = () => screen.container.querySelector(".plan-pill")?.textContent;
  expect(pill()).toBeUndefined();
  expect(capsule().getAttribute("data-mode")).toBe("run");
  await screen.rerender(<TaskPlanCapsule progress={plan(4, 1, "failed")} details={failing} />);
  expect(pill()).toBe("Stopped by an error");
  expect(capsule().getAttribute("data-mode")).toBe("problem");
  expect(screen.container.querySelector('[data-stage-id="s1"] .plan-stage-note')?.textContent).toBe(
    "Stopped here",
  );
  await screen.rerender(
    <TaskPlanCapsule
      progress={plan(4, 1, "input")}
      details={failing}
      decision={<div className="combo-decision">pick one</div>}
    />,
  );
  expect(pill()).toBe("Waiting for your answer");
  expect(capsule().getAttribute("data-mode")).toBe("need");
  expect(bar(screen.container).getAttribute("aria-expanded")).toBe("true");
  await expect.element(screen.getByText("pick one")).toBeVisible();
  // Folded and opened again, the card to answer is still right there.
  const row = () => screen.container.querySelector('[data-stage-id="s1"] .plan-stage-row')!;
  await act(() => (row() as HTMLButtonElement).click());
  await act(() => bar(screen.container).click());
  await act(() => bar(screen.container).click());
  expect(row().getAttribute("aria-expanded")).toBe("true");
});

it.each([
  ["incomplete", "Ended, 3 steps not ticked"],
  ["stopped", "Stopped, 3 steps not ticked"],
] as const)(
  "says a %s turn is over, shows nothing in progress, then folds away",
  async (state, sentence) => {
    const dismissed = vi.fn();
    await using screen = await render(
      <TaskPlanCapsule progress={plan(4, 1)} onDismissed={dismissed} />,
    );
    using _timers = fakeTimers();
    await screen.rerender(<TaskPlanCapsule progress={plan(4, 1, state)} onDismissed={dismissed} />);
    expect(screen.container.querySelector(".plan-title-in")?.textContent).toBe(sentence);
    expect(screen.container.querySelector(".plan-capsule")?.getAttribute("data-mode")).toBe("idle");
    expect(screen.container.querySelector('[data-status="run"]')).toBeNull();
    expect(screen.container.querySelector(".plan-count")).toBeNull();
    expect(screen.container.querySelector(".plan-pill")).toBeNull();
    expect(screen.container.querySelector('[role="status"]')?.textContent).toBe(sentence);
    expect(
      [...screen.container.querySelectorAll(".plan-stage-note")].map((note) => note.textContent),
    ).toEqual(["Not ticked", "Not ticked", "Not ticked"]);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(dismissed).toHaveBeenCalledTimes(1);
  },
);

it("keeps a failure that happened in view, but does not bring an old one back", async () => {
  const dismissed = vi.fn();
  await using live = await render(
    <TaskPlanCapsule progress={plan(4, 1)} onDismissed={dismissed} />,
  );
  using _timers = fakeTimers();
  await live.rerender(<TaskPlanCapsule progress={plan(4, 1, "failed")} onDismissed={dismissed} />);
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(dismissed).not.toHaveBeenCalled();
  expect(live.container.querySelector(".plan-capsule")?.getAttribute("data-visible")).toBe("true");
  for (const state of ["failed", "incomplete", "stopped"] as const) {
    const early = vi.fn();
    await using _reopened = await render(
      <TaskPlanCapsule progress={plan(4, 1, state)} onDismissed={early} />,
    );
    expect(early).toHaveBeenCalledTimes(1);
  }
});

it.each([
  ["queued", "Not started yet, getting ready", "idle"],
  ["waiting", "Waiting for a subtask · Step 2", "run"],
  ["running", "Step 2", "run"],
] as const)("says what a %s turn is doing", async (state, sentence, mode) => {
  await using screen = await render(<TaskPlanCapsule progress={plan(4, 1, state)} />);
  expect(screen.container.querySelector(".plan-title-in")?.textContent).toBe(sentence);
  expect(screen.container.querySelector(".plan-capsule")?.getAttribute("data-mode")).toBe(mode);
  expect(screen.container.querySelector(".plan-pill")).toBeNull();
  expect(screen.container.querySelector(".plan-count")?.textContent).toBe("1/4");
});

it("does not claim progress over a lost connection, or an ending while still writing", async () => {
  await using screen = await render(<TaskPlanCapsule progress={{ ...plan(4, 1), stale: true }} />);
  const title = () => screen.container.querySelector(".plan-title-in")?.textContent;
  expect(title()).toBe("Connection lost, progress may be old");
  expect(screen.container.querySelector('[data-status="run"]')).toBeNull();
  const dismissed = vi.fn();
  await screen.rerender(
    <TaskPlanCapsule progress={plan(4, 4, "running")} onDismissed={dismissed} />,
  );
  expect(title()).toBe("Every step is ticked, wrapping up");
  expect(dismissed).not.toHaveBeenCalled();
});

it("holds still through sixty live updates that tick, add, rename and drop steps", async () => {
  let names = ["Read the brief", "Lay out the page", "Run the checks", "Write it up"];
  const snapshot = (index: number): TaskProgressSnapshot => {
    if (index === 15) names = [...names, "Make a poster"];
    if (index === 30) names = names.map((name, at) => (at === 2 ? "Check and screenshot" : name));
    if (index === 45) names = names.slice(0, -1);
    const done = Math.min(names.length - 1, Math.floor(index / 15));
    return {
      planId: "plan",
      steps: names.map((text, at) => ({
        id: `s${at}`,
        text: at === done && index % 2 === 1 ? `${text} (update ${index})` : text,
        status: at < done ? "completed" : at === done ? "running" : "pending",
      })),
      completed: done,
      total: names.length,
      remaining: names.length - done,
      state: "running",
      stale: false,
    };
  };
  await using screen = await render(
    <div style={{ display: "flex", flexDirection: "column", justifyContent: "end", height: 640 }}>
      <TaskPlanCapsule progress={snapshot(0)} />
    </div>,
  );
  await act(() => bar(screen.container).click());
  const firstRow = screen.container.querySelector('[data-stage-id="s0"]');
  // Measure once the entrance slide has landed.
  await Promise.all(document.getAnimations().map((animation) => animation.finished));
  const bottom = bar(screen.container).getBoundingClientRect().bottom;
  let width = bar(screen.container).getBoundingClientRect().width;
  for (let index = 1; index <= 60; index++) {
    await screen.rerender(
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "end", height: 640 }}>
        <TaskPlanCapsule progress={snapshot(index)} />
      </div>,
    );
    const box = bar(screen.container).getBoundingClientRect();
    expect(box.height).toBe(40);
    expect(box.bottom).toBe(bottom);
    expect(box.width).toBeGreaterThanOrEqual(width);
    width = box.width;
    expect(bar(screen.container).getAttribute("aria-expanded")).toBe("true");
    expect(screen.container.querySelector('[data-stage-id="s0"]')).toBe(firstRow);
  }
});

it("without a step list, says one plain line and leaves at once when the turn ends", async () => {
  const fallback = (state: TaskProgressSnapshot["state"]): TaskProgressSnapshot => ({
    steps: [{ id: "live-0", text: "Looking things up", status: "running" }],
    completed: 0,
    total: 1,
    remaining: 1,
    state,
    stale: false,
  });
  const dismissed = vi.fn();
  await using screen = await render(
    <TaskPlanCapsule progress={fallback("running")} onDismissed={dismissed} />,
  );
  expect(bar(screen.container).textContent).toBe("Looking things up");
  using _timers = fakeTimers();
  await screen.rerender(
    <TaskPlanCapsule progress={fallback("incomplete")} onDismissed={dismissed} />,
  );
  await act(() => vi.advanceTimersByTimeAsync(0));
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(dismissed).toHaveBeenCalledTimes(1);
});

it("shows the finished plan, holds while open, then fades once and hands over to the history row", async () => {
  const dismissed = vi.fn();
  await using screen = await render(
    <TaskPlanCapsule progress={plan(4, 2)} onDismissed={dismissed} />,
  );
  using _timers = fakeTimers();
  await screen.rerender(
    <TaskPlanCapsule
      progress={plan(4, 4, "complete")}
      details={details({}, 240_000)}
      onDismissed={dismissed}
    />,
  );
  expect(screen.container.querySelector(".plan-title-in")?.textContent).toBe(
    "All 4 steps ticked off · Took 4m 00s",
  );
  expect(screen.container.querySelector(".plan-count")).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(4999));
  expect(dismissed).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(screen.container.querySelector(".plan-capsule")?.getAttribute("data-visible")).toBe(
    "false",
  );
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(dismissed).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(20_000));
  expect(dismissed).toHaveBeenCalledTimes(1);
});

it("does not fade a finished plan the user is looking at, and skips one that was already finished", async () => {
  const dismissed = vi.fn();
  await using held = await render(
    <TaskPlanCapsule progress={plan(4, 3)} onDismissed={dismissed} />,
  );
  using _timers = fakeTimers();
  await held.rerender(
    <TaskPlanCapsule progress={plan(4, 4, "complete")} onDismissed={dismissed} />,
  );
  await act(() => bar(held.container).click());
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(dismissed).not.toHaveBeenCalled();
  const early = vi.fn();
  await using already = await render(
    <TaskPlanCapsule progress={plan(4, 4, "complete")} onDismissed={early} />,
  );
  expect(early).toHaveBeenCalledTimes(1);
  expect(already.container.querySelector(".plan-capsule")).not.toBeNull();
});

it("leaves a history row that reopens the stages", async () => {
  await using screen = await render(
    <TaskPlanSummary progress={plan(4, 4, "complete")} details={details({}, 240_000)} />,
  );
  const row = screen.container.querySelector<HTMLButtonElement>(".plan-summary-bar")!;
  expect(row.textContent).toBe("All 4 steps ticked off · Took 4m 00s");
  expect(row.getBoundingClientRect().height).toBe(40);
  await act(() => row.click());
  await expect.poll(() => screen.container.querySelectorAll(".plan-stage").length).toBe(4);
  await expect.element(screen.getByText("Step 1", { exact: true })).toBeVisible();
});

it("hangs above the composer: still while the chat scrolls, lifted by a taller composer, never covering it", async () => {
  await using screen = await render(
    <div style={{ display: "flex", flexDirection: "column", height: 640, width: 760 }}>
      <div data-testid="chat" style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
        <div style={{ height: 3000 }}>conversation</div>
      </div>
      <ComposerFloatAnchor>
        <TaskPlanCapsule progress={plan(4, 1)} />
      </ComposerFloatAnchor>
      <form data-testid="composer" data-chat-composer-form="true">
        <textarea data-testid="editor" style={{ display: "block", width: "100%", height: 80 }} />
      </form>
    </div>,
  );
  const chat = screen.getByTestId("chat").element() as HTMLElement;
  const form = screen.getByTestId("composer").element() as HTMLElement;
  const editor = screen.getByTestId("editor").element() as HTMLElement;
  const card = () => screen.container.querySelector(".plan-card")!.getBoundingClientRect();
  const gap = () => form.getBoundingClientRect().top - card().bottom;
  await expect.poll(gap).toBe(8);
  const before = card().top;
  chat.scrollTop = 1200;
  await expect.poll(() => chat.scrollTop).toBe(1200);
  expect(card().top).toBe(before);
  editor.style.height = "200px";
  expect(gap()).toBe(8);
  expect(card().bottom).toBeLessThanOrEqual(editor.getBoundingClientRect().top);
  await act(() => bar(screen.container).click());
  await expect
    .poll(
      () =>
        screen.container.querySelector<HTMLElement>(".plan-panel-body")!.getBoundingClientRect()
          .height,
    )
    .toBeGreaterThan(100);
  expect(gap()).toBe(8);
  expect(card().top).toBeGreaterThanOrEqual(chat.getBoundingClientRect().top);
});

it("merges same-kind technical details with ×N chips and draws no segments without a plan", async () => {
  await using screen = await render(
    <TaskPlanCapsule
      progress={plan(2, 1)}
      details={details({
        s0: [
          { id: "sr1", kind: "search", label: "rg QuotaTopbar", status: "completed" },
          { id: "sr2", kind: "search", label: "apple.css", status: "completed" },
          { id: "rd1", kind: "read", label: "Read", path: "popover.tsx", status: "completed" },
          { id: "rd2", kind: "read", label: "Read", path: "apple.css", status: "completed" },
          { id: "rd3", kind: "read", label: "Read", path: "input.tsx", status: "completed" },
        ],
      })}
    />,
  );
  await act(() => bar(screen.container).click());
  await act(() =>
    screen.container.querySelector<HTMLButtonElement>('[data-stage-id="s0"] button')!.click(),
  );
  const tags = [...screen.container.querySelectorAll(".plan-tool-tag")].map((el) => el.textContent);
  expect(tags).toEqual(["Search ×2", "Read ×3"]);

  const fallback: TaskProgressSnapshot = {
    steps: [
      { id: "live-0", text: "Inspect workspace", status: "completed" },
      { id: "live-1", text: "Generating UI", status: "running" },
    ],
    completed: 1,
    total: 2,
    remaining: 1,
    state: "running",
    stale: false,
  };
  await screen.rerender(
    <TaskPlanCapsule
      key="fallback"
      progress={fallback}
      details={details({
        "live-0": [
          { id: "f1", kind: "search", label: "rg a", status: "completed" },
          { id: "f2", kind: "search", label: "rg b", status: "completed" },
        ],
      })}
    />,
  );
  expect(screen.container.querySelector(".plan-capsule")?.hasAttribute("data-fallback")).toBe(true);
  expect(screen.container.querySelector(".plan-segments")).toBeNull();
  expect(screen.container.querySelector(".plan-count")).toBeNull();
  expect(bar(screen.container).textContent).toBe("Generating UI");
});

it("floats its list over the conversation in the Stardust theme, except while it needs you", async () => {
  document.documentElement.dataset.themeId = "stardust";
  using _theme = { [Symbol.dispose]: () => delete document.documentElement.dataset.themeId };
  await using screen = await render(<TaskPlanCapsule progress={plan(6, 1)} />);
  const height = () =>
    screen.container.querySelector(".plan-capsule")!.getBoundingClientRect().height;
  const panel = () => screen.container.querySelector<HTMLElement>(".plan-panel")!;
  const closed = height();
  await act(() => bar(screen.container).click());
  await expect.poll(() => panel().getBoundingClientRect().height).toBeGreaterThan(100);
  // Nothing around it moves: the card takes the same room open or closed.
  expect(height()).toBe(closed);
  expect(panel().getBoundingClientRect().bottom).toBeCloseTo(
    bar(screen.container).getBoundingClientRect().top,
    1,
  );
  await screen.rerender(
    <TaskPlanCapsule
      progress={plan(6, 1, "input")}
      decision={<div className="combo-decision">pick one</div>}
    />,
  );
  await expect.poll(height).toBeGreaterThan(closed + 100);
});
