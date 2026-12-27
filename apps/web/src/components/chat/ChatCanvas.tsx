import type { ThreadDetailsCardSize } from "./threadDetailsCardLayout";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
} from "react";
import { useStore } from "zustand";
import { ChatCanvasContext } from "./ChatCanvasContext";
import type { ChatCanvasPreview } from "./chatCanvasLayout";
import {
  resolveChatCanvasModel,
  selectCanvasMeasurements,
  type ChatCanvasMeasurements,
  type ChatCanvasStore,
} from "./canvasStore";
import { selectThreadPanelOpen, useRightPanelStore } from "../../rightPanelStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { panelSlideDuration } from "../../panelAnimations";
import { observeResize } from "../../lib/observeResize";
import type { ScopedThreadRef } from "@t3tools/contracts";

// Decide inspector placement once for the destination width. The flex slots still move
// continuously. Without this, the inspector can start a second slide mid-transition.
function settledDeskWidth(canvas: HTMLElement, width: number): number {
  const column = canvas.closest("[data-chat-column]");
  const desk = column?.parentElement;
  if (!desk?.hasAttribute("data-desk-window")) return width;
  const shell = desk.closest<HTMLElement>('[data-panel-animations="true"]');
  if (!shell || shell.hasAttribute("data-sidebar-drag-state")) return width;
  const gap = shell.querySelector<HTMLElement>(
    ':scope > [data-slot="sidebar"][data-side="left"] > [data-slot="sidebar-gap"]',
  );
  let result = width;
  if (gap && gap.getClientRects().length > 0) {
    const target =
      shell.dataset.sidebarState === "expanded"
        ? Number.parseFloat(shell.style.getPropertyValue("--sidebar-width"))
        : 0;
    if (Number.isFinite(target)) result += gap.getBoundingClientRect().width - target;
  }
  return Math.max(0, Math.round(result));
}

export function ChatCanvas({
  store,
  threadRef,
  preview,
  composerOverlayElement,
  detailsCardTopInset = 0,
  detailsCardSize = null,
  detailsCardSuppressed = false,
  rightPanelOpen,
  children,
  ...props
}: Omit<ComponentProps<"div">, "className" | "style" | "ref"> & {
  store: ChatCanvasStore;
  /** Beside the canvas, so it decides which remembered width the first layout uses. */
  rightPanelOpen: boolean;
  /** The thread whose details card sits on the canvas; other threads' measurements are stale. */
  threadRef: ScopedThreadRef | null;
  /** The thread's mini player while it renders on this canvas. */
  preview: ChatCanvasPreview | null;
  composerOverlayElement: HTMLElement | null;
  detailsCardTopInset?: number;
  /** The details card's width and edge gap when not the default (the workbench's light card). */
  detailsCardSize?: ThreadDetailsCardSize | null;
  /** The workbench's right card has nothing to show: its width goes back to the conversation. */
  detailsCardSuppressed?: boolean;
}) {
  const elementRef = useRef<HTMLDivElement | null>(null);
  const widthProbeRef = useRef<HTMLDivElement | null>(null);
  const htmlPreviewWidthProbeRef = useRef<HTMLDivElement | null>(null);
  const [timelineElement, registerTimeline] = useState<HTMLElement | null>(null);
  const measurements = useStore(store, (state) => selectCanvasMeasurements(state, rightPanelOpen));
  const detailsCardMeasurement = useStore(store, (state) => state.detailsCardMeasurement);
  const docked = detailsCardSize?.gap === 0 && !preview;
  const publishMeasurements = useStableCallback((next: ChatCanvasMeasurements) => {
    store.getState().setMeasurements(next, rightPanelOpen);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes canvas, find bar and timeline resizes and writes the measurements to the canvas store
  useLayoutEffect(() => {
    const element = elementRef.current;
    const probe = widthProbeRef.current;
    const htmlPreviewProbe = htmlPreviewWidthProbeRef.current;
    if (!element || !probe || !htmlPreviewProbe) return;
    const findBar =
      detailsCardTopInset > 0 ? element.querySelector<HTMLElement>("[data-thread-find-bar]") : null;
    const measure = () => {
      const canvasBounds = element.getBoundingClientRect();
      const width = docked ? settledDeskWidth(element, canvasBounds.width) : element.clientWidth;
      const findBarBounds = findBar?.getBoundingClientRect();
      const styles = getComputedStyle(probe);
      // Hiding the scrollbar under the inspector changes the gutter a frame later.
      // This correction belongs to the scrollport alone, never the whole transcript.
      const timelineGutter = timelineElement
        ? (timelineElement.offsetWidth - timelineElement.clientWidth) / 2
        : 0;
      timelineElement?.style.setProperty("--chat-timeline-gutter", `${timelineGutter}px`);
      publishMeasurements({
        findBar:
          detailsCardTopInset > 0
            ? {
                left: findBarBounds ? findBarBounds.left - canvasBounds.left : 0,
                right: findBarBounds ? findBarBounds.right - canvasBounds.left : 0,
                bottom: findBarBounds ? findBarBounds.bottom - canvasBounds.top : 0,
              }
            : null,
        width,
        narrowestWidth: width,
        height: element.clientHeight,
        padding: Number.parseFloat(styles.paddingLeft),
        maxChatWidth: Number.parseFloat(styles.width),
        maxHtmlPreviewWidth: Number.parseFloat(getComputedStyle(htmlPreviewProbe).width),
        minChatWidth: Number.parseFloat(styles.minWidth),
        composerHeight: composerOverlayElement?.getBoundingClientRect().height ?? 0,
        timelineGutter,
      });
    };
    measure();
    const observed: Element[] = [element, probe, htmlPreviewProbe];
    if (findBar) observed.push(findBar);
    if (composerOverlayElement) observed.push(composerOverlayElement);
    if (timelineElement) observed.push(timelineElement);
    const stop = observeResize(observed, measure);
    if (!docked) return stop;
    // On a window resize the desk breakpoint can change before ResizeObserver
    // runs. Publish its new inset before the timeline measures wrapped rows.
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
      stop();
    };
  }, [publishMeasurements, composerOverlayElement, timelineElement, detailsCardTopInset, docked]);
  const detailsCardInlineOpen = useRightPanelStore((state) =>
    threadRef === null || detailsCardSuppressed
      ? false
      : selectThreadPanelOpen(state.threadPanelVisibilityByThreadKey, threadRef, "inline"),
  );
  const measureDetailsCard = store.getState().measureDetailsCard;
  const { model, context } = useMemo(() => {
    const model = resolveChatCanvasModel({
      measurements,
      detailsCardMeasurement,
      threadRef,
      preview,
      detailsCardInlineOpen,
      detailsCardSize,
    });
    return {
      model,
      context: {
        container: model.container,
        lane: model.lane,
        layout: model.layout,
        previewKey: preview?.key ?? null,
        registerTimeline,
        measureDetailsCard,
        detailsCardTopInset: model.detailsCardTopInset,
        preferredDetailsCard: model.preferredDetailsCard,
        detailsCardPlacement: model.detailsCardPlacement,
      },
    };
  }, [
    measurements,
    detailsCardMeasurement,
    threadRef,
    preview,
    detailsCardInlineOpen,
    detailsCardSize,
    measureDetailsCard,
  ]);
  const { layout } = context;
  const lastLane = useRef<{
    width: number;
    centerFromRight: number;
    /** Where the lanes' centre and the canvas's right edge sit on screen. */
    center: number;
    right: number;
    sidebar: string | undefined;
    thread: string | undefined;
    panel: boolean;
  } | null>(null);
  const slides = useRef<{
    delta: number;
    edge: number;
    panel: boolean;
    animations: Animation[];
  } | null>(null);
  const width = measurements.width;
  const centerFromRight = (width - layout.chat.insetStart + layout.chat.insetEnd) / 2;
  const thread = threadRef?.threadId;
  // The sidebar and the right panel change the column in one step. Everything that moved is then
  // carried from its old place by paint-only animations, so no text re-wraps along the way.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- move the painted lanes only, leaving scroll and editor geometry at the final width
  useLayoutEffect(() => {
    const canvas = elementRef.current;
    const shell = canvas?.closest<HTMLElement>("[data-panel-animations]");
    const column = canvas?.closest<HTMLElement>("[data-chat-column]");
    const running = slides.current;
    slides.current = null;
    const progress = running?.animations[0]?.effect?.getComputedTiming().progress ?? 0;
    for (const animation of running?.animations ?? []) animation.cancel();
    if (!canvas) return;
    // Read after cancelling: these are the settled positions of this layout.
    const right = canvas.getBoundingClientRect().right;
    const stack = canvas.querySelector("[data-chat-composer-stack]")?.getBoundingClientRect();
    const center = stack?.width ? stack.left + stack.width / 2 : right - centerFromRight;
    const previous = lastLane.current;
    const sidebar = shell?.dataset.sidebarState;
    lastLane.current = {
      width,
      centerFromRight,
      center,
      right,
      sidebar,
      thread,
      panel: rightPanelOpen,
    };
    if (
      !shell ||
      !previous?.width ||
      !width ||
      previous.thread !== thread ||
      shell.dataset.panelAnimations !== "true" ||
      shell.hasAttribute("data-sidebar-drag-state") ||
      !window.matchMedia("(min-width: 48rem) and (prefers-reduced-motion: no-preference)").matches
    )
      return;
    const panel = previous.panel !== rightPanelOpen || running?.panel === true;
    if (
      !panel &&
      (!docked ||
        !canvas.closest("[data-desk-window]") ||
        (previous.sidebar === sidebar && previous.width !== width))
    )
      return;
    const remainder = running ? 1 - progress : 0;
    let delta =
      (panel ? previous.center - center : centerFromRight - previous.centerFromRight) +
      remainder * (running?.delta ?? 0);
    // Closing, the lines are already longer than the old column: start no further left than the
    // column's own edge. Their far ends are under the leaving panel; their beginnings stay whole.
    if (panel && delta < 0 && stack?.width)
      delta = Math.max(delta, Math.min(0, canvas.getBoundingClientRect().left + 8 - stack.left));
    const edge = panel ? previous.right - right + remainder * (running?.edge ?? 0) : 0;
    if (Math.abs(delta) < 0.5 && Math.abs(edge) < 0.5) return;
    const setting = Number.parseFloat(shell.style.getPropertyValue("--panel-animation-duration"));
    if (!(setting > 0)) return;
    const timing = {
      duration: panel ? panelSlideDuration(setting) : setting,
      easing: "cubic-bezier(0.32, 0.72, 0, 1)",
    };
    const slide = (element: Element, from: number) =>
      element.animate([{ translate: `${from}px 0` }, { translate: "0px 0" }], timing);
    const animations: Animation[] = [];
    for (const lane of canvas.querySelectorAll<HTMLElement>(
      ".messages-timeline-scroll, .chat-composer-lane, .chat-scroll-to-bottom, .chat-banner-lane",
    )) {
      if (lane.closest("[data-chat-canvas]") !== canvas) continue;
      // The composer follows the actual available width rather than jumping to its new size.
      if (panel && lane.classList.contains("chat-composer-lane")) continue;
      animations.push(slide(lane, delta));
    }
    if (Math.abs(edge) >= 0.5) {
      // Controls at the column's right edge, and the sheet painted under the conversation.
      for (const control of column?.querySelectorAll(
        "[data-chat-header] [data-workspace-titlebar-controls]",
      ) ?? [])
        animations.push(slide(control, edge));
    }
    const first = animations[0];
    if (!first) return;
    slides.current = { delta, edge, panel, animations };
    first.onfinish = () => {
      if (slides.current?.animations !== animations) return;
      slides.current = null;
    };
  }, [width, centerFromRight, thread, docked, rightPanelOpen]);
  const htmlPreviewLane =
    layout.htmlPreview.width > layout.chat.width
      ? {
          "--html-preview-lane-offset": `${layout.htmlPreview.left - layout.chat.left}px`,
          "--html-preview-lane-width": `${layout.htmlPreview.width}px`,
        }
      : null;
  return (
    <ChatCanvasContext value={context}>
      <div
        {...props}
        ref={elementRef}
        data-chat-canvas
        data-preview-overlaps-chat={layout.overlapsChat || undefined}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col"
        style={
          {
            // Lite glass fades the timeline out above whatever the composer overlay takes.
            "--chat-composer-height": `${measurements.composerHeight}px`,
            "--chat-lane-inset-start": `${layout.chat.insetStart}px`,
            "--chat-lane-inset-end": `${layout.chat.insetEnd}px`,
            ...(model.bannerMaxWidth === null
              ? {}
              : { "--chat-banner-max-width": `${model.bannerMaxWidth}px` }),
            ...(detailsCardSize && model.detailsCardPlacement
              ? {
                  "--workdesk-inline-card-clearance": `${model.detailsCardPlacement.width + model.detailsCardPlacement.right + detailsCardSize.gap}px`,
                }
              : {}),
            ...htmlPreviewLane,
          } as CSSProperties
        }
      >
        <div
          ref={widthProbeRef}
          aria-hidden
          className="pointer-events-none invisible absolute h-0 w-(--chat-content-max-width) min-w-[40rem] box-content ps-3 sm:ps-12"
        />
        <div
          ref={htmlPreviewWidthProbeRef}
          aria-hidden
          className="pointer-events-none invisible absolute h-0 w-(--html-preview-max-width)"
        />
        {children}
      </div>
    </ChatCanvasContext>
  );
}
