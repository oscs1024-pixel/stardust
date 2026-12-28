import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { sampleOrgSnapshot } from "../organization/orgFixtures";
import { assistantsBehind } from "./assistantMascotState";
import { BEAT_MS, createBeat, createProgressReader } from "./progressBeat";
import type { WorkThread } from "./workdeskLogic";

function thread(
  id: string,
  itemCount: number,
  patch: Partial<WorkThread> = {},
): WorkThread & { readonly itemCount: number } {
  return {
    environmentId: "env",
    id,
    itemCount,
    deletedAt: null,
    archivedAt: null,
    pendingBackgroundTasks: [],
    lineage: { relationshipToParent: null, parentThreadId: null },
    ...patch,
  } as unknown as WorkThread & { readonly itemCount: number };
}
const live = new Set(["env"]);
const none = new Set<string>();

describe("real progress", () => {
  it("does not count the first load", () => {
    const read = createProgressReader();
    expect(read([], live).size).toBe(0);
    expect(read([thread("a", 12)], live).size).toBe(0);
  });

  it("counts a new step and ignores resends of the same content", () => {
    const read = createProgressReader();
    read([thread("a", 1), thread("b", 4)], live);
    expect([...read([thread("a", 2), thread("b", 4)], live)]).toEqual(["env:a"]);
    expect(
      read([thread("a", 2, { updatedAt: "2026-12-28T10:00:05Z" }), thread("b", 4)], live).size,
    ).toBe(0);
  });

  it("does not count what a reconnect catches up on", () => {
    const read = createProgressReader();
    read([thread("a", 1)], live);
    read([thread("a", 1)], none);
    expect(read([thread("a", 5)], none).size).toBe(0);
    expect(read([thread("a", 9)], live).size).toBe(0);
    expect([...read([thread("a", 10)], live)]).toEqual(["env:a"]);
  });

  it("does not count a rollback", () => {
    const read = createProgressReader();
    read([thread("a", 8)], live);
    expect(read([thread("a", 3)], live).size).toBe(0);
  });
});

describe("one beat for the whole sidebar", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("moves once for progress, and runs no timer without it", () => {
    const played: string[][] = [];
    const beat = createBeat((targets) => played.push([...targets]));
    beat.add([]);
    expect(vi.getTimerCount()).toBe(0);
    beat.add(["row:a"]);
    beat.add(["bot:b"]);
    vi.advanceTimersByTime(0);
    expect(played).toEqual([["row:a", "bot:b"]]);
    vi.advanceTimersByTime(60_000);
    expect(played).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gathers everything inside five seconds into one later move", () => {
    const played: string[][] = [];
    const beat = createBeat((targets) => played.push([...targets]));
    beat.add(["row:a"]);
    vi.advanceTimersByTime(0);
    for (let second = 1; second < 5; second += 1) {
      vi.advanceTimersByTime(1_000);
      beat.add(["row:a", `row:${second}`]);
    }
    expect(played).toHaveLength(1);
    vi.advanceTimersByTime(BEAT_MS - 4_000);
    expect(played[1]).toEqual(["row:a", "row:1", "row:2", "row:3", "row:4"]);
    vi.advanceTimersByTime(BEAT_MS * 3);
    expect(played).toHaveLength(2);
  });

  it("forgets what is waiting when disposed", () => {
    const played: string[][] = [];
    const beat = createBeat((targets) => played.push([...targets]));
    beat.add(["row:a"]);
    beat.dispose();
    vi.advanceTimersByTime(BEAT_MS);
    expect(played).toEqual([]);
  });
});

describe("which assistants moved", () => {
  const base = sampleOrgSnapshot(Date.parse("2026-12-09T10:00:00Z")).workItems[0]!;
  const owners = new Map([
    ["env:chief", "bot-chief"],
    ["env:worker", "bot-release"],
  ]);
  const running = { runtime: { status: "running" } as WorkThread["runtime"] };
  const item = {
    ...base,
    id: "item",
    botId: "bot-release",
    threadId: "worker",
    originThreadId: "chief",
    parentItemId: null,
    status: "running",
  } as typeof base;
  const moved = (threads: WorkThread[], keys: string[]) => [
    ...assistantsBehind({ duties: [], workItems: [item] }, threads, owners, new Set(keys)),
  ];

  it("is the worker and whoever handed it the work, while it is still busy", () => {
    const threads = [thread("chief", 1), thread("worker", 2, running)];
    expect(moved(threads, ["env:worker"])).toEqual(["bot-release", "bot-chief"]);
    expect(moved([thread("chief", 1), thread("worker", 2)], ["env:worker"])).toEqual([]);
    expect(moved(threads, [])).toEqual([]);
  });
});
