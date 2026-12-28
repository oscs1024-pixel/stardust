import { createMemoryHistory } from "@tanstack/react-router";
import { MessageId, ProjectId, ScheduledTaskId, WS_METHODS } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import * as Stream from "effect/Stream";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import { useOrgSnapshotOverride } from "~/state/organization";
import { applyThemePalette } from "~/themePalette";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import { useWorkbenchMode } from "~/workbenchMode";
import {
  answerRpc,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  threadWithQuestion,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { testUiLocale } from "../../../test/uiLocale";
import { useOrcaBotStore } from "../orcaSidebar/orcaBotStore";
import { sampleOrgSnapshot } from "../organization/orgFixtures";
import { useWorkdeskStore } from "./workdeskStore";

vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);
vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const P_STAR = ProjectId.make("proj-stardust");
const P_MEDIA = ProjectId.make("proj-media");
const P_SITE = ProjectId.make("proj-site");
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function work(
  id: string,
  title: string,
  projectId: ProjectId,
  minutes: number,
  patch: Partial<FakeThread> = {},
): FakeThread {
  const base = threadWithHistory(id, 1);
  const at = minutesAgo(minutes);
  const stamp = DateTime.makeUnsafe(at);
  return {
    ...base,
    title,
    projectId,
    at,
    runs: base.runs.map((run) => ({
      ...run,
      requestedAt: stamp,
      startedAt: stamp,
      completedAt: stamp,
    })),
    ...patch,
  };
}

function scheduledTask(id: string, title: string, patch: Record<string, unknown>) {
  return {
    id,
    title,
    prompt: `${title}（示例）`,
    enabled: true,
    schedule: { type: "fixed_time", timeOfDay: "18:00" },
    projectId: P_STAR,
    threadId: null,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
    createdAt: minutesAgo(10_000),
    updatedAt: minutesAgo(600),
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
    ...patch,
  };
}

it("renders the attention-first sidebar and opens scheduled results from Automations", async () => {
  using _locale = testUiLocale("zh-CN");
  await page.viewport(1440, 900);
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.prepend(style);
  using _style = { [Symbol.dispose]: () => style.remove() };

  const chief = work("sidebar-chief", "星尘总管家", P_STAR, 1);
  const radarHistory = threadWithHistory("sidebar-radar", 1);
  const radar = work("sidebar-radar", "巡检与雷达", P_STAR, 12, {
    items: radarHistory.items.map((item) => {
      if (item.type === "user_message") return { ...item, text: "帮我看一下今天的服务和排程。" };
      if (item.type === "assistant_message")
        return {
          ...item,
          text: "今天巡检 3 项，全部正常。\n\n- 后台服务可以访问\n- 定时排程已跑完\n- 检查日志未发现新增错误",
        };
      return item;
    }),
    latestVisibleMessage: {
      id: MessageId.make("radar-latest"),
      role: "assistant",
      text: "今天巡检 3 项，全部正常",
      updatedAt: DateTime.makeUnsafe(minutesAgo(12)),
    },
  });
  const questionThread = threadWithQuestion("sidebar-approval", "选一个交付方向");
  const request = questionThread.runtimeRequests![0]!;
  const question = {
    ...questionThread,
    pendingRuntimeRequest: { id: request.id, kind: request.kind, createdAt: request.createdAt },
    title: "样稿评审",
    projectId: P_STAR,
    at: minutesAgo(2),
  };
  const scheduled = ScheduledTaskId.make("task-column");
  const activeWork = (id: string, title: string, minutes: number): FakeThread => {
    const thread = work(id, title, P_STAR, minutes, { status: "running" });
    return {
      ...thread,
      runs: thread.runs.map((run) => ({ ...run, status: "running", completedAt: null })),
    };
  };
  const mediaTitles = [
    "完善文章选题",
    "公众号",
    "读书笔记 · 第十期",
    "整理短片素材",
    "制作产品示例视频",
    "选题库整理与封面规范",
  ];
  const media = Array.from({ length: 33 }, (_, i) =>
    work(`media-${i}`, mediaTitles[i] ?? `历史选题 ${i + 1}`, P_MEDIA, (i + 2) * 1440),
  );
  const personal = Array.from({ length: 31 }, (_, i) =>
    work(`personal-${i}`, `工作台历史会话 ${i + 1}`, P_SITE, (i + 3) * 1440),
  );
  using _environment = installFakeEnvironment(
    [
      chief,
      radar,
      question,
      ...media,
      ...personal,
      work("sidebar-failed", "示例专栏 · 每日 18:00 资源汇总", P_MEDIA, 3, {
        status: "failed",
        scheduledTaskId: scheduled,
      }),
      activeWork("sidebar-running", "查卡顿：后台服务无响应", 4),
      activeWork("sidebar-running-2", "样稿评审 · 复核交付标准", 5),
      work("sidebar-child-1", "巡检后台 · 检查服务日志", P_STAR, 5, {
        providerSubagentOf: activeWork("sidebar-running", "", 4).id,
      }),
      work("sidebar-child-2", "巡检后台 · 核对排程", P_STAR, 5, {
        providerSubagentOf: activeWork("sidebar-running", "", 4).id,
      }),
      work("sidebar-result", "示例专栏 · 新一期", P_MEDIA, 7, {
        scheduledTaskId: scheduled,
        unseenScheduledResults: { count: 1, latestCompletedAt: minutesAgo(7) },
      }),
    ],
    {
      extraProjects: [
        { id: P_STAR, title: "星尘" },
        { id: P_MEDIA, title: "自媒体" },
        { id: P_SITE, title: "示例应用" },
      ],
      acceptCommands: true,
    },
  );
  using _tasks = answerRpc(WS_METHODS.scheduledTasksSubscribe, () =>
    Stream.make({ tasks: [scheduledTask("task-column", "示例专栏 · 每日", {})] }),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    language: "zh",
  });
  startI18n();
  await whenLocaleReady();
  const snapshot = sampleOrgSnapshot();
  useOrgSnapshotOverride.setState({
    snapshot: {
      ...snapshot,
      bots: snapshot.bots
        .filter((bot) => bot.isChief || bot.id === "bot-radar")
        .map((bot) => (bot.isChief ? bot : { ...bot, soul: "", memory: "" })),
      workItems: [],
      decisions: [],
      duties: [],
    },
  });
  useWorkbenchMode.getState().setMode("orca");
  useOrcaBotStore.getState().setActivePanel(null);
  useWorkdeskStore.setState({
    botThreads: {
      "bot-chief": { environmentId: ENVIRONMENT_ID, threadId: chief.id },
      "bot-radar": { environmentId: ENVIRONMENT_ID, threadId: radar.id },
    },
    expandedRows: {},
    onlyUnfinished: false,
    projectOpen: { [`${ENVIRONMENT_ID}:${P_SITE}`]: false },
    goalActive: false,
  });
  applyThemePalette("stardust", "light");
  using _reset = {
    [Symbol.dispose]: () => {
      useOrgSnapshotOverride.setState({ snapshot: null });
      useOrcaBotStore.getState().setActivePanel(null);
      useWorkbenchMode.getState().setMode("custom");
    },
  };
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${question.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const q = (selector: string) => document.querySelector<HTMLElement>(selector);
  const count = (selector: string) => document.querySelectorAll(selector).length;
  const runningToggle = '[data-inbox-fold="running"]';
  await vi.waitFor(() => expect(q(runningToggle)?.getAttribute("aria-expanded")).toBe("true"));
  await userEvent.click(q(runningToggle)!);
  await vi.waitFor(() =>
    expect(count('[data-workdesk-attention="running"] [data-workdesk-row]')).toBe(0),
  );
  expect(count('[data-workdesk-attention="running"] [data-workdesk-row]')).toBe(0);
  await userEvent.click(q(runningToggle)!);
  const project = `[data-workdesk-project="${ENVIRONMENT_ID}:${P_MEDIA}"]`;
  await vi.waitFor(
    () => {
      const inGroup = (group: string) =>
        [
          ...document.querySelectorAll<HTMLElement>(
            `[data-workdesk-attention="${group}"] [data-workdesk-row]`,
          ),
        ].map((row) => row.dataset.workdeskRow);
      expect(inGroup("waiting")).toEqual([
        `${ENVIRONMENT_ID}:sidebar-approval`,
      ]);
      expect(inGroup("running")).toEqual([
        `${ENVIRONMENT_ID}:sidebar-running`,
        `${ENVIRONMENT_ID}:sidebar-running-2`,
      ]);
      expect(q(`${project} [data-workdesk-project-meta]`)?.textContent).toBe("6 / 33");
      expect(q("[data-workdesk-automation-new]")?.dataset.workdeskAutomationNew).toBe("1");
      expect(q('[data-workdesk-tool="automations"]')?.getAttribute("aria-label")).toContain("1");
    },
    { timeout: 5000 },
  );
  expect(count(`${project} [data-workdesk-row]`)).toBe(6);
  expect(count('[data-workdesk-row$=":sidebar-failed"]')).toBe(0);
  expect(q("[data-desk-failures]")?.textContent).toContain("有 1 件没做成");
  expect(count('[data-workdesk-row$=":sidebar-result"]')).toBe(0);
  expect(q('[data-workdesk-attention="waiting"]')?.nextElementSibling).toBe(
    q('[data-workdesk-attention="running"]'),
  );
  expect(
    [...document.querySelectorAll("[data-workdesk-rail-button]")].map((button) =>
      button.getAttribute("data-workdesk-rail-button"),
    ),
  ).toEqual(["automations", "skills", "usage", "settings"]);
  expect(count("[data-workdesk-judgment-row]")).toBe(0);
  expect(q('[data-workdesk-tool="automations"]')?.getBoundingClientRect().top).toBe(
    q('[data-workdesk-tool="skills"]')?.getBoundingClientRect().top,
  );
  expect(q("[data-workdesk-all-tasks]")).not.toBeNull();
  expect(q('[data-workdesk-attention="running"] [data-workdesk-dots]')).not.toBeNull();
  expect(q("[data-workdesk-tool-count], [data-workdesk-usage-line]")).toBeNull();
  expect(q("[data-workdesk-assistant]")?.getAttribute("data-workdesk-assistant")).toBe("bot-chief");
  expect(
    q('[data-workdesk-assistant="bot-radar"] [data-workdesk-assistant-preview]')?.textContent,
  ).toBe("今天巡检 3 项，全部正常");
  expect(
    q('[data-workdesk-assistant="bot-radar"] [data-workdesk-assistant-time]')?.textContent,
  ).toMatch(/\d+ 分钟/);

  const geometry = (selector: string, px: number, weight: number, height?: number) => {
    const element = q(selector)!;
    const style = getComputedStyle(element);
    expect(style.fontSize, selector).toBe(`${px}px`);
    expect(style.fontWeight, selector).toBe(String(weight));
    if (height) expect(element.getBoundingClientRect().height, selector).toBe(height);
  };
  geometry("[data-workdesk-project-heading]", 11, 600, 28);
  geometry("[data-workdesk-assistant-name]", 13.5, 500);
  expect(q("[data-workdesk-assistant]")?.getBoundingClientRect().height).toBe(38);
  expect(q("[data-workdesk-assistant-preview]")?.closest(".sr-only")).not.toBeNull();
  geometry("[data-workdesk-project-toggle]", 13, 600, 32);
  geometry("[data-workdesk-row]", 13, 400, 31);
  geometry("[data-workdesk-project-meta]", 11, 400);
  const list = q('[data-workdesk-list="work"]')!;
  const left = (selector: string) =>
    q(selector)!.getBoundingClientRect().left - list.getBoundingClientRect().left;
  expect(left("[data-workdesk-project-heading] > span")).toBe(22);
  expect(left("[data-workdesk-assistant-name]")).toBe(58);
  expect(left("[data-workdesk-project-toggle] > span")).toBe(46);
  expect(left("[data-workdesk-row] .truncate")).toBe(46);
  // A job without a thread uses a standalone button, even in a mixed inbox.
  const original = useOrgSnapshotOverride.getState().snapshot!;
  const held = {
    ...snapshot.workItems[1]!,
    id: "held-without-thread",
    title: "检查新界面中的长标题和状态标记能否同时完整显示并且互不遮挡".repeat(3),
    status: "waiting_user" as const,
  };
  useOrgSnapshotOverride.setState({ snapshot: { ...original, workItems: [held] } });
  const standalone = '[data-workdesk-inbox-entry="held:held-without-thread"]';
  await vi.waitFor(() => expect(q(standalone)).not.toBeNull());
  expect(
    count(
      '[data-workdesk-attention="waiting"] :is([data-workdesk-waiting-dot], [data-workdesk-failure-dot])',
    ),
  ).toBe(2);
  for (const selector of [standalone, '[data-workdesk-row$=":sidebar-approval"]']) {
    const row = q(selector)!;
    const dot = row
      .querySelector("[data-workdesk-waiting-dot], [data-workdesk-failure-dot]")!
      .getBoundingClientRect();
    const title = row.querySelector(".truncate")!.getBoundingClientRect();
    const tag = row.querySelector("[data-workdesk-row-status]")!.getBoundingClientRect();
    expect(dot.width).toBe(15);
    expect(dot.left + dot.width / 2 - row.getBoundingClientRect().left).toBeCloseTo(17, 0);
    expect(tag.height).toBe(18);
    expect(title.left - dot.right).toBeGreaterThanOrEqual(8);
    expect(tag.left - title.right).toBeGreaterThanOrEqual(7);
    expect(left(selector + " .truncate")).toBe(left("[data-workdesk-project-toggle] > span"));
    geometry(selector, 13, 400, 31);
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
  }
  useOrgSnapshotOverride.setState({ snapshot: original });
  await vi.waitFor(() => expect(q(standalone)).toBeNull());

  const childToggle = q('[data-workdesk-children-toggle$=":sidebar-running"]')!;
  expect(childToggle.textContent).toBe("2");
  expect(count("[data-workdesk-child]")).toBe(0);
  await userEvent.click(childToggle);
  expect(count("[data-workdesk-child]")).toBe(2);
  geometry("[data-workdesk-child]", 13, 400, 28);
  expect(left("[data-workdesk-child] .truncate")).toBe(62);

  for (const bot of ["bot-radar", "bot-chief"]) {
    await userEvent.click(q(`[data-workdesk-assistant="${bot}"]`)!);
    await vi.waitFor(() => {
      expect(q(`[data-workdesk-bot-header="${bot}"]`)).not.toBeNull();
      expect(q(`[data-workdesk-assistant="${bot}"][aria-current="page"]`)).not.toBeNull();
      expect(count('[data-workdesk-assistant][aria-current="page"]')).toBe(1);
      expect(router.state.location.pathname).toContain(bot === "bot-chief" ? chief.id : radar.id);
    });
  }
  await userEvent.click(q("[data-workdesk-all-tasks]")!);
  await vi.waitFor(() => {
    expect(useOrcaBotStore.getState().activePanel).toMatchObject({ kind: "chief", all: true });
    expect(count('[data-workdesk-assistant][aria-current="page"]')).toBe(0);
  });
  await vi.waitFor(() => expect(q("[data-inbox-count]")?.dataset.inboxCount).toBe("1"));
  await userEvent.click(q("[data-inbox-count]")!);
  await vi.waitFor(() => expect(count("[data-inbox-link]")).toBe(1));
  expect(q("[data-inbox-link]")?.textContent).not.toContain("sidebar-result");
  await userEvent.click(q('[data-workdesk-row$=":sidebar-running"]')!);
  await vi.waitFor(() => {
    expect(router.state.location.pathname).toContain("sidebar-running");
    expect(q('[data-workdesk-page="chief"]')).toBeNull();
    expect(q("[data-thread-details-card]")).not.toBeNull();
  });
  const canvas = q("[data-chat-canvas]")!;
  const aside = q('[data-thread-details-panel="inline"]')!;
  // The fixed details panel meets the chat canvas at a seam, without a floating inset.
  await vi.waitFor(() => {
    const planeRect = canvas.getBoundingClientRect();
    const cardRect = aside.getBoundingClientRect();
    expect(cardRect.top).toBeCloseTo(planeRect.top, 0);
    const lane = canvas.querySelector<HTMLElement>(".messages-timeline-scroll")!;
    const gap = cardRect.left - (planeRect.right - parseFloat(getComputedStyle(lane).paddingRight));
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThanOrEqual(64);
    expect(window.innerWidth - cardRect.right).toBeCloseTo(0, 0);
  });
  await userEvent.click(childToggle);
  expect(count("[data-workdesk-child]")).toBe(0);

  await userEvent.click(q(`${project} [data-workdesk-project-more]`)!);
  expect(count(`${project} [data-workdesk-row]`)).toBe(33);
  expect(q(`${project} [data-workdesk-project-more]`)?.textContent).toBe("收起");
  await userEvent.click(q(`${project} [data-workdesk-project-more]`)!);
  expect(count(`${project} [data-workdesk-row]`)).toBe(6);

  await userEvent.click(q('button[aria-label="新建助手"]')!);
  await vi.waitFor(() => expect(q('[role="dialog"]')).not.toBeNull());
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(q('[role="dialog"]')).toBeNull());
  await userEvent.click(q('[data-workdesk-bottom="more"]')!);
  await vi.waitFor(() => expect(q('[data-workdesk-bottom="settings"]')).not.toBeNull());
  await userEvent.click(q('[data-workdesk-bottom="conversations"]')!);
  await vi.waitFor(() => expect(q("[data-orca-command-overlay]")).toBeNull());

  await userEvent.click(q('[data-workdesk-tool="automations"]')!);
  await vi.waitFor(() => expect(q("[data-shelf-history]")).not.toBeNull());
  await userEvent.click(q("[data-shelf-history]")!);
  await vi.waitFor(() => {
    expect(q('[data-workdesk-automation-result$=":sidebar-result"]')).not.toBeNull();
    expect(q('[data-workdesk-automation-result$=":sidebar-failed"]')).not.toBeNull();
  });
  await userEvent.click(q('[data-workdesk-automation-result$=":sidebar-result"]')!);
  await vi.waitFor(() => expect(router.state.location.pathname).toContain("sidebar-result"));
});
