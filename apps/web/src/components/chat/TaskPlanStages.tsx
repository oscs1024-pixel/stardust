import { useId, useState, type ReactNode } from "react";
import { ChevronRightIcon } from "~/components/stardust-icons";

import { useUiText } from "~/i18n/useUiText";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { middleTruncateFilename } from "./commandPresentation";
import { plainSummary } from "./taskPlainSummary";
import { trailFailureKind } from "./taskTrailFailures";
import type { Milestone } from "./taskMilestones";
import type { TrailActivity, TrailTool } from "./taskTrailModel";

type UiText = ReturnType<typeof useUiText>;

export interface GroupedOperationBucket {
  readonly kind: TrailTool;
  readonly items: readonly TrailActivity[];
}

const TOOL_KIND_LABELS: Record<TrailTool, string> = {
  search: "Search",
  read: "Read",
  write: "Write.",
  command: "Command",
  image: "Image",
  delegate: "Delegate",
};

/** Merge operations of the same tool kind in first-seen order for V9 compact tool chips (e.g. 搜索 ×4). */
export function groupStageOperations(
  operations: readonly TrailActivity[],
): readonly GroupedOperationBucket[] {
  const buckets: Array<{ kind: TrailTool; items: TrailActivity[] }> = [];
  const byKind = new Map<TrailTool, { kind: TrailTool; items: TrailActivity[] }>();
  for (const operation of operations) {
    const existing = byKind.get(operation.kind);
    if (existing) {
      existing.items.push(operation);
    } else {
      const bucket = { kind: operation.kind, items: [operation] };
      byKind.set(operation.kind, bucket);
      buckets.push(bucket);
    }
  }
  return buckets;
}

function StageMark({ status }: { status: Milestone["status"] }) {
  return (
    <span className="plan-stage-mark" data-status={status} aria-hidden>
      {status === "done" ? (
        <svg viewBox="0 0 16 16">
          <path d="M3.6 8.4l3 3 5.8-6.2" />
        </svg>
      ) : null}
    </span>
  );
}

function GroupedToolChips({
  groups,
  onOpenFile,
  uiText,
}: {
  readonly groups: readonly GroupedOperationBucket[];
  readonly onOpenFile?: ((path: string) => void) | undefined;
  readonly uiText: UiText;
}) {
  return (
    <div className="plan-step-sub">
      {groups.map((group) => {
        const kindLabel = uiText(TOOL_KIND_LABELS[group.kind]);
        const tag = group.items.length > 1 ? `${kindLabel} ×${group.items.length}` : kindLabel;
        const separator = group.kind === "search" ? " / " : " · ";
        return (
          <div className="plan-tool-chip" key={group.kind} data-tool-kind={group.kind}>
            <span className="plan-tool-tag">{tag}</span>
            <span className="plan-tool-items">
              {group.items.map((activity, idx) => {
                const failure = trailFailureKind(activity);
                const display = activity.path
                  ? middleTruncateFilename(activity.path)
                  : (activity.command ?? activity.program ?? activity.label);
                return (
                  <span
                    key={activity.id}
                    className="task-command-row plan-tool-item"
                    data-status={activity.status}
                    data-failure={failure ?? undefined}
                    data-activity-id={activity.id}
                  >
                    {idx > 0 ? (
                      <span className="plan-tool-sep" aria-hidden>
                        {separator}
                      </span>
                    ) : null}
                    {activity.path ? (
                      <Tooltip>
                        <TooltipTrigger
                          render={<button type="button" />}
                          className="plan-tool-file"
                          onClick={() => onOpenFile?.(activity.path!)}
                        >
                          {display}
                        </TooltipTrigger>
                        <TooltipPopup>{activity.path}</TooltipPopup>
                      </Tooltip>
                    ) : (
                      <span>{display}</span>
                    )}
                  </span>
                );
              })}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The step list. A row says its state once: the mark, plus a word only where the mark cannot.
 * Under its name is what was done in plain words; a click opens the commands and files behind it.
 */
export function TaskPlanStages({
  rows,
  currentIndex,
  openId,
  onToggle,
  extras,
  onOpenFile,
  label,
  ended = false,
  summaries = true,
  needLabel,
}: {
  readonly rows: readonly Milestone[];
  readonly currentIndex: number;
  readonly openId: string | null;
  readonly onToggle: (id: string) => void;
  readonly extras?: (row: Milestone) => ReactNode;
  readonly onOpenFile?: ((path: string) => void) | undefined;
  readonly label: string;
  /** The turn is over, so an unticked step is neither waiting its turn nor running. */
  readonly ended?: boolean;
  /** Off where the row's name already is the summary. */
  readonly summaries?: boolean;
  readonly needLabel?: string | undefined;
}) {
  const uiText = useUiText();
  const idPrefix = useId();
  const [mounted, setMounted] = useState<ReadonlySet<string>>(() => new Set());
  if (openId !== null && !mounted.has(openId)) setMounted(new Set(mounted).add(openId));
  return (
    <ol className="plan-stages" aria-label={label}>
      {rows.map((row, index) => {
        const groups = groupStageOperations(row.operations);
        const extra = extras?.(row) ?? null;
        const hasDetail = row.operations.length > 0 || extra !== null;
        const open = openId === row.id;
        const detailId = `${idPrefix}-${index}`;
        const did = summaries ? plainSummary(row.operations, uiText) : "";
        const note =
          row.status === "need"
            ? (needLabel ?? uiText("Needs confirmation"))
            : row.status === "problem"
              ? uiText("Stopped here")
              : ended && row.status !== "done"
                ? uiText("Not ticked")
                : null;
        const spoken =
          row.status === "done"
            ? uiText("Completed")
            : row.status === "run"
              ? uiText("In progress")
              : uiText("Not started");
        const content = (
          <>
            <StageMark status={row.status} />
            <span className="plan-stage-text">
              <span className="plan-stage-name">{row.name}</span>
              {did ? <span className="plan-stage-did">{did}</span> : null}
            </span>
            {note === null ? (
              <span className="sr-only">{spoken}</span>
            ) : (
              <span className="plan-stage-note" data-tone={row.status}>
                {note}
              </span>
            )}
            {hasDetail ? <ChevronRightIcon className="plan-stage-chevron" aria-hidden /> : null}
          </>
        );
        return (
          <li
            key={row.id}
            className="plan-stage"
            data-status={row.status}
            data-open={open}
            data-current={index === currentIndex}
            data-stage-id={row.id}
          >
            {hasDetail ? (
              <button
                type="button"
                className="plan-stage-row"
                aria-expanded={open}
                aria-controls={detailId}
                aria-current={index === currentIndex ? "step" : undefined}
                onClick={() => onToggle(row.id)}
              >
                {content}
              </button>
            ) : (
              <div
                className="plan-stage-row"
                aria-current={index === currentIndex ? "step" : undefined}
              >
                {content}
              </div>
            )}
            {hasDetail ? (
              <div id={detailId} className="plan-detail" inert={!open}>
                <div className="plan-detail-clip">
                  {mounted.has(row.id) ? (
                    <div className="plan-detail-body">
                      {extra}
                      {groups.length > 0 ? (
                        <div className="plan-operations" data-stage-operations={row.id}>
                          <div className="plan-tech-title">{uiText("Technical detail")}</div>
                          <GroupedToolChips
                            groups={groups}
                            onOpenFile={onOpenFile}
                            uiText={uiText}
                          />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
