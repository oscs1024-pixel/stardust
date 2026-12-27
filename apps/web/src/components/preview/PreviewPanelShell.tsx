import { panelChanging } from "~/lib/documentSurface";
import { useGT } from "gt-react";
import {
  createContext,
  type CSSProperties,
  type FocusEvent,
  type MouseEventHandler,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type PreviewPanelInlineSize,
  usePreviewPanelInlineSize,
} from "~/hooks/usePreviewPanelInlineSize";
import { useStableCallback } from "~/hooks/useStableCallback";
import { RESIZABLE_WIDTH_PROPERTY } from "~/hooks/useResizableWidth";
import { canReturnFocusTo, workspaceAreaProps } from "../../lib/workspaceFocus";
import { cn } from "~/lib/utils";
import { usePanelAnimationSettings } from "../../panelAnimations";

import { RightPanelResizeHandle } from "./RightPanelResizeHandle";

export const InlinePanelOpeningContext = createContext(false);

export type PreviewPanelMode = "inline" | "sheet" | "sidebar" | "embedded";

interface PreviewPanelShellProps {
  workspaceArea?: boolean;
  workspaceFocusKey?: string;
  workspaceLabel?: string;
  mode: PreviewPanelMode;
  maximized?: boolean;
  inlineSize?: PreviewPanelInlineSize;
  open?: boolean;
  onDockChange?: (docked: boolean) => void;
  /** Use a distinct key per surface to keep remembered widths independent. */
  widthStorageKey?: string;
  defaultWidth?: number;
  onMouseDown?: MouseEventHandler<HTMLDivElement>;
  onMouseUp?: MouseEventHandler<HTMLDivElement>;
  children: ReactNode;
}

export function PreviewPanelShell(props: PreviewPanelShellProps) {
  if (props.inlineSize) {
    return <PreviewPanelShellFrame {...props} inlineSize={props.inlineSize} />;
  }

  return <ResizablePreviewPanelShell {...props} />;
}

function ResizablePreviewPanelShell(props: PreviewPanelShellProps) {
  const inlineSize = usePreviewPanelInlineSize({
    enabled: props.mode === "inline" && !props.maximized,
    widthStorageKey: props.widthStorageKey,
    defaultWidth: props.defaultWidth,
  });
  return <PreviewPanelShellFrame {...props} inlineSize={inlineSize} />;
}

// Prefers the element focus entered the panel from, falling back to the panel toggle.
function returnFocus(host: HTMLElement, origin: HTMLElement | null) {
  const { ownerDocument } = host;
  // focus() is a no-op on a disabled origin, so activeElement says whether it took.
  if (origin?.isConnected && !host.contains(origin) && canReturnFocusTo(origin)) {
    origin.focus({ preventScroll: true });
    if (ownerDocument.activeElement === origin) return true;
  }
  const toggle = ownerDocument.querySelector<HTMLButtonElement>("[data-right-panel-toggle]");
  toggle?.focus();
  return toggle !== null && ownerDocument.activeElement === toggle;
}

function PreviewPanelShellFrame(
  props: PreviewPanelShellProps & { inlineSize: PreviewPanelInlineSize },
) {
  const gt = useGT();
  const panelArea = workspaceAreaProps("panel", 4, props.workspaceLabel ?? gt("Workspace panel"));
  const isInline = props.mode === "inline";
  const collapsible = isInline && props.open !== undefined;
  const open = props.open ?? true;
  const maximized = props.maximized ?? false;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const returnedFocus = useRef(false);
  const focusOrigin = useRef<HTMLElement | null>(null);
  const lastBlurred = useRef<EventTarget | null>(null);
  const { width, handlers, observeRow } = props.inlineSize;
  const { active: animatePanel, durationMs } = usePanelAnimationSettings();
  const [docked, setDocked] = useState(open && !animatePanel);
  const occupiesSlot = maximized || (animatePanel ? docked : open);
  const commitDock = useStableCallback((next: boolean) => {
    setDocked(next);
    props.onDockChange?.(next);
  });
  // Keep the chat width stable during either direction. The timer covers interrupted or
  // skipped CSS transitions, including when Chromium backgrounds the workspace.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs the panel slot with its CSS transition
  useEffect(() => {
    if (!collapsible) return;
    if (!animatePanel || maximized) {
      commitDock(open);
      return;
    }
    if (open === docked) return;
    const fallback = window.setTimeout(() => commitDock(open), durationMs + 34);
    return () => window.clearTimeout(fallback);
  }, [animatePanel, collapsible, commitDock, docked, durationMs, maximized, open]);
  const attachHost = useStableCallback((host: HTMLDivElement) => {
    hostRef.current = host;
    const stopObservingRow = observeRow(host);
    return () => {
      hostRef.current = null;
      stopObservingRow();
    };
  });
  // React focus events, unlike a listener added in attachHost, also see content that focuses
  // itself while mounting (a terminal does, from a ref that attaches before the host's).
  // Focus moving within the panel, portalled menus included, first blurs an element of it.
  const rememberFocusOrigin = (event: FocusEvent<HTMLDivElement>) => {
    const from = event.relatedTarget;
    if (from === null || from === lastBlurred.current) return;
    focusOrigin.current = from instanceof HTMLElement ? from : null;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- on unmount, returns DOM focus to where it came from if removal dropped it on the body
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !collapsible) return;
    return () => {
      if (!host.contains(host.ownerDocument.activeElement) && !returnedFocus.current) return;
      const origin = focusOrigin.current;
      // Unmount moves the toggle; restore focus at its committed location if removal sent focus to body.
      queueMicrotask(() => {
        if (host.ownerDocument.activeElement === host.ownerDocument.body) {
          returnFocus(host, origin);
        }
      });
    };
  }, [collapsible, hostRef]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves focus out of the host and sets inert on it before a collapse paints
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const collapsed = collapsible && !open;
    if (!collapsed) returnedFocus.current = false;
    // Move focus before making its current owner inert, while the toggle is reachable.
    if (collapsed && host.contains(host.ownerDocument.activeElement)) {
      returnedFocus.current = returnFocus(host, focusOrigin.current);
    }
    // An origin belongs to one open; the next one records its own.
    if (collapsed) focusOrigin.current = null;
    host.toggleAttribute("inert", collapsed);
  }, [collapsible, open, hostRef]);
  const changing = collapsible && animatePanel && open !== docked && !maximized;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- conceal inline details only during docking
  useLayoutEffect(() => {
    if (changing) return panelChanging(hostRef.current?.parentElement);
  }, [changing, hostRef]);
  return (
    <div
      ref={attachHost}
      onFocus={rememberFocusOrigin}
      onBlur={(event) => {
        lastBlurred.current = event.target;
      }}
      {...(props.workspaceArea ? panelArea : {})}
      data-workspace-focus-key={props.workspaceFocusKey}
      data-workspace-unavailable={collapsible && !open ? "true" : undefined}
      onMouseDown={props.onMouseDown}
      onMouseUp={props.onMouseUp}
      className={cn(
        "relative flex h-full min-h-0 min-w-0 max-w-full flex-col self-stretch bg-background",
        isInline ? (maximized ? "flex-1" : "shrink-0") : "w-full",
        isInline && !collapsible && !maximized && "border-l border-border",
        collapsible && "bg-transparent",
        collapsible && !open && "pointer-events-none",
      )}
      style={
        isInline
          ? ({
              [RESIZABLE_WIDTH_PROPERTY]: `${width}px`,
              width: maximized
                ? "100%"
                : collapsible && !occupiesSlot
                  ? "0px"
                  : `var(${RESIZABLE_WIDTH_PROPERTY})`,
            } as CSSProperties)
          : undefined
      }
      data-dock-changing={
        changing ? "" : undefined
      }
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget && event.propertyName === "--desk-reveal")
          commitDock(open);
      }}
      data-preview-panel-mode={props.mode}
      data-preview-panel-maximized={maximized ? "true" : "false"}
    >
      {isInline && !maximized && (!collapsible || (open && occupiesSlot)) ? (
        <RightPanelResizeHandle handlers={handlers} />
      ) : null}
      {collapsible ? (
        <div
          onTransitionEnd={(event) => {
            if (event.target === event.currentTarget && event.propertyName === "translate") {
              commitDock(open);
            }
          }}
          data-inline-panel-motion={open ? "open" : "closed"}
          className={cn(
            "absolute inset-y-0 right-0 z-30 flex h-full min-h-0 min-w-0 flex-col overflow-clip bg-background",
            maximized ? "w-full" : "w-(--resizable-width) border-l border-border",
            open ? "translate-x-0" : "translate-x-[calc(100%+var(--inline-panel-frame-gap,0px))]",
            animatePanel &&
              !maximized &&
              "motion-safe:transition-[translate] motion-safe:duration-(--panel-animation-duration) motion-safe:ease-standard",
            animatePanel &&
              !maximized &&
              open &&
              "motion-safe:starting:translate-x-[calc(100%+var(--inline-panel-frame-gap,0px))]",
          )}
        >
          <InlinePanelOpeningContext value={open && !occupiesSlot}>
            {props.children}
          </InlinePanelOpeningContext>
        </div>
      ) : (
        <div className="flex h-full min-h-0 min-w-0 flex-col">{props.children}</div>
      )}
    </div>
  );
}
