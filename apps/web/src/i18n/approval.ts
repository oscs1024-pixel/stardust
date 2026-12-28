import { readUiLocale, uiText, type UiLocale } from ".";

const server = /^(?:t3(?:[-_ ]?code)?(?:[-_]direct)?)$/i;
const tools = new Map([
  ["org_report_round", ["汇报工作进度", "Report work progress"]],
  ["t3_thread_read", ["读取会话", "Read conversation"]],
  ["t3_thread_list", ["列出会话", "List conversations"]],
  ["delegate_task", ["派发子任务", "Delegate a subtask"]],
]);

export function assistantToolLabel(label: string, locale = readUiLocale()) {
  const match = /^(?:mcp__)?t3[-_]code(?:[-_]direct)?(?:__|[.:/]| · )([a-z0-9_]+)$/i.exec(label);
  if (!match) return label;
  const name = match[1]!;
  return locale === "zh-CN"
    ? "星尘 · " + (tools.get(name)?.[0] ?? name)
    : "Stardust · " + (tools.get(name)?.[1] ?? name);
}

// Translate the provider's question only. Preserve all arguments, paths and command text.
export function approvalCopy(
  request: {
    requestKind: string;
    appName?: string | undefined;
    detail?: string | undefined;
    reason?: string | undefined;
  },
  locale = readUiLocale(),
) {
  const { detail, reason, appName } = request;
  if (request.requestKind !== "mcp-elicitation") return { detail, reason, appName };
  const zh = locale === "zh-CN";
  // A server name alone is not proof that a request comes from the workbench.
  const brand = zh ? "星尘" : "Stardust";
  const displayName =
    appName && server.test(appName)
      ? (zh ? "MCP 服务名 · " : "MCP server name · ") + brand
      : appName;
  const question = (value: string | undefined) =>
    value
      ?.replace(
        /^Allow the [`'"]?t3[-_ ]?code(?:[-_]direct)?[`'"]? (?:MCP )?server to (?:call|run|use|execute) (?:the )?(?:tool )?[`'"]?([a-z0-9_]+)[`'"]?(?: tool)?\?/i,
        (_, name: string) =>
          zh
            ? "允许星尘运行「" + (tools.get(name)?.[0] ?? name) + "」工具吗？"
            : "Allow Stardust to run " + (tools.get(name)?.[1] ?? name) + "?",
      )
      .replace(/^Allow the t3[-_ ]?code(?:[-_]direct)?\b/i, zh ? "是否允许星尘" : "Allow Stardust");
  return {
    detail: question(detail),
    reason: question(reason),
    appName: displayName,
  };
}

/** Only recognized approval-option templates are translated; provider-specific copy stays intact. */
export function approvalOptionLabel(source: string, locale: UiLocale = readUiLocale()): string {
  source = source.replace(
    /^(Allow |Always allow )(?:t3-code(?:-direct)?)(?= this session$|$)/i,
    (_, prefix: string) => prefix + (locale === "zh-CN" ? "星尘" : "Stardust"),
  );
  const translated = uiText(source, undefined, locale);
  if (locale === "en" || translated !== source) return translated;

  const everyRequest = /^Allow every (.+) request this session$/.exec(source);
  if (everyRequest) {
    return uiText("Allow every {action} request this session", { action: everyRequest[1] }, locale);
  }
  const sessionTarget = /^Allow (.+) this session$/.exec(source);
  if (sessionTarget) {
    return uiText("Allow {target} this session", { target: sessionTarget[1] }, locale);
  }
  const alwaysTarget = /^Always allow (.+)$/.exec(source);
  if (alwaysTarget) {
    return uiText("Always allow {target}", { target: alwaysTarget[1] }, locale);
  }
  return source;
}
