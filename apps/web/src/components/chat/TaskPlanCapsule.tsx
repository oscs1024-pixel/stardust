import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { ChevronUpIcon } from "~/components/stardust-icons";

import { useUiText } from "~/i18n/useUiText";
import type { TaskProgressSnapshot } from "../../taskProgress";
import { TaskTitleTooltip } from "./TaskTitleTooltip";
import { TaskPlanStages } from "./TaskPlanStages";
import {
  capsuleMode,
  currentMilestoneIndex,
  deriveMilestones,
  type CapsuleMode,
  type Milestone,
} from "./taskMilestones";
import { endedTitle, isOver } from "./taskStateText";
import type { TrailDetails } from "./taskTrailModel";

/** How long a finished turn's capsule stays before it fades; hover, focus or an open panel hold it. */
const DONE_LINGER_MS = 5000;
const FADE_OUT_MS = 200;
const TITLE_SWAP_MS = 300;
/** Without a step list the line follows tool calls; it changes at most this often. */
const NOW_HOLD_MS = 1500;

export interface TaskPlanCapsuleProps {
  readonly progress: TaskProgressSnapshot;
  readonly details?: TrailDetails | undefined;
  readonly decision?: ReactNode;
  readonly approval?: { requestId: string; summary: string; card: ReactNode } | undefined;
  readonly approvalResults?: Readonly<Record<string, ReactNode>> | undefined;
  readonly onOpenFile?: ((path: string) => void) | undefined;
  /** Called once a finished capsule has faded, or at once when the turn was already over. */
  readonly onDismissed?: (() => void) | undefined;
}

/** The step the capsule's wait belongs to: the running one, else the next, else the last. */
export function waitingStepId(progress: TaskProgressSnapshot): string | undefined {
  return (
    progress.steps.find((step) => step.status === "running")?.id ??
    progress.steps.find((step) => step.status === "pending")?.id ??
    progress.steps.at(-1)?.id
  );
}

function Ring({ mode, percent }: { mode: CapsuleMode; percent: number }) {
  return (
    <svg
      className="plan-ring"
      viewBox="0 0 18 18"
      data-mode={mode}
      style={{ "--plan-percent": percent } as CSSProperties}
      aria-hidden
    >
      <circle className="plan-ring-fill" cx="9" cy="9" r="9" />
      <circle className="plan-ring-track" cx="9" cy="9" r="7.5" />
      <circle className="plan-ring-dash" cx="9" cy="9" r="7.5" />
      <circle className="plan-ring-arc" cx="9" cy="9" r="7.5" pathLength="100" />
      <path className="plan-ring-check" d="M5.4 9.3l2.5 2.5 4.7-5" />
      <path className="plan-ring-alert" d="M9 5.2v4.4M9 12.3v.1" />
    </svg>
  );
}

function useHeld(value: string, hold: boolean): string {
  const [shown, setShown] = useState(value);
  const changedAt = useRef(0);
  if (!hold && shown !== value) setShown(value);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- One timeout delays a line that would otherwise flicker between tool calls.
  useEffect(() => {
    if (!hold || shown === value) return;
    const timer = window.setTimeout(
      () => {
        changedAt.current = Date.now();
        setShown(value);
      },
      Math.max(0, changedAt.current + NOW_HOLD_MS - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [value, hold, shown]);
  return hold ? shown : value;
}

export function TaskPlanCapsule({
  progress,
  details,
  decision,
  approval,
  approvalResults,
  onOpenFile,
  onDismissed,
}: TaskPlanCapsuleProps) {
  const uiText = useUiText();
  const panelId = useId();
  const rootRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLButtonElement>(null);
  const titleRef = useRef<HTMLSpanElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [openStage, setOpenStage] = useState<string | null>(null);
  const [holding, setHolding] = useState(false);
  const [fading, setFading] = useState(false);
  const [hintKey, setHintKey] = useState(0);
  const { state } = progress;
  const approvalPending = approval !== undefined;
  const asking = approvalPending || decision !== undefined;
  const over = !asking && isOver(state) && progress.total > 0;
  const failed = !asking && state === "failed";
  // A lost connection only matters for a turn that was still going.
  const disconnected = progress.stale && !over && !failed;
  const complete = over && state === "complete" && progress.completed === progress.total;
  const waiting = asking || (!progress.stale && (state === "input" || state === "approval"));
  const live =
    asking ||
    (!disconnected &&
      (state === "running" || state === "waiting" || state === "approval" || state === "input"));
  const needStep = waiting ? waitingStepId(progress) : undefined;
  const source = {
    steps: progress.steps,
    activities: details?.activities ?? {},
    waitingStepId: needStep,
    failedStepId: failed ? waitingStepId(progress) : undefined,
    live,
  };
  // The bar draws at most six segments; the list names every step.
  const milestones = deriveMilestones(source);
  const rows = deriveMilestones({ ...source, perStep: true });
  const mode = capsuleMode({
    waiting,
    complete,
    failed: failed && !progress.stale,
    working: live && state !== "queued",
  });
  const liveFallback = progress.planId === undefined && !asking;
  const noPlan = progress.planId === undefined;
  const currentIndex = currentMilestoneIndex(rows);
  const current: Milestone | undefined = rows[currentIndex];
  const needLabel = !waiting
    ? undefined
    : approvalPending || state === "approval"
      ? uiText("Waiting for you to approve")
      : uiText("Waiting for your answer");

  // One sentence: what is going on, or how it ended.
  const sentence = over
    ? endedTitle(progress, details?.durationMs, uiText)
    : disconnected
      ? uiText("Connection lost, progress may be old")
      : !asking && state === "queued"
        ? uiText("Not started yet, getting ready")
        : !asking && state === "waiting"
          ? noPlan || current === undefined
            ? uiText("Waiting for a subtask")
            : uiText("Waiting for a subtask · {step}", { step: current.name })
          : noPlan
            ? failed
              ? uiText("Stopped by an error")
              : waiting
                ? approvalPending || state === "approval"
                  ? uiText("An action is ready to run")
                  : uiText("A question for you")
                : (rows.at(-1)?.name ?? uiText("Task steps"))
            : state === "running" && !asking && progress.completed === progress.total
              ? uiText("Every step is ticked, wrapping up")
              : (current?.name ?? uiText("Task steps"));
  const title = useHeld(sentence, noPlan && mode === "run");
  // A coloured pill only when it is the user's turn to look.
  const pill =
    mode === "need"
      ? (needLabel ?? null)
      : failed && !noPlan
        ? uiText("Stopped by an error")
        : null;
  const segments = noPlan ? [] : milestones;
  // The ended sentences already carry the number.
  const count = noPlan || over ? null : `${progress.completed}/${progress.total}`;

  // The old title slides out while the new one slides in; one timer clears the old one.
  const [shownTitle, setShownTitle] = useState(title);
  const [outgoing, setOutgoing] = useState<string | null>(null);
  if (shownTitle !== title) {
    setOutgoing(shownTitle);
    setShownTitle(title);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- One timeout removes the outgoing title after its exit animation.
  useEffect(() => {
    if (outgoing === null) return;
    const timer = window.setTimeout(() => setOutgoing(null), TITLE_SWAP_MS);
    return () => window.clearTimeout(timer);
  }, [outgoing]);

  // The pill only ever grows, so step names of different lengths do not make it breathe.
  const [barWidth, setBarWidth] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Measures the laid-out pill, only when its words change.
  useLayoutEffect(() => {
    const width = barRef.current?.offsetWidth ?? 0;
    // oxlint-disable-next-line react/set-state-in-effect -- The width is only known after layout.
    if (width > barWidth) setBarWidth(width);
  }, [title, pill, count, barWidth]);

  // A wait or a problem pulses once. A wait opens the panel unless the user is typing.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reads the focused element once when attention is first needed.
  useEffect(() => {
    if (mode !== "need" && mode !== "problem") return;
    // oxlint-disable-next-line react/set-state-in-effect -- Only the rising edge into a wait or problem pulses, and the focus check reads the document.
    setHintKey((key) => key + 1);
    if (mode !== "need" || !asking) return;
    const typing = document.activeElement?.closest("[data-chat-composer-form]") != null;
    if (typing) return;
    setOpen(true);
    const waitingRow = rows.find((row) => row.status === "need");
    if (waitingRow) setOpenStage(waitingRow.id);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Rows change on every progress tick; only a change of mode or inline card presence counts.
  }, [mode, approvalPending, decision !== undefined]);

  // Esc and a press outside both fold the panel; a pending approval keeps Esc for "deny".
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Document listeners exist only while the panel is open.
  useEffect(() => {
    if (!open) return;
    const root = rootRef.current;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || approvalPending) return;
      const inside = root?.contains(document.activeElement) ?? false;
      setOpen(false);
      if (inside) barRef.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && root && !root.contains(event.target)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open, approvalPending]);

  // Bring the stage that holds attention into view whenever the panel opens.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scrolls the panel's own list after it is laid out.
  useLayoutEffect(() => {
    const list = scrollRef.current;
    const row = list?.querySelector('[data-current="true"]');
    if (!open || !list || !row) return;
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTop += top - 8;
  }, [open]);

  // A finished turn lingers, then fades; one that was over before this view opened never floats.
  // A failure stays in front of the user until the next turn.
  const [startedOver] = useState(over || failed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- An already finished turn is dismissed before paint.
  useLayoutEffect(() => {
    if (startedOver) onDismissed?.();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Only the first render decides whether the turn was already over.
  }, []);
  if (!over && fading) setFading(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- One timeout starts the fade of a finished turn.
  useEffect(() => {
    if (!over || startedOver || holding || open) return;
    // Without a step list there is no ending to read.
    const timer = window.setTimeout(() => setFading(true), noPlan ? 0 : DONE_LINGER_MS);
    return () => window.clearTimeout(timer);
  }, [over, startedOver, holding, open, noPlan]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- One timeout hands over to the history summary once the fade ends.
  useEffect(() => {
    if (!fading) return;
    const timer = window.setTimeout(() => onDismissed?.(), FADE_OUT_MS);
    return () => window.clearTimeout(timer);
  }, [fading, onDismissed]);

  const extras = (row: Milestone): ReactNode => {
    const results = row.stepIds.flatMap((id) => {
      const result = approvalResults?.[id];
      return result ? [<Fragment key={id}>{result}</Fragment>] : [];
    });
    const card =
      needStep !== undefined && row.stepIds.includes(needStep)
        ? (approval?.card ?? decision ?? null)
        : null;
    return card === null && results.length === 0 ? null : (
      <>
        {card}
        {results}
      </>
    );
  };
  const barLabel = [title, pill, count].filter((part) => part !== null).join(" · ");
  // Said aloud only when it matters, never on every step.
  const announcement = pill ?? (over || failed || disconnected ? title : "");

  return (
    <section
      ref={rootRef}
      aria-label={uiText("Task progress")}
      className="plan-capsule"
      data-plan-capsule={mode}
      data-mode={mode}
      data-open={open}
      data-fallback={liveFallback || undefined}
      data-visible={!(fading && over)}
      inert={fading && over}
      onPointerEnter={() => setHolding(true)}
      onPointerLeave={() => setHolding(false)}
      onFocus={() => setHolding(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setHolding(false);
      }}
    >
      <span className="sr-only" role="status">
        {announcement}
      </span>
      <div className="plan-shadow" aria-hidden />
      <div className="plan-card">
        <span key={hintKey} className="plan-hint" data-hint={hintKey > 0} aria-hidden />
        <div className="plan-panel">
          <div className="plan-panel-clip">
            <div
              id={panelId}
              className="plan-panel-body"
              role="region"
              inert={!open}
              aria-label={noPlan ? uiText("Execution details") : uiText("Task steps")}
            >
              <div ref={scrollRef} className="plan-panel-scroll">
                <TaskPlanStages
                  rows={rows}
                  currentIndex={currentIndex}
                  openId={openStage}
                  onToggle={(id) => setOpenStage(openStage === id ? null : id)}
                  extras={extras}
                  onOpenFile={onOpenFile}
                  label={uiText("Reported task steps")}
                  ended={over}
                  summaries={!noPlan}
                  needLabel={needLabel}
                />
              </div>
            </div>
          </div>
        </div>
        <TaskTitleTooltip
          label={title}
          textRef={titleRef}
          trigger={
            <button
              ref={barRef}
              type="button"
              className="plan-bar"
              style={
                barWidth ? ({ "--plan-bar-min": `${barWidth}px` } as CSSProperties) : undefined
              }
              aria-expanded={open}
              aria-controls={panelId}
              aria-label={barLabel}
              onClick={() => {
                setOpen(!open);
                // Opening during a wait lands on the step that is waiting, not one click short of it.
                const waitingRow = open ? undefined : rows.find((row) => row.status === "need");
                if (waitingRow) setOpenStage(waitingRow.id);
              }}
            >
              <Ring
                mode={mode}
                percent={progress.total ? (progress.completed / progress.total) * 100 : 0}
              />
              <span className="plan-bar-ico" data-mode={mode} aria-hidden>
                {mode === "done" ? (
                  <svg viewBox="0 0 16 16">
                    <path d="M3.6 8.4l3 3 5.8-6.2" />
                  </svg>
                ) : null}
              </span>
              <span className="plan-title" data-swapping={outgoing !== null}>
                {outgoing === null ? null : (
                  <span key={outgoing} className="plan-title-out" aria-hidden>
                    {outgoing}
                  </span>
                )}
                <span ref={titleRef} key={title} className="plan-title-in">
                  {title}
                </span>
              </span>
              {pill === null ? null : (
                <span className="plan-pill" data-tone={mode}>
                  {pill}
                </span>
              )}
              {segments.length === 0 ? null : (
                <span className="plan-segments" aria-hidden>
                  {segments.map((milestone) => (
                    <i key={milestone.id} data-status={milestone.status} />
                  ))}
                </span>
              )}
              {count === null ? null : <span className="plan-count">{count}</span>}
              <ChevronUpIcon className="plan-chevron" aria-hidden />
            </button>
          }
        />
      </div>
    </section>
  );
}
