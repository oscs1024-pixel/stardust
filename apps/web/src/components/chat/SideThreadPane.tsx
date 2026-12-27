import { useAtomValue } from "@effect/atom-react";
import { stardustDisplayText } from "@t3tools/shared/stardustDisplayText";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { sideThreadKindOf } from "@t3tools/client-runtime/side-thread";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import { useUiText } from "~/i18n/useUiText";
import { Trash2Icon, XIcon } from "~/components/stardust-icons";
import { useContext, useEffect, useState } from "react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { ComposerHandleContext } from "../../composerHandleContext";
import { useClientSettings } from "../../hooks/useSettings";
import { releaseComposerDraftUploads } from "../../lib/composerDraftUploads";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { readLocalApi } from "../../localApi";
import {
  hostRightPanel,
  rightPanelHostRef,
  selectThreadRightPanelState,
  type ThreadSurface,
  useRightPanelStore,
} from "../../rightPanelStore";
import {
  useQuietThreadProjection,
  useQuietThreadShell,
  useThreadError,
  useThreadStatus,
} from "../../state/entities";
import { environmentUnreachableAtom } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { useEnvironmentShellStatus } from "../../state/shell";
import { threadEnvironment, useEnvironmentThread } from "../../state/threads";
import {
  isThreadRouteSnapshotAuthoritative,
  resolveThreadRouteRenderState,
} from "../../threadRoutes";
import { useOpenThreadFamily } from "../ThreadRouteView";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatView from "../ChatView";
import { Button } from "../ui/button";
import { InlinePanelOpeningContext } from "../preview/PreviewPanelShell";
import { toastManager } from "../ui/toast";
import { BackgroundThreadContext } from "./backgroundThread";
import { closeThreadFindIn } from "./threadFindStore";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { uiText } from "../../i18n";

/**
 * A side chat or a subagent as a tab: the thread's own chat, which decides its bottom, the
 * composer or the read-only bar, as it does on the main screen. The tab names it and closes it,
 * so only a side chat, which has actions of its own, gets a header.
 */
interface SideThreadPaneProps {
  /** The thread whose panel shows the tab. */
  readonly parentRef: ScopedThreadRef;
  readonly surface: ThreadSurface;
  readonly parentPanel: SideChatParentPanel;
  readonly onClose: () => void;
}

export default function SideThreadPane(props: SideThreadPaneProps) {
  const opening = useContext(InlinePanelOpeningContext);
  const { parentRef, surface } = props;
  const target = scopeThreadRef(parentRef.environmentId, surface.threadId);
  const detail = useQuietThreadProjection(target);
  const shell = useQuietThreadShell(target);
  const [shown, setShown] = useState(surface);
  const switching = shown.id !== surface.id;
  const stillOpen = useRightPanelStore(
    (state) =>
      switching &&
      selectThreadRightPanelState(state.byThreadKey, parentRef).surfaces.some(
        (tab) => tab.id === shown.id,
      ),
  );
  // Reuse the embedded timeline, just like the main chat. Only keep a still-open
  // sibling painted during a cold read. It must not accept edits for the new tab.
  const incoming = stillOpen ? target : null;
  const previous = useQuietThreadShell(
    stillOpen ? scopeThreadRef(parentRef.environmentId, shown.threadId) : null,
  );
  const error = useThreadError(incoming);
  const status = useThreadStatus(incoming);
  const offline = useAtomValue(environmentUnreachableAtom(incoming?.environmentId ?? null));
  // An unlisted thread needs SideThreadBody to open its family. For a listed
  // sibling, wait for the actual read instead of expiring into an empty list.
  const pending = Boolean(
    stillOpen &&
    previous &&
    previous.deletedAt == null &&
    shell &&
    shell.deletedAt == null &&
    !detail &&
    !offline &&
    !error &&
    status !== "live" &&
    status !== "deleted",
  );
  const displayed = pending ? shown : surface;
  if (switching && !pending) setShown(surface);
  const displayedShell = pending ? previous : shell;
  // The tab strip already paints the thread title. Lay out the task under it
  // while the panel docks, so a blank surface is not mounted for the first
  // frame after docking. A separate side chat still waits for its own editor.
  const sideChat = sideThreadKindOf(displayedShell) === "side-chat";
  return (
    <div
      data-side-chat-pane={displayed.threadId}
      data-testid="side-thread-pane"
      inert={pending || opening}
      aria-busy={opening || pending || undefined}
      className="flex h-full min-h-0 flex-col"
    >
      {opening && sideChat ? null : (
        <SideThreadBody
          {...props}
          key={sideChat ? displayed.id : "subagent"}
          surface={displayed}
        />
      )}
    </div>
  );
}

function SideThreadBody(props: SideThreadPaneProps) {
  const { parentRef, surface } = props;
  const { threadId } = surface;
  const text = useUiText();
  const threadRef = scopeThreadRef(parentRef.environmentId, threadId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the parent panel as host in the panel store, and closes this side chat's find with its pane
  useEffect(() => {
    const ref = scopeThreadRef(parentRef.environmentId, threadId);
    const unhost = hostRightPanel(ref, parentRef);
    return () => {
      unhost();
      // Crossing the sheet breakpoint remounts the pane in the same commit, which re-hosts it.
      queueMicrotask(() => {
        if (rightPanelHostRef(ref) === ref) closeThreadFindIn(scopedThreadKey(ref));
      });
    };
  }, [parentRef, threadId]);
  const shell = useQuietThreadShell(threadRef);
  const bootstrapComplete = isThreadRouteSnapshotAuthoritative(
    useEnvironmentShellStatus(parentRef.environmentId),
  );
  // The shell can leave an idle subagent out, so its own detail says whether it still exists.
  const unlistedDetail = useEnvironmentThread(
    shell === null ? parentRef.environmentId : null,
    shell === null ? threadId : null,
  );
  useOpenThreadFamily(threadRef, bootstrapComplete && shell === null);
  const renderState = resolveThreadRouteRenderState({
    bootstrapComplete,
    serverThreadExists: shell !== null,
    serverThreadDeleted: shell?.deletedAt != null,
    unlistedThreadDetail: unlistedDetail,
    draftThreadExists: false,
  });
  const projection = useQuietThreadProjection(threadRef)?.projection;
  const thread = shell ?? projection?.thread ?? null;
  // A tab opens for side chats and subagents only, so an unloaded one is still one of them.
  const kind = sideThreadKindOf(thread) ?? "subagent";
  const isSideChat = kind === "side-chat";
  const canOperate = useEnvironmentScope(parentRef.environmentId, AuthOrchestrationOperateScope);
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const confirmThreadDelete = useClientSettings((settings) => settings.confirmThreadDelete);
  const [deleting, setDeleting] = useState(false);
  // Closing an unused side chat deletes it, which would leave the link unreadable.
  const canAddToChat = shell !== null && shell.latestUserMessageAt !== null;
  const addToChat = () => {
    if (!canAddToChat) return;
    useComposerDraftStore
      .getState()
      .addThreadContexts(parentRef, [threadContextRecord(threadRef, shell.title)], {
        insertAtCaret: false,
      });
  };

  const deleteSideChat = async () => {
    if (!canOperate || shell === null || deleting) return;
    if (confirmThreadDelete) {
      const api = readLocalApi();
      if (!api) return;
      const confirmed = await settlePromise(() =>
        api.dialogs.confirm(
          [
            text('Delete side chat "{title}"?', { title: stardustDisplayText(shell.title) }),
            text("This permanently clears its conversation history."),
          ].join("\n"),
          { variant: "destructive", confirmLabel: uiText("Delete side chat") },
        ),
      );
      if (confirmed._tag === "Failure" || !confirmed.value) return;
    }
    setDeleting(true);
    const result = await deleteThread({
      environmentId: parentRef.environmentId,
      input: { threadId },
    });
    setDeleting(false);
    if (result._tag === "Success") {
      releaseComposerDraftUploads(threadRef);
      useComposerDraftStore.getState().clearDraftThread(threadRef);
      useRightPanelStore.getState().closeSurface(parentRef, surface.id);
    } else if (!isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: text("Could not delete the side chat"),
        ...(error instanceof Error ? { description: error.message } : {}),
      });
    }
  };

  const title =
    isSideChat && (thread === null || thread.title === "Side chat")
      ? text("Side chat")
      : thread === null
        ? text("Subagent")
        : isSideChat
          ? stardustDisplayText(thread.title)
          : stardustDisplayText(formatSubagentDisplayTitle(thread.title));

  return (
    <>
      {isSideChat ? (
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border pr-1 pl-3">
          <h2 className="min-w-0 flex-1 truncate text-xs font-medium">{title}</h2>
          <SharedTooltipTrigger
            render={
              <Button
                variant="ghost"
                size="xs"
                aria-disabled={!canAddToChat || undefined}
                onClick={addToChat}
              >
                {text("Add to chat")}
              </Button>
            }
            label={
              canAddToChat
                ? text("Adds this side chat to the main thread's next message.")
                : text("Available after the first message.")
            }
            side="bottom"
          />
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={text("Delete side chat")}
            disabled={!canOperate || shell === null || deleting}
            onClick={() => void deleteSideChat()}
          >
            <Trash2Icon />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={text("Close side chat")}
            onClick={props.onClose}
          >
            <XIcon />
          </Button>
        </div>
      ) : null}
      {renderState === "missing" ? (
        <p className="p-3 text-xs text-muted-foreground">
          {isSideChat
            ? text("This side chat was deleted.")
            : text("This thread is no longer available.")}
        </p>
      ) : renderState === "loading" && thread === null ? null : (
        <BackgroundThreadContext value>
          <ComposerHandleContext value={null}>
            <ChatView
              environmentId={parentRef.environmentId}
              threadId={threadId}
              routeKind="server"
              embedded={props.parentPanel}
            />
          </ComposerHandleContext>
        </BackgroundThreadContext>
      )}
    </>
  );
}
