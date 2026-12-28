import { useWorkdeskCopy } from "../workdesk/useWorkdeskCopy";
import { uiText } from "../../i18n";
import { useArchivedThreadSnapshots } from "../../lib/archivedThreadsState";
import { type ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { threadNeedsUser } from "../workdesk/assistantMascotState";
import { RunInspector } from "./RunInspector";
import { useQuietThreadProjection, useThreadShells } from "../../state/entities";
import { deriveThreadTurnSubagents } from "@t3tools/client-runtime/state/thread-subagents";
import { availableInspectorTabs, hasContinuationRecords } from "./threadDetailsTabs";
import { ContinuationHistoryPanel } from "./ContinuationHistoryPanel";
import { ArtifactWall } from "./ArtifactWall";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type {
  EditorId,
  EnvironmentId,
  ProjectId,
  ProjectScript,
  ResolvedKeybindingsConfig,
  ScopedThreadRef,
} from "@t3tools/contracts";

import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { buildThreadRouteParams } from "../../threadRoutes";
import { orgPanelItems, OrgWorkItemsPanel, useOrgThreadContext } from "../organization/OrgThread";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";

import type { ComposerThreadTarget, DraftId } from "../../composerDraftStore";
import { useT3ProjectFileState } from "../../hooks/useT3ProjectFileScripts";
import { type EnvMode, type EnvironmentOption } from "../BranchToolbar.logic";
import { BranchToolbar } from "../BranchToolbar";
import BaseGitActionsControl from "../GitActionsControl";
import ProjectScriptsControl, {
  type NewProjectScriptInput,
  type ProjectScriptActionResult,
} from "../ProjectScriptsControl";
import { memo, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { useWallArtifacts } from "../../useWallArtifacts";
import { useRightPanelStore } from "../../rightPanelStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { InspectorTabBar } from "./InspectorTabBar";
import { resolveInspectorTab, useInspectorTab, type InspectorTab } from "../../inspectorTabs";
import { nextArtifactCount, type ArtifactCountState } from "../../artifactWall";
import { ThreadDetailsCard } from "./ThreadDetailsCard";
import { OpenInPicker } from "./OpenInPicker";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { ThreadAutomationsPanel } from "./ThreadAutomationsPanel";
import { ThreadRelationshipsPanel } from "./ThreadRelationshipsControl";
import { ThreadServersPanel } from "./ThreadServersPanel";
import {
  ThreadDetailsContext,
  ThreadDetailsUsage,
  type ThreadDetailsUsageInput,
} from "./ThreadDetailsUsage";
import { ThreadDetailsItemsMenuItems } from "./ThreadDetailsItemsMenu";
import { resolveThreadDetailsVisibility, THREAD_DETAILS_ITEMS } from "./threadDetailsItems";
import { useClientSettings } from "../../hooks/useSettings";
import { useWorkbenchMode } from "../../workbenchMode";

import { useProject, useServerConfigs } from "../../state/entities";
import { ThreadDetailsThreadPrRows } from "./ThreadDetailsPrRows";
import { cn } from "../../lib/utils";
import { SlidersHorizontalIcon } from "~/components/stardust-icons";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
} from "./threadDetailsPanelStyles";
import { Menu, MenuPopup } from "../ui/menu";
import "./threadDetailsInset.css";

const GitActionsControl = memo(BaseGitActionsControl);

function InspectorPanel({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <div
      className="col-start-1 row-start-1 min-w-0 self-start"
      data-inspector-panel={active ? "active" : "inactive"}
      aria-hidden={!active || undefined}
      inert={!active}
    >
      {children}
    </div>
  );
}

interface ThreadDetailsPanelProps extends Pick<
  ComponentProps<typeof ThreadDetailsCard>,
  "anchor" | "handle"
> {
  forceNewWorktree?: boolean;
  /** The chief's conversation is about its tasks; the folder it sits in is not content. */
  chiefThread?: boolean;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  projectId: ProjectId;
  worktreePath: string | null;
  isServerThread: boolean;
  draftId?: DraftId;
  subtaskParent?: ScopedThreadRef;
  continuation?: {
    thread: EnvironmentThreadShell;
    projection: ThreadStructure | null;
    onQuote: (text: string) => boolean;
  };
  onAttachArtifactFiles?: (files: File[]) => void;

  composerDraftTarget: ComposerThreadTarget;
  activeProjectName: string | undefined;
  activeProjectScripts: ReadonlyArray<ProjectScript> | undefined;
  preferredScriptId: string | null;
  keybindings: ResolvedKeybindingsConfig;
  availableEditors: ReadonlyArray<EditorId>;
  showOpenInPicker: boolean;
  openInShortcutEnabled: boolean;
  gitCwd: string | null;
  workspaceMutationId: string | null;
  isGitRepo: boolean;
  /** False when no worktree can come from this folder, so it offers no workspace modes. */
  offersWorkspaceModes: boolean;
  envLocked: boolean;
  availableEnvironments: readonly EnvironmentOption[];
  autoEnvironmentLabel?: string | undefined;
  onAutoEnvironment?: (() => void) | undefined;
  onEnvironmentChange?: (environmentId: EnvironmentId) => void;
  onEnvModeChange: (mode: EnvMode) => void;
  envMode: EnvMode;
  activeThreadBranchOverride?: string | null;
  onActiveThreadBranchOverrideChange?: (branch: string | null) => void;
  startFromOrigin: boolean;
  onStartFromOriginChange: (startFromOrigin: boolean) => void;
  onCheckoutPullRequestRequest?: (reference: string) => void;
  onComposerFocusRequest: () => void;
  onOpenChanges?: () => void;
  onRunProjectScript: (script: ProjectScript) => void;
  onAddProjectScript: (input: NewProjectScriptInput) => Promise<ProjectScriptActionResult>;
  onUpdateProjectScript: (
    scriptId: string,
    input: NewProjectScriptInput,
  ) => Promise<ProjectScriptActionResult>;
  onDeleteProjectScript: (scriptId: string) => Promise<ProjectScriptActionResult>;
  usage: ThreadDetailsUsageInput;
}

export function ThreadDetailsPanel(props: ThreadDetailsPanelProps) {
  const visible = useClientSettings(resolveThreadDetailsVisibility);
  const isOrcaWorkbench = useWorkbenchMode((state) => state.mode === "orca");

  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null);
  const t3File = useT3ProjectFileState(
    props.environmentId,
    props.activeProjectScripts && visible.scripts ? props.gitCwd : null,
  );
  const activeThreadRef = { environmentId: props.environmentId, threadId: props.threadId };
  const artifactRevisionEnabled = useClientSettings((settings) => settings.artifactRevisionEnabled);
  const structure =
    useQuietThreadProjection(!props.draftId ? activeThreadRef : null)?.projection ?? null;
  const shells = useThreadShells();
  const archived = useArchivedThreadSnapshots(
    !props.draftId && props.continuation ? [props.environmentId] : [],
  );
  const hasHistory =
    !props.draftId &&
    !!props.continuation &&
    // Continuation detection only needs lineage/IDs, not formatted times or full shell presentation.
    (hasContinuationRecords(
      props.continuation.thread,
      shells.filter((thread) => thread.environmentId === props.environmentId),
    ) ||
      archived.snapshots.some((entry) =>
        hasContinuationRecords(props.continuation!.thread, entry.snapshot.threads),
      ));
  const ownSubtasks = structure ? (deriveThreadTurnSubagents(structure)?.subagents ?? []) : [];
  const subtaskParentStructure =
    useQuietThreadProjection(props.subtaskParent ?? null)?.projection ?? null;
  const inheritedSubtasks = ownSubtasks.length === 0 && subtaskParentStructure !== null;
  const subtaskThread = inheritedSubtasks
    ? (props.subtaskParent ?? activeThreadRef)
    : activeThreadRef;
  const subtasks = inheritedSubtasks
    ? (deriveThreadTurnSubagents(subtaskParentStructure)?.subagents ?? [])
    : ownSubtasks;
  const hasSubtasks = !props.draftId && subtasks.length > 0;
  const subtasksNeedAttention = subtasks.some(
    (task) =>
      task.status === "failed" ||
      task.status === "interrupted" ||
      (task.status === "waiting" &&
        shells.some((shell) => {
          const child = task.remoteChild ?? {
            environmentId: subtaskThread.environmentId,
            threadId: task.childThreadId,
          };
          return (
            shell.environmentId === child.environmentId &&
            shell.id === child.threadId &&
            threadNeedsUser(shell)
          );
        })),
  );
  const hasProject =
    !!props.activeProjectName ||
    props.isGitRepo ||
    !!props.activeProjectScripts?.length ||
    t3File.scripts.length > 0;
  const hasArtifacts = !props.draftId && props.onAttachArtifactFiles !== undefined;
  const orgThread = useOrgThreadContext(props.draftId ? null : props.threadId);
  const navigate = useNavigate();
  const availableTabs = availableInspectorTabs({
    hasWorkItems: orgThread.context !== null,
    hasArtifacts,
    hasHistory,
    hasSubtasks,
    hasProject,
  });
  const [storedTab, setStoredTab] = useInspectorTab();
  // A Bot thread opens on its 工作项; a tab picked here then holds for this thread.
  const [orgTabPick, setOrgTabPick] = useState<{ key: string; tab: InspectorTab } | null>(null);
  const orgTabKey = `${props.environmentId}:${props.threadId}`;
  const tab =
    hasSubtasks && props.subtaskParent && orgTabPick?.key !== orgTabKey
      ? "subtasks"
      : orgThread.context !== null
        ? orgTabPick?.key === orgTabKey && availableTabs.includes(orgTabPick.tab)
          ? orgTabPick.tab
          : "workitems"
        : resolveInspectorTab(storedTab, availableTabs);
  const [visited, setVisited] = useState({ key: tab, thread: orgTabKey, tabs: new Set([tab]) });
  const visitedTabs = visited.thread === orgTabKey ? visited.tabs : new Set<InspectorTab>();
  if (visited.thread !== orgTabKey || visited.key !== tab) {
    setVisited({ key: tab, thread: orgTabKey, tabs: new Set([...visitedTabs, tab]) });
  }
  const mounted = (candidate: InspectorTab) => tab === candidate || visitedTabs.has(candidate);
  const selectTab = (next: InspectorTab) => {
    if (orgThread.context !== null || props.subtaskParent)
      setOrgTabPick({ key: orgTabKey, tab: next });
    if (!orgThread.context) setStoredTab(next);
  };
  const project = useProject(scopeProjectRef(props.environmentId, props.projectId));
  const serverConfig = useServerConfigs().get(props.environmentId);
  // A No project thread's folder sits inside the shared scratch root, so it must never get git.
  // Until the config and project load, a No project thread looks like any other folder.
  const offersGit =
    props.gitCwd !== null &&
    serverConfig !== undefined &&
    project !== null &&
    !isScratchProject(project, serverConfig.scratchWorkspaceRoot);
  // The workbench folds an empty card away. A read still loading, or one that failed, is not
  // "empty": the card then stays however it was.
  const wall = useWallArtifacts(
    props.environmentId,
    props.threadId,
    "thread",
    isOrcaWorkbench && hasArtifacts,
  );
  const hasContent =
    wall.artifacts.length > 0 ||
    hasSubtasks ||
    hasHistory ||
    (orgThread.context !== null &&
      orgPanelItems(orgThread.context, orgThread.snapshot).length > 0) ||
    (!props.chiefThread &&
      ((project !== null && serverConfig !== undefined && offersGit && props.isGitRepo) ||
        !!props.activeProjectScripts?.length));
  const contentKnown = !hasArtifacts || (!wall.loading && !wall.error);
  const setThreadPanelEmpty = useRightPanelStore((state) => state.setThreadPanelEmpty);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows what the card holds, which arrives from the server
  useEffect(() => {
    if (!isOrcaWorkbench || props.draftId) return;
    if (hasContent) setThreadPanelEmpty(activeThreadRef, false);
    else if (contentKnown) setThreadPanelEmpty(activeThreadRef, true);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the ref is rebuilt each render
  }, [isOrcaWorkbench, hasContent, contentKnown, props.environmentId, props.threadId]);
  const countKey = `${props.environmentId}:${props.threadId}`;
  const [artifactCount, setArtifactCount] = useState<ArtifactCountState | null>(null);
  const { text: tabText, choose } = useWorkdeskCopy();
  const tabLabels: Record<InspectorTab, string> = {
    workitems: orgThread.context
      ? `${choose("工作项", "Work items")} ${orgPanelItems(orgThread.context, orgThread.snapshot).length}`
      : choose("工作项", "Work items"),
    artifacts:
      artifactCount?.key === countKey
        ? tabText("Artifact {count}", { count: artifactCount.count })
        : tabText("Artifacts"),
    history: tabText("Continuations"),
    subtasks: tabText("Subtask"),
    project: tabText("Project"),
  };
  const onArtifactCount = useStableCallback((count: number) =>
    setArtifactCount((previous) => nextArtifactCount(previous, countKey, count)),
  );
  const attachArtifactToThread = useStableCallback((targetKey: string, files: File[]) => {
    // A file read can finish after navigation. Keep the originating thread bound to that read.
    if (targetKey !== countKey)
      throw new Error(uiText("Return to the original conversation to reattach the file."));
    props.onAttachArtifactFiles?.(files);
  });
  const onAttachArtifact = (files: File[]) => attachArtifactToThread(countKey, files);
  const onReviseArtifact = useStableCallback(
    (prompt: string) => props.continuation?.onQuote(prompt) ?? false,
  );
  const branchToolbarProps = {
    showGitControls: props.isGitRepo,
    environmentId: props.environmentId,
    threadId: props.threadId,
    projectId: props.projectId,
    worktreePath: props.worktreePath,
    isServerThread: props.isServerThread,
    ...(props.draftId ? { draftId: props.draftId } : {}),
    onEnvModeChange: props.onEnvModeChange,
    startFromOrigin: props.startFromOrigin,
    onStartFromOriginChange: props.onStartFromOriginChange,
    envMode: props.envMode,
    ...(props.activeThreadBranchOverride !== undefined
      ? { activeThreadBranchOverride: props.activeThreadBranchOverride }
      : {}),
    ...(props.onActiveThreadBranchOverrideChange
      ? { onActiveThreadBranchOverrideChange: props.onActiveThreadBranchOverrideChange }
      : {}),
    envLocked: props.envLocked,
    forceNewWorktree: props.forceNewWorktree ?? false,
    onComposerFocusRequest: props.onComposerFocusRequest,
    ...(props.onCheckoutPullRequestRequest
      ? { onCheckoutPullRequestRequest: props.onCheckoutPullRequestRequest }
      : {}),
  };

  return (
    <ThreadDetailsCard
      threadRef={{ environmentId: props.environmentId, threadId: props.threadId }}
      anchor={props.anchor}
      handle={props.handle}
      contentKey={THREAD_DETAILS_ITEMS.filter((item) => visible[item.id])
        .map((item) => item.id)
        .join(",")}
      onContextMenu={(event) => {
        // Popups the card opens bubble here through React; they, fields, links, and selected text
        // keep their own menus.
        const target = event.target;
        const selection = window.getSelection();
        if (
          !(target instanceof Element) ||
          !event.currentTarget.contains(target) ||
          target.closest("input, textarea, [contenteditable], a[href]") ||
          (selection &&
            !selection.isCollapsed &&
            (event.currentTarget.contains(selection.anchorNode) ||
              event.currentTarget.contains(selection.focusNode)))
        )
          return;
        event.preventDefault();
        setMenuPosition({ x: event.clientX, y: event.clientY });
      }}
    >
      {(density) => {
        // Section flags follow the rows that will render, so no empty section steals the divider rule.
        const show = {
          environment: density === "full" && visible.environment,
          openIn: density !== "essential" && visible.openIn && props.showOpenInPicker,
          scripts: visible.scripts && props.activeProjectScripts !== undefined,
          branch: offersGit && props.isGitRepo && visible.branch,
          // Without a branch selector, linked pull requests still need somewhere to show.
          pullRequests: !(offersGit && props.isGitRepo) && visible.branch,
          git:
            offersGit &&
            props.activeProjectName !== undefined &&
            (visible.gitActions || (visible.changes && props.isGitRepo)),
        };
        return (
          <>
            {availableTabs.length > 1 ? (
              <InspectorTabBar
                tabs={availableTabs}
                labels={tabLabels}
                value={tab}
                onChange={selectTab}
                subtasksNeedAttention={subtasksNeedAttention}
              />
            ) : null}
            <div className="grid min-w-0">
              {mounted("history") && hasHistory && props.continuation ? (
                <InspectorPanel active={tab === "history"}>
                  <ContinuationHistoryPanel
                    environmentId={props.environmentId}
                    emptyLabel={uiText("No continuation history for this conversation")}
                    {...props.continuation}
                  />
                </InspectorPanel>
              ) : null}
              {hasArtifacts && props.onAttachArtifactFiles ? (
                <InspectorPanel active={tab === "artifacts"}>
                  <ArtifactWall
                    compactFilters={isOrcaWorkbench}
                    key={orgTabKey}
                    environmentId={props.environmentId}
                    threadId={props.threadId}
                    onAttach={onAttachArtifact}
                    revisionEnabled={artifactRevisionEnabled}
                    {...(props.continuation ? { onRevise: onReviseArtifact } : {})}
                    active={tab === "artifacts"}
                    keepMounted={mounted("artifacts")}
                    onCount={onArtifactCount}
                  />
                </InspectorPanel>
              ) : null}
              {mounted("workitems") && orgThread.context ? (
                <InspectorPanel active={tab === "workitems"}>
                  <OrgWorkItemsPanel
                    threadId={props.threadId}
                    onOpenThread={(threadId) =>
                      void navigate({
                        to: "/$environmentId/$threadId",
                        params: buildThreadRouteParams(
                          scopeThreadRef(props.environmentId, ThreadId.make(threadId)),
                        ),
                      })
                    }
                  />
                </InspectorPanel>
              ) : null}
              {mounted("subtasks") && hasSubtasks ? (
                <InspectorPanel active={tab === "subtasks"}>
                  <RunInspector
                    active={tab === "subtasks"}
                    environmentId={subtaskThread.environmentId}
                    threadId={subtaskThread.threadId}
                    {...(inheritedSubtasks ? { selectedThread: activeThreadRef } : {})}
                  />
                </InspectorPanel>
              ) : null}
              {mounted("project") ? (
                <InspectorPanel active={tab === "project"}>
                  <div className="group/details-items">
                    {show.environment || show.openIn || show.scripts ? (
                      <ThreadDetailsSection
                        headingId="thread-details-workspace-heading"
                        title={uiText("Workspace")}
                        separated={false}
                        showHeading={isOrcaWorkbench}
                      >
                        <div className="flex flex-col">
                          {show.environment ? (
                            <BranchToolbar
                              layout="panel"
                              panelSection="workspace"
                              availableEnvironments={props.availableEnvironments}
                              {...(props.onEnvironmentChange
                                ? { onEnvironmentChange: props.onEnvironmentChange }
                                : {})}
                              autoEnvironmentLabel={props.autoEnvironmentLabel}
                              onAutoEnvironment={props.onAutoEnvironment}
                              {...branchToolbarProps}
                              showGitControls={props.offersWorkspaceModes}
                            />
                          ) : null}

                          {show.openIn ? (
                            <OpenInPicker
                              keybindings={props.keybindings}
                              environmentId={props.environmentId}
                              availableEditors={props.availableEditors}
                              openInCwd={props.gitCwd}
                              enableShortcut={props.openInShortcutEnabled}
                              displayMode="panel"
                            />
                          ) : null}

                          {show.scripts && props.activeProjectScripts ? (
                            <ProjectScriptsControl
                              environmentId={props.environmentId}
                              displayMode="panel"
                              scripts={props.activeProjectScripts}
                              fileScripts={t3File.scripts}
                              onActionsMenuOpen={t3File.refresh}
                              preferredScriptId={props.preferredScriptId}
                              onRunScript={props.onRunProjectScript}
                              onAddScript={props.onAddProjectScript}
                              onUpdateScript={props.onUpdateProjectScript}
                              onDeleteScript={props.onDeleteProjectScript}
                            />
                          ) : null}
                        </div>
                      </ThreadDetailsSection>
                    ) : null}

                    {show.branch || show.pullRequests || show.git ? (
                      <ThreadDetailsSection
                        headingId="thread-details-version-control-heading"
                        title={uiText("Version control")}
                        showHeading={isOrcaWorkbench}
                        separated={density === "full"}
                      >
                        <div className="flex flex-col">
                          {show.branch ? (
                            <BranchToolbar
                              layout="panel"
                              panelSection="branch"
                              {...branchToolbarProps}
                            />
                          ) : null}
                          {show.pullRequests ? (
                            <ThreadDetailsThreadPrRows
                              threadRef={activeThreadRef}
                              project={project}
                              composerTarget={props.composerDraftTarget}
                            />
                          ) : null}
                          {show.git && props.gitCwd ? (
                            <GitActionsControl
                              compact={density !== "full"}
                              showActions={visible.gitActions}
                              showChanges={visible.changes}
                              gitCwd={props.gitCwd}
                              name={props.activeProjectName ?? ""}
                              workspaceMutationId={props.workspaceMutationId}
                              activeThreadRef={activeThreadRef}
                              {...(props.draftId ? { draftId: props.draftId } : {})}
                              {...(props.onOpenChanges
                                ? { onOpenChanges: props.onOpenChanges }
                                : {})}
                            />
                          ) : null}
                        </div>
                      </ThreadDetailsSection>
                    ) : null}

                    {density === "full" && !props.draftId && visible.servers ? (
                      <ThreadServersPanel
                        environmentId={props.environmentId}
                        threadId={props.threadId}
                      />
                    ) : null}

                    {density === "full" && !props.draftId && visible.automations ? (
                      <ThreadAutomationsPanel
                        environmentId={props.environmentId}
                        threadId={props.threadId}
                      />
                    ) : null}

                    {density === "full" &&
                    !props.draftId &&
                    (visible.lineage || visible.sideChats) ? (
                      <ThreadRelationshipsPanel
                        environmentId={props.environmentId}
                        threadId={props.threadId}
                        showLineage={visible.lineage}
                        showSideChats={visible.sideChats}
                      />
                    ) : null}

                    {visible.usage ? <ThreadDetailsUsage {...props.usage} /> : null}

                    {visible.context && props.usage.contextWindow ? (
                      <ThreadDetailsContext usage={props.usage.contextWindow} />
                    ) : null}

                    {/* Shown only when no section above has content, so an emptied card can be refilled. */}
                    <div className="p-2 group-has-[>section>:last-child:not(:empty)]/details-items:hidden">
                      <ThreadDetailsControl
                        size="xs"
                        variant="ghost"
                        part="row"
                        panel
                        onClick={(event) => {
                          const rect = event.currentTarget.getBoundingClientRect();
                          setMenuPosition({ x: rect.left, y: rect.bottom });
                        }}
                      >
                        <SlidersHorizontalIcon
                          className={THREAD_DETAILS_PANEL_ICON_CLASS}
                          aria-hidden
                        />
                        <span className={cn("ml-0.5", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
                          Choose what to show
                        </span>
                      </ThreadDetailsControl>
                    </div>
                  </div>
                </InspectorPanel>
              ) : null}
            </div>

            <Menu
              open={menuPosition !== null}
              onOpenChange={(open) => !open && setMenuPosition(null)}
            >
              <MenuPopup
                anchor={
                  menuPosition
                    ? {
                        getBoundingClientRect: () =>
                          new DOMRect(menuPosition.x, menuPosition.y, 0, 0),
                      }
                    : undefined
                }
                align="start"
                side="bottom"
              >
                <ThreadDetailsItemsMenuItems />
              </MenuPopup>
            </Menu>
          </>
        );
      }}
    </ThreadDetailsCard>
  );
}
