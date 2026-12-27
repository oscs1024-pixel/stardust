import { useId, useState } from "react";
import { CheckIcon, ChevronDownIcon } from "~/components/stardust-icons";

import { useUiText } from "~/i18n/useUiText";
import type { TaskProgressSnapshot } from "../../taskProgress";
import { TaskPlanStages } from "./TaskPlanStages";
import { currentMilestoneIndex, deriveMilestones } from "./taskMilestones";
import { endedTitle } from "./taskStateText";
import type { TrailDetails } from "./taskTrailModel";

/** What the floating capsule leaves in the conversation once it has faded: one row to reopen. */
export function TaskPlanSummary({
  progress,
  details,
  onOpenFile,
}: {
  readonly progress: TaskProgressSnapshot;
  readonly details?: TrailDetails | undefined;
  readonly onOpenFile?: ((path: string) => void) | undefined;
}) {
  const uiText = useUiText();
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  const [openStage, setOpenStage] = useState<string | null>(null);
  const rows = deriveMilestones({
    steps: progress.steps,
    activities: details?.activities ?? {},
    live: false,
    perStep: true,
  });
  const tone =
    progress.state === "failed"
      ? "problem"
      : progress.completed === progress.total
        ? "done"
        : "idle";
  return (
    <div className="chat-content-lane pb-3" data-task-plan-summary="true">
      <section aria-label={uiText("Task progress")} className="plan-summary" data-open={open}>
        <button
          type="button"
          className="plan-summary-bar"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          <span className="plan-summary-check" data-tone={tone} aria-hidden>
            {tone === "done" ? <CheckIcon /> : null}
          </span>
          <span className="plan-summary-title">
            {endedTitle(progress, details?.durationMs, uiText)}
          </span>
          <ChevronDownIcon className="plan-summary-chevron" aria-hidden />
        </button>
        <div id={bodyId} className="plan-summary-body" inert={!open}>
          <div className="plan-summary-clip">
            <div className="plan-summary-scroll">
              <TaskPlanStages
                rows={rows}
                currentIndex={currentMilestoneIndex(rows)}
                openId={openStage}
                onToggle={(id) => setOpenStage(openStage === id ? null : id)}
                onOpenFile={onOpenFile}
                label={uiText("Reported task steps")}
                ended
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
