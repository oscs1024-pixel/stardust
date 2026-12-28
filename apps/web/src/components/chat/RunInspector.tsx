import { approvalCopy } from "../../i18n/approval";
import { StarActivity } from "../StarActivity";
import { FLIGHT_PATH } from "../starShape";
import { threadNeedsUser } from "../workdesk/assistantMascotState";
import { useUiText } from "~/i18n/useUiText";
import { useEffect, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import {
  CheckIcon,
  ChevronRightIcon,
  FileTextIcon,
  ImageIcon,
  RotateCcwIcon,
} from "~/components/stardust-icons";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { useThreadError, useThreadProjection } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { childThreadApprovalsAtom, threadEnvironment } from "../../state/threads";
import { useEnvironmentScope } from "../../state/session";
import { workspacePreparationRetryRunIds } from "@t3tools/client-runtime/state/turn-item-presentation";
import type { ChildThreadApproval } from "@t3tools/client-runtime/state/thread-requests";
import { useWallArtifacts } from "../../useWallArtifacts";
import { artifactFileUrl } from "../../lib/artifactWallClient";
import {
  elapsedZh,
  groupSubtasks,
  phaseOfTaskStatus,
  reasonLine,
  shortAgoZh,
} from "../workdesk/subtaskGroups";
import styles from "./runInspector.module.css";
import type {
  EnvironmentId,
  ThreadId,
  ServerProvider,
  OrchestrationV2Subagent,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { deriveThreadTurnSubagents } from "@t3tools/client-runtime/state/thread-subagents";
import { remainingPercent } from "@t3tools/shared/usageLimits";
import { useQuietThreadProjection, useVisibleThreadShells } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";

import { accountAlias, quotaSnapshot } from "./runInspectorModel";
import { InlineButton } from "../ui/button";
import { useNavigate } from "@tanstack/react-router";
import { useRightPanelStore } from "../../rightPanelStore";
import { buildThreadRouteParams } from "../../threadRoutes";

export function RunQuota({
  limits,
  connected,
  now,
}: {
  limits: ServerProvider["usageLimits"];
  connected: boolean;
  now: number;
}) {
  const uiText = useUiText();
  const quota = quotaSnapshot(limits, connected, now);
  return (
    <div className="space-y-1">
      {quota.stale || quota.windows.length === 0 ? <p>{uiText("Temporarily unreadable")}</p> : null}
      {quota.checkedAt ? (
        <p className="text-muted-foreground">
          {uiText("Last checked")}: {new Date(quota.checkedAt).toLocaleString()}
        </p>
      ) : null}
      {quota.windows.map((window) => (
        <p key={window.id ?? `${window.kind}:${window.label}`}>
          {quota.stale ? `${uiText("Last known")} · ` : ""}
          {window.label ?? window.id}:{" "}
          {uiText("{percent}% remaining", { percent: remainingPercent(window) })}
        </p>
      ))}
    </div>
  );
}

export function SubtaskDispatchLine({
  task,
  provider,
  showStatus = false,
}: {
  readonly task: OrchestrationV2Subagent;
  readonly provider: ServerProvider | undefined;
  readonly showStatus?: boolean;
}) {
  const uiText = useUiText();
  const account =
    accountAlias(provider?.displayName) ?? (task.driver === "claudeAgent" ? "Claude" : task.driver);
  const model = task.model;
  const listedModel = provider?.models.find(
    (entry) => entry.slug === model || (model && entry.aliases?.includes(model)),
  );
  const reason = task.dispatchReason;
  let explanation: string | undefined;
  switch (reason?.kind) {
    case "explicit-account":
      explanation = uiText("Specified account");
      break;
    case "requested-model":
      explanation = uiText("Routed to requested model");
      break;
    case "default-account":
      explanation = uiText("Default routing");
      break;
    case "quota-rotation":
      explanation = uiText("Quota unknown, rotating accounts");
      break;
    case "subscriptions-blocked":
      explanation = uiText("All subscription accounts near their limit");
      break;
    case "quota":
      explanation = uiText(
        reason.window === "weekly"
          ? "Most quota (weekly {percent}% left)"
          : "Most quota (5-hour {percent}% left)",
        { percent: Math.floor(reason.remainingPercent) },
      );
      break;
  }
  const modelLabel = listedModel?.shortName ?? listedModel?.name ?? model;
  const displayModel = account.startsWith("Claude")
    ? modelLabel?.replace(/^Claude /, "")
    : modelLabel;
  const identity = [account, displayModel].filter(Boolean).join(" · ");
  const summary = [
    identity,
    explanation,
    showStatus
      ? uiText(task.status) + (task.childThreadId || task.remoteChild ? " ↗" : "")
      : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span data-thread-details-meta="" className="block truncate text-3xs text-muted-foreground">
      {summary}
    </span>
  );
}

function taskModel(task: OrchestrationV2Subagent, provider: ServerProvider | undefined) {
  const account =
    accountAlias(provider?.displayName) ??
    (task.driver === "claudeAgent" ? "Claude" : task.driver === "codex" ? "Codex" : task.driver);
  const model = provider?.models.find(
    (entry) => entry.slug === task.model || (task.model && entry.aliases?.includes(task.model)),
  );
  const label = model?.shortName ?? model?.name ?? task.model;
  return [account, label && label !== account ? label : null].filter(Boolean).join(" · ");
}

function TaskArtifactLink({ thread }: { readonly thread: ScopedThreadRef }) {
  const { artifacts } = useWallArtifacts(thread.environmentId, thread.threadId, "thread");
  const artifact = artifacts[0];
  if (!artifact) return null;
  const href = artifactFileUrl(thread.environmentId, artifact.id);
  if (!href) return null;
  const Icon = artifact.kind === "image" ? ImageIcon : FileTextIcon;
  return (
    <a
      className={styles.link}
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => event.stopPropagation()}
    >
      <Icon aria-hidden /> <span>{artifact.name}</span>
    </a>
  );
}

function SubtaskRow({
  entry,
  task,
  thread,
  provider,
  approval,
  parent,
  selected,
  highlighted,
  now,
}: {
  readonly entry: ReturnType<typeof groupSubtasks>["running"][number];
  readonly task: OrchestrationV2Subagent;
  readonly thread: ScopedThreadRef | null;
  readonly provider: ServerProvider | undefined;
  readonly approval: ChildThreadApproval["approval"] | undefined;
  readonly parent: ScopedThreadRef | undefined;
  readonly selected: boolean;
  /** One child can own several rows, one per task; only the newest reads as current. */
  readonly highlighted: boolean;
  readonly now: number;
}) {
  const uiText = useUiText();
  const navigate = useNavigate();
  const detail = useThreadProjection(entry.phase === "done" ? null : thread)?.projection;
  const latestError = useThreadError(entry.tag === "failed" ? thread : null);
  const canOperate = useEnvironmentScope(
    thread?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const respond = useAtomCommand(threadEnvironment.respondToApproval, { reportFailure: false });
  const retry = useAtomCommand(threadEnvironment.retryWorkspacePreparation, {
    reportFailure: false,
  });
  const retryRunId =
    entry.tag === "failed"
      ? [...workspacePreparationRetryRunIds(detail?.runs ?? [], detail?.turnItems ?? [])].at(-1)
      : undefined;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const open = () => {
    if (!thread) return;
    if (selected) return;
    // This route inherits the parent's task list, even if the same child had
    // an empty inspector when opened on its own. Preserve manual choices.
    if (parent) useRightPanelStore.getState().setThreadPanelEmpty(thread, false);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(thread),
      state: parent ? { subtaskConversationParent: parent } : {},
    });
  };
  const activity = detail?.turnItems.findLast(
    (item) =>
      (item.status === "running" || item.status === "pending") && item.type !== "user_message",
  );
  const activityText =
    activity?.title ||
    (activity && "text" in activity && typeof activity.text === "string" ? activity.text : null);
  const summary = reasonLine(
    activityText,
    uiText(
      task.status === "pending" ? "Queued" : task.status === "waiting" ? "Waiting" : "Running",
    ),
  );
  const completed = task.status === "completed";
  const age =
    entry.startedAtMs === null
      ? ""
      : elapsedZh(
          (task.completedAt ? DateTime.toEpochMillis(task.completedAt) : now) - entry.startedAtMs,
        );
  const ended = task.completedAt ? shortAgoZh(DateTime.toEpochMillis(task.completedAt), now) : "";
  const failed = entry.tag === "failed" || entry.tag === "interrupted";
  const mayApprove =
    approval?.responseCapability === "live" &&
    (approval.options === undefined ||
      approval.options.some((option) => option.decision === "accept"));
  const label = taskModel(task, provider);
  const metadata = (
    <span className={styles.meta}>
      <ProviderInstanceIcon
        driverKind={task.driver}
        displayName={label}
        className="size-3.5"
        iconClassName="size-3.5"
      />
      <span>{label}</span>
    </span>
  );
  const attention = entry.phase === "attention";
  const done = entry.phase === "done";
  const copy = approval && approvalCopy(approval);
  const reason = failed
    ? latestError || entry.reason
    : copy?.detail || copy?.reason || entry.reason;
  const Title = thread ? "button" : "span";
  const time = done ? ended || (!completed ? uiText(task.status) : "") : age;
  const showApprove = thread && approval && mayApprove && !failed;
  const showRetry = thread && retryRunId;
  const activityLabel = attention
    ? reason === "Stopped by user"
      ? uiText("Stopped by user")
      : reason
    : done
      ? null
      : summary;
  return (
    <li
      className={styles.row}
      data-thread-subtask={task.status}
      data-subtask-phase={entry.phase}
      data-subtask-attention={attention ? (failed ? "failed" : "approval") : undefined}
      data-subtask-openable={thread ? "" : undefined}
      data-subtask-selected={highlighted ? "" : undefined}
    >
      {attention || done ? (
        <svg
          aria-hidden
          viewBox="0 0 100 100"
          width="16"
          height="16"
          fill="currentColor"
          className={styles.mark}
        >
          <path d={FLIGHT_PATH} />
        </svg>
      ) : (
        <StarActivity running />
      )}
      <div className={styles.body}>
        <div className={styles.heading}>
          <Title
            {...(thread
              ? { type: "button" as const, onClick: open, "aria-current": highlighted || undefined }
              : {})}
            title={thread ? uiText("Enter conversation") : undefined}
            className={styles.title}
            data-thread-details-row-label=""
          >
            {entry.title}
          </Title>
          {attention ? (
            <span className={styles.tag}>
              {uiText(
                entry.tag === "interrupted"
                  ? "Interrupted"
                  : failed
                    ? "Failed"
                    : approval
                      ? "Waiting for subtask approval"
                      : "Needs your decision",
              )}
            </span>
          ) : null}
          {completed && thread ? <TaskArtifactLink thread={thread} /> : null}
          {!attention && time ? <span className={styles.when}>{time}</span> : null}
        </div>
        {!done ? (
          <div className={styles.line}>
            {metadata}
            {attention && time ? <span className={styles.when}>· {time}</span> : null}
          </div>
        ) : null}
        {activityLabel ? (
          <div className={styles.activity} title={activityLabel}>
            {activityLabel}
          </div>
        ) : null}
        {attention && (showApprove || showRetry) ? (
          <div className={styles.actions}>
            {showApprove ? (
              <button
                type="button"
                className={styles.action}
                disabled={busy || !canOperate}
                onClick={async (event) => {
                  event.stopPropagation();
                  setBusy(true);
                  try {
                    setError(
                      (
                        await respond({
                          environmentId: thread.environmentId,
                          input: {
                            threadId: thread.threadId,
                            requestId: approval.requestId,
                            decision: "accept",
                          },
                        })
                      )._tag === "Failure",
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <CheckIcon aria-hidden /> {uiText("Approve")}
              </button>
            ) : null}
            {showRetry ? (
              <button
                type="button"
                className={styles.action}
                disabled={busy || !canOperate}
                onClick={async (event) => {
                  event.stopPropagation();
                  setBusy(true);
                  try {
                    setError(
                      (
                        await retry({
                          environmentId: thread.environmentId,
                          input: { threadId: thread.threadId, runId: retryRunId },
                        })
                      )._tag === "Failure",
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <RotateCcwIcon aria-hidden /> {uiText("Retry")}
              </button>
            ) : null}
          </div>
        ) : null}
        {error ? (
          <p className={styles.error} role="alert">
            {uiText("Open the conversation for details.")}
          </p>
        ) : null}
      </div>
      {thread && !selected ? (
        <span className={styles.enter} aria-hidden>
          <ChevronRightIcon />
        </span>
      ) : null}
    </li>
  );
}

export function SubtaskList({
  active = true,
  tasks,
  environmentId,
  approvals = [],
  parent,
  selectedThread,
}: {
  tasks: readonly OrchestrationV2Subagent[];
  environmentId: EnvironmentId;
  approvals?: readonly ChildThreadApproval[];
  parent?: ScopedThreadRef;
  active?: boolean;
  selectedThread?: ScopedThreadRef;
}) {
  const uiText = useUiText();
  const providers = useEnvironmentProviders();
  const shells = useVisibleThreadShells();
  const [visible, setVisible] = useState(30);
  const [now, setNow] = useState(Date.now);
  const runningTasks = active && tasks.some((task) => task.status === "running");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- One clock for visible running task durations.
  useEffect(() => {
    if (!runningTasks) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [runningTasks]);
  if (!tasks.length) return null;
  const rows = tasks.map((task) => {
    const thread =
      task.remoteChild ??
      (task.childThreadId ? { environmentId, threadId: task.childThreadId } : null);
    const provider = providers
      .get(thread?.environmentId ?? environmentId)
      ?.find((entry) => entry.instanceId === task.providerInstanceId);
    const approval = thread
      ? approvals.find(
          (entry) =>
            entry.thread.environmentId === thread.environmentId &&
            entry.thread.threadId === thread.threadId,
        )?.approval
      : undefined;
    const shell =
      thread &&
      shells.find(
        (entry) => entry.environmentId === thread.environmentId && entry.id === thread.threadId,
      );
    const waiting =
      approval !== undefined || (task.status === "waiting" && !!shell && threadNeedsUser(shell));
    const status = phaseOfTaskStatus(
      waiting ? "waiting" : task.status === "waiting" ? "running" : task.status,
    );
    return {
      key: task.id,
      task,
      thread,
      provider,
      approval,
      title: task.title || uiText("Subtask"),
      ...status,
      reason: task.result ?? null,
      model: taskModel(task, provider),
      startedAtMs: task.startedAt ? DateTime.toEpochMillis(task.startedAt) : null,
      updatedAtMs: DateTime.toEpochMillis(task.updatedAt),
      target: thread,
    };
  });
  const groups = groupSubtasks(rows);
  const included = new Set(
    [...groups.attention, ...groups.running, ...groups.done]
      .slice(0, visible)
      .map((entry) => entry.key),
  );
  const isSelected = (entry: (typeof rows)[number]) =>
    selectedThread !== undefined &&
    entry.thread?.environmentId === selectedThread.environmentId &&
    entry.thread.threadId === selectedThread.threadId;
  const highlightedKey = [...groups.attention, ...groups.running, ...groups.done].find(
    isSelected,
  )?.key;
  const renderGroup = (entries: readonly (typeof rows)[number][]) =>
    entries
      .filter((entry) => included.has(entry.key))
      .map((entry) => (
        <SubtaskRow
          key={entry.key}
          entry={entry}
          task={entry.task}
          thread={entry.thread}
          provider={entry.provider}
          approval={entry.approval}
          parent={parent}
          selected={isSelected(entry)}
          highlighted={entry.key === highlightedKey}
          now={now}
        />
      ));
  const attention = renderGroup(groups.attention);
  const running = renderGroup(groups.running);
  const done = renderGroup(groups.done);
  return (
    <section aria-label={uiText("Subtask")} className={styles.panel} data-subtask-panel="">
      {attention.length ? (
        <section>
          <h3 className={styles.groupTitle} data-subtask-attention-title="">
            {uiText("Your decision")}
            <span className={styles.count}>{groups.attention.length}</span>
          </h3>
          <ul>{attention}</ul>
        </section>
      ) : null}
      {running.length ? (
        <section>
          <h3 className={styles.groupTitle}>{uiText("Running")}</h3>
          <ul>{running}</ul>
        </section>
      ) : null}
      {done.length ? (
        <section>
          <h3 className={styles.groupTitle}>{uiText("Completed")}</h3>
          <ul>{done}</ul>
        </section>
      ) : null}
      {tasks.length > visible ? (
        <InlineButton tone="muted" onClick={() => setVisible(visible + 30)}>
          {uiText("Show more")}
        </InlineButton>
      ) : null}
    </section>
  );
}

export function RunInspector({
  active = true,
  environmentId,
  threadId,
  selectedThread,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  active?: boolean;
  selectedThread?: ScopedThreadRef;
}) {
  const ref = { environmentId, threadId };
  const structure = useQuietThreadProjection(ref)?.projection ?? null;
  const approvals = useAtomValue(childThreadApprovalsAtom(ref));
  const tasks = structure ? (deriveThreadTurnSubagents(structure)?.subagents ?? []) : [];
  return (
    <SubtaskList
      active={active}
      tasks={tasks}
      environmentId={environmentId}
      approvals={approvals}
      parent={ref}
      {...(selectedThread ? { selectedThread } : {})}
    />
  );
}
