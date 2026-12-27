import "~/index.css";

import { expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../test/render";
import { usePanelPresence } from "./panelAnimations";
import { PreviewPanelShell } from "./components/preview/PreviewPanelShell";

it("retains the last committed open panel without render loops for fresh values", async () => {
  const renders = vi.fn();
  function Probe({
    open,
    scope,
    label,
    animated = true,
  }: {
    open: boolean;
    scope: string;
    label: string;
    animated?: boolean;
  }) {
    const result = usePanelPresence(open, { label }, animated, scope, 200);
    renders(result.present, result.value?.label ?? null);
    return null;
  }
  await using screen = await render(<Probe open scope="a" label="first" />, { router: false });
  using _timers = fakeTimers();
  expect(renders.mock.calls).toEqual([[true, "first"]]);
  await screen.rerender(<Probe open scope="a" label="updated" />);
  expect(renders.mock.lastCall).toEqual([true, "updated"]);
  // N retains the committed value with one bounded state update.
  expect(renders.mock.calls.length).toBeLessThanOrEqual(3);
  await screen.rerender(<Probe open={false} scope="a" label="uncommitted-close" />);
  expect(renders.mock.lastCall).toEqual([true, "updated"]);
  await act(() => {
    vi.advanceTimersByTime(200);
  });
  expect(renders.mock.lastCall).toEqual([false, null]);
  await screen.rerender(<Probe open scope="b" label="second" />);
  expect(renders.mock.lastCall).toEqual([true, "second"]);
  await screen.rerender(<Probe open={false} scope="a" label="other-scope" />);
  expect(renders.mock.lastCall).toEqual([false, null]);
  await screen.rerender(<Probe open scope="a" label="reopened" />);
  await screen.rerender(<Probe open={false} scope="a" label="closed" animated={false} />);
  expect(renders.mock.lastCall).toEqual([false, null]);
});

it("resizes the chat once per toggle and reverses the drawer's transform from where it is", async () => {
  function Drawer({ open }: { open: boolean }) {
    return (
      <div
        data-panel-animations="true"
        style={
          {
            display: "flex",
            overflow: "hidden",
            width: 1000,
            height: 140,
            "--panel-animation-duration": "1s",
          } as React.CSSProperties
        }
      >
        <main data-chat-probe="" style={{ flex: 1, minWidth: 0 }}>
          Chat
        </main>
        <PreviewPanelShell mode="inline" open={open} defaultWidth={400}>
          Drawer
        </PreviewPanelShell>
      </div>
    );
  }
  await using screen = await render(<Drawer open={false} />, { router: false });
  const chat = screen.container.querySelector<HTMLElement>("[data-chat-probe]")!;
  const drawer = screen.container.querySelector<HTMLElement>("[data-inline-panel-motion]")!;
  const transition = () =>
    drawer
      .getAnimations()
      .find(
        (animation): animation is CSSTransition =>
          animation instanceof CSSTransition && animation.transitionProperty === "translate",
      );

  await screen.rerender(<Drawer open />);
  const panelWidth = drawer.getBoundingClientRect().width;
  const opening = transition();
  expect(opening).toBeDefined();
  opening!.pause();
  opening!.currentTime = 120;
  const openingLeft = drawer.getBoundingClientRect().left;
  expect(openingLeft).toBeLessThan(1000 + chat.getBoundingClientRect().left);
  // The room is taken at once, so the chat re-wraps a single time.
  expect(chat.clientWidth).toBe(1000 - panelWidth);

  await screen.rerender(<Drawer open={false} />);
  const closing = transition();
  expect(closing).toBeDefined();
  expect(closing).not.toBe(opening);
  expect(Math.abs(drawer.getBoundingClientRect().left - openingLeft)).toBeLessThan(15);
  expect(chat.clientWidth).toBe(1000);
  expect(drawer.closest<HTMLElement>("[data-preview-panel-mode]")!.inert).toBe(true);
  closing!.finish();

  await screen.rerender(<Drawer open />);
  const reopened = transition();
  expect(reopened).toBeDefined();
  expect(chat.clientWidth).toBe(1000 - panelWidth);
  await act(async () => {
    reopened!.finish();
    await reopened!.finished;
  });
  expect(chat.clientWidth).toBe(1000 - panelWidth);
});
