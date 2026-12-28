import { expect, it } from "vite-plus/test";

import { uiText } from "../../i18n";
import type { TaskProgressSnapshot } from "../../taskProgress";
import { nowPhrase, plainSummary, workKind } from "./taskPlainSummary";
import { endedTitle, isOver } from "./taskStateText";
import type { TrailActivity } from "./taskTrailModel";

const zh = (source: string, values?: Readonly<Record<string, unknown>>) =>
  uiText(source, values, "zh-CN");
let next = 0;
const activity = (
  kind: TrailActivity["kind"],
  extra: Partial<TrailActivity> = {},
): TrailActivity => ({
  id: `a${next++}`,
  kind,
  label: kind,
  status: "completed",
  ...extra,
});
const run = (command: string, extra: Partial<TrailActivity> = {}) =>
  activity("command", { command, ...extra });

it("sorts commands into looking, checking and everything else", () => {
  expect(workKind(run("rg signup src"))).toBe("lookup");
  expect(workKind(run("cat README.md", { path: "README.md" }))).toBe("read");
  for (const command of [
    "pnpm test",
    "pnpm exec vitest run a.test.ts",
    "rm -rf dist && pnpm build",
  ])
    expect(workKind(run(command))).toBe("check");
  for (const command of [
    "git add test.ts",
    "git checkout main",
    "mkdir build",
    "curl -sf http://x",
  ])
    expect(workKind(run(command))).toBe("command");
});

it("tells the work in plain words, without commands or file names", () => {
  const work = [
    ...["a.ts", "b.ts", "a.ts"].map((path) => activity("read", { path })),
    activity("search"),
    activity("write", { path: "a.ts" }),
    activity("write", { path: "b.ts" }),
    run("pnpm lint"),
    run("pnpm test"),
    run("git status"),
  ];
  expect(plainSummary(work, zh)).toBe(
    "看了 2 个文件 · 查找了 1 次 · 改了 2 个文件 · 跑了 2 次检查 · 其他操作 1 次",
  );
  expect(plainSummary([], zh)).toBe("");
});

it("mentions a failed check only when it was still failing at the end", () => {
  const failed = run("pnpm test", { status: "failed" });
  expect(plainSummary([failed, run("pnpm exec vitest run a.test.ts")], zh)).toBe("跑了 2 次检查");
  expect(plainSummary([run("pnpm lint"), failed], zh)).toBe("跑了 2 次检查（最后一次没通过）");
  expect(plainSummary([activity("delegate", { status: "failed" })], zh)).toBe(
    "派了 1 个子任务（1 个没成功）",
  );
});

it("names what is happening now from the latest kind of work", () => {
  const writes = ["a.ts", "b.ts", "c.ts"].map((path) => activity("write", { path }));
  expect(nowPhrase([activity("read", { path: "x" })], zh)).toBe("正在看资料");
  expect(nowPhrase(writes.slice(0, 1), zh)).toBe("正在改文件");
  expect(nowPhrase(writes, zh)).toBe("正在改 3 个文件");
  expect(nowPhrase([run("pnpm test")], zh)).toBe("正在跑检查");
  expect(nowPhrase([run("curl -sf http://x")], zh)).toBe("正在执行操作");
  expect(nowPhrase([], zh)).toBe("");
});

it("says how a turn ended without claiming the work was checked", () => {
  const ended = (state: TaskProgressSnapshot["state"], completed: number) => {
    const progress: TaskProgressSnapshot = {
      steps: [],
      completed,
      total: 4,
      remaining: 4 - completed,
      state,
      stale: false,
    };
    return endedTitle(progress, undefined, zh);
  };
  expect(ended("incomplete", 2)).toBe("已结束，还有 2 步没打勾");
  expect(ended("stopped", 1)).toBe("已停止，还有 3 步没打勾");
  expect(ended("stopped", 4)).toBe("已停止");
  expect(ended("failed", 3)).toBe("出错停下了，还有 1 步没打勾");
  expect(ended("complete", 4)).toBe("4 步都打勾了");
  expect(["complete", "incomplete", "stopped"].map((s) => isOver(s as never))).toEqual([
    true,
    true,
    true,
  ]);
  expect(["running", "failed", "waiting", "queued"].some((s) => isOver(s as never))).toBe(false);
});

it("stops announcing a handoff once the last delegate settled", () => {
  expect(nowPhrase([activity("delegate")], zh)).toBe("正在思考");
  expect(nowPhrase([activity("delegate", { status: "running" })], zh)).toBe("正在派子任务");
});
