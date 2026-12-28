import { describe, expect, it, vi } from "vite-plus/test";
import { commands } from "vite-plus/test/browser";

import {
  DOT_REST,
  playSidebarBeat,
  settleSidebarMotion,
  stopSidebarMotion,
} from "./sidebarBeatMotion";

const root = document.createElement("div");
/** The two kinds of row as the sidebar draws them, marked on screen and working. */
function sidebar() {
  root.innerHTML = `
    <button data-workdesk-row="env:a" data-busy style="--visible-animation-state: running">
      <span data-workdesk-dots>${DOT_REST.map((rest) => `<i style="opacity:${rest}"></i>`).join("")}</span>
    </button>
    <button data-workdesk-assistant="bot-a" data-busy>
      <span data-workdesk-assistant-avatar style="--visible-animation-state: running">
        <span class="sidebar-assistant-avatar"><svg><path class="body"></path><g class="f"></g></svg></span>
      </span>
    </button>`;
  document.body.append(root);
  // A headless test frame holds no focus of its own.
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const row = root.querySelector<HTMLElement>("[data-workdesk-row]")!;
  const bot = root.querySelector<HTMLElement>("[data-workdesk-assistant]")!;
  return {
    row,
    bot,
    moving: () => root.getAnimations({ subtree: true }).length,
    [Symbol.dispose]() {
      stopSidebarMotion();
      root.remove();
      vi.restoreAllMocks();
    },
  };
}
const both = new Set(["row:env:a", "bot:bot-a"]);

describe("sidebar beat", () => {
  it("laps the dots once and glances once, then nothing is left moving", async () => {
    using view = sidebar();
    const { row, bot, moving } = view;
    expect(moving()).toBe(0);
    playSidebarBeat(both);
    const laps = row.getAnimations({ subtree: true });
    expect(laps).toHaveLength(8);
    expect(
      Math.max(...laps.map((animation) => Number(animation.effect!.getComputedTiming().endTime))),
    ).toBeCloseTo(1066.67);
    const glances = bot.getAnimations({ subtree: true });
    expect(glances).toHaveLength(2);
    expect(glances[0]!.effect!.getComputedTiming().endTime).toBe(600);
    const changed = [...laps, ...glances].flatMap((animation) =>
      (animation.effect as KeyframeEffect)
        .getKeyframes()
        .flatMap((frame) => Object.keys(frame))
        .filter((key) => !["offset", "computedOffset", "easing", "composite"].includes(key)),
    );
    expect(new Set(changed)).toEqual(new Set(["opacity", "transform"]));
    // The eyes move on a copy of their own, never inside the drawing that would lay out again.
    const eyes = bot.querySelector<SVGElement>("[data-beat-eyes]")!;
    expect(eyes.querySelector(".body")).toBeNull();
    expect(glances.map((animation) => (animation.effect as KeyframeEffect).target)).toContain(eyes);
    await Promise.all([...laps, ...glances].map((animation) => animation.finished));
    await vi.waitFor(() => expect(bot.querySelector("[data-beat-eyes]")).toBeNull());
    expect(bot.querySelector<SVGElement>(".f")!.style.visibility).toBe("");
    expect(moving()).toBe(0);
    expect(getComputedStyle(row).willChange).toBe("auto");
  });

  it.each(["unfocused", "hidden", "reduced", "scrolled away", "not working"])(
    "stays still when %s",
    async (reason) => {
      using view = sidebar();
      const { row, bot, moving } = view;
      if (reason === "unfocused") vi.spyOn(document, "hasFocus").mockReturnValue(false);
      if (reason === "hidden")
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      if (reason === "reduced")
        await commands.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
      if (reason === "scrolled away")
        for (const slot of [row, bot.firstElementChild as HTMLElement])
          slot.style.setProperty("--visible-animation-state", "paused");
      if (reason === "not working") for (const element of [row, bot]) delete element.dataset.busy;
      try {
        playSidebarBeat(both);
        expect(moving()).toBe(0);
      } finally {
        if (reason === "reduced") await commands.emulateMediaFeatures([]);
      }
    },
  );

  it("stops at once when the work stops or the window loses focus", () => {
    using view = sidebar();
    const { row, moving } = view;
    playSidebarBeat(both);
    delete row.dataset.busy;
    settleSidebarMotion();
    expect(moving()).toBe(2);
    window.dispatchEvent(new Event("blur"));
    expect(moving()).toBe(0);
  });
});
