import { createMemoryHistory } from "@tanstack/react-router";
import { NodeId, ProviderDriverKind, TurnItemId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { refreshTheme } from "~/hooks/useTheme";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import { getRouter } from "~/router";
import { applyThemePalette } from "~/themePalette";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";
import { testUiLocale } from "../../test/uiLocale";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// Shadow seams in the Stardust workbench. Two things used to read as grey bands that did not
// belong to the surface under them:
//  - the task-step card's shadow, cropped to the card's rectangle while it opened and only
//    appearing whole after the wipe settled;
//  - the scrim under the composer, painted with the composer-scoped --background (#1c1c1e in dark)
//    over a chat canvas that is #131219, so it showed up as a lighter patch.
// Checks read real pixels from a Chromium screenshot.

const SHOTS = import.meta.env.VITE_SHADOW_SHOTS as string | undefined;
type Appearance = "light" | "dark";

async function mountScenario(width: number, height: number) {
  await page.viewport(width, height);
  const thread = threadWithHistory("release", 8);
  const last = thread.items.findLast((item) => item.type === "assistant_message")!;
  const title = "v1.2.6 最终包重建（含 Windows 修复）";
  const child = threadWithHistory("windows-build", 1);
  const env = installFakeEnvironment([
    {
      ...thread,
      title: "星尘发布",
      runs: [
        ...thread.runs.slice(0, -1),
        { ...thread.runs.at(-1)!, status: "waiting", completedAt: null },
      ],
      items: [
        ...thread.items,
        ...Array.from({ length: 6 }, (_, index) => ({
          ...last,
          type: "file_search" as const,
          id: TurnItemId.make(`search-${index}`),
          ordinal: last.ordinal + index + 1,
          pattern: "*.tsx",
        })),
        {
          ...last,
          type: "subagent",
          id: TurnItemId.make("delegate"),
          subagentId: NodeId.make("windows-build"),
          origin: "app_owned",
          driver: ProviderDriverKind.make("codex"),
          providerInstanceId: thread.runs.at(-1)!.providerInstanceId,
          childThreadId: child.id,
          ordinal: last.ordinal + 7,
          status: "running",
          completedAt: null,
          startedAt: null,
          title,
          prompt: title,
          result: null,
        },
      ],
    },
    {
      ...child,
      title,
      providerSubagentOf: thread.id,
      runs: [{ ...child.runs[0]!, status: "running", completedAt: null }],
    },
  ]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "zh",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  startI18n();
  await whenLocaleReady();
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  const capsule = page.getByRole("button", { name: "在等子任务" });
  await expect.element(capsule).toBeVisible();
  return { env, app, capsule };
}

function setAppearance(appearance: Appearance) {
  document.documentElement.classList.toggle("dark", appearance === "dark");
  applyThemePalette("stardust", appearance);
}

const frames = (count: number) =>
  new Promise<void>((resolve) => {
    const tick = (left: number) =>
      left === 0 ? resolve() : requestAnimationFrame(() => tick(left - 1));
    tick(count);
  });

/** Pins every running transition at `ms`, so a screenshot shows the middle of the open wipe. */
function freezeAnimationsAt(ms: number) {
  for (const animation of document.getAnimations()) {
    const end = Number(animation.effect?.getComputedTiming().endTime ?? 0);
    animation.pause();
    animation.currentTime = Math.min(ms, end);
  }
}

interface Pixels {
  readonly width: number;
  readonly data: Uint8ClampedArray;
}
async function capture(name?: string): Promise<Pixels> {
  const base64 = await page.screenshot({ save: false, base64: true, animations: "allow" });
  const text = typeof base64 === "string" ? base64 : (base64 as { base64: string }).base64;
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  if (SHOTS && name) await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "allow" });
  return {
    width: bitmap.width,
    data: context.getImageData(0, 0, bitmap.width, bitmap.height).data,
  };
}
const lum = ({ width, data }: Pixels, x: number, y: number) => {
  const i = (Math.round(y) * width + Math.round(x)) * 4;
  return 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
};
const column = (pixels: Pixels, x: number, from: number, to: number) =>
  Array.from({ length: Math.round(to - from) }, (_, k) => lum(pixels, x, from + k));

const WIDTHS = [
  [1280, 800],
  [1024, 760],
] as const;
const APPEARANCES = ["light", "dark"] as const;

describe.each(WIDTHS)("composer scrim and step-card shadow at %i × %i", (width, height) => {
  it.each(APPEARANCES)("the composer scrim melts into the %s canvas", async (appearance) => {
    using _locale = testUiLocale("zh-CN");
    const { env, app } = await mountScenario(width, height);
    using _env = env;
    await using _app = app;
    using _theme = { [Symbol.dispose]: () => refreshTheme() };
    setAppearance(appearance);
    await frames(8);
    const dock = document.querySelector<HTMLElement>("[data-session-stats-dock]")!;
    const scrim = getComputedStyle(dock, "::before").backgroundImage;
    const canvas = getComputedStyle(document.documentElement).getPropertyValue("--background");
    // Same variable as the canvas, not the composer-scoped palette.
    const probe = document.createElement("i");
    probe.style.background = canvas.trim();
    document.body.append(probe);
    const [r, g, b] = getComputedStyle(probe)
      .backgroundColor.match(/\d+(\.\d+)?/g)!
      .map(Number);
    probe.remove();
    expect(scrim).toContain(`rgb(${r}, ${g}, ${b}) 100%`);

    const pixels = await capture(`composer-${appearance}-${width}`);
    const stack = document.querySelector("[data-chat-composer-stack]")!.getBoundingClientRect();
    const composer = document.querySelector("[data-chat-composer-form]")!.getBoundingClientRect();
    const x = composer.left - 20;
    const reference = lum(pixels, x, composer.top + 24);
    const band = column(pixels, x, composer.bottom - 30, Math.min(stack.bottom, height - 2));
    for (const value of band) expect(Math.abs(value - reference)).toBeLessThanOrEqual(3);
  });

  it.each(APPEARANCES)("the %s step card keeps a whole, smooth shadow", async (appearance) => {
    using _locale = testUiLocale("zh-CN");
    const { env, app, capsule } = await mountScenario(width, height);
    using _env = env;
    await using _app = app;
    using _theme = { [Symbol.dispose]: () => refreshTheme() };
    setAppearance(appearance);
    await frames(8);
    const panel = document.querySelector<HTMLElement>(".plan-panel")!;
    const clip = panel.querySelector<HTMLElement>(".plan-panel-clip")!;
    const composerTop = document
      .querySelector("[data-chat-composer-form]")!
      .getBoundingClientRect().top;
    const composerLeft = document
      .querySelector("[data-chat-composer-form]")!
      .getBoundingClientRect().left;
    const reference = lum(await capture(), composerLeft + 10, composerTop - 70);

    await capsule.click();
    // The wipe has to be running, or freezing it below would prove nothing.
    await vi.waitFor(() =>
      expect(
        document
          .getAnimations()
          .some((a) => a instanceof CSSTransition && a.transitionProperty === "grid-template-rows"),
      ).toBe(true),
    );
    // Middle of the wipe: the shadow must already be under the card, not appear after it settles.
    freezeAnimationsAt(200);
    await frames(2);
    const edge = clip.getBoundingClientRect();
    const midway = await capture(`stepcard-wipe-${appearance}-${width}`);
    const below = lum(midway, edge.left + 24, edge.bottom + 4);
    expect(Math.abs(below - reference)).toBeGreaterThanOrEqual(1.5);
    for (const animation of document.getAnimations()) animation.finish();

    // Settled: nothing between the card and the viewport crops the shadow, and it falls off
    // without a step.
    await vi.waitFor(() => {
      expect(Number.parseFloat(getComputedStyle(clip).overflowClipMargin) || 0).toBe(0);
      expect(getComputedStyle(panel, "::before").opacity).toBe("1");
    });
    for (
      let node = panel.parentElement;
      node && !node.hasAttribute("data-plan-capsule");
      node = node.parentElement
    ) {
      expect(getComputedStyle(node).overflow).toBe("visible");
    }
    await frames(4);
    const settled = await capture(`stepcard-open-${appearance}-${width}`);
    const body = panel.querySelector(".plan-panel-body")!.getBoundingClientRect();
    const ramp = column(
      settled,
      body.left + 24,
      body.bottom + 4,
      Math.min(body.bottom + 40, composerTop - 4),
    );
    for (let k = 1; k < ramp.length; k++) {
      // Luminance is a weighted sum of 8-bit channels, so two levels apart can read 2.00000000001.
      expect(Math.abs(ramp[k]! - ramp[k - 1]!)).toBeLessThanOrEqual(2.001);
    }
    // The tail ends on the canvas.
    expect(Math.abs(ramp.at(-1)! - reference)).toBeLessThanOrEqual(4);
  });
});
