import {
  AuthTerminalOperateScope,
  type EnvironmentId,
  type ServerProvider,
} from "@t3tools/contracts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { deskText as t } from "../workdesk/deskText";

type Status = "confirm" | "running" | "checking" | "done" | "failed";
export function InstallPanel({
  session,
  onClose,
  renderTerminal,
}: {
  session: {
    driver: "claudeAgent" | "codex";
    command: string;
    environmentId: EnvironmentId;
    providerInstanceId: ServerProvider["instanceId"];
  };
  onClose: () => void;
  renderTerminal: (controls: {
    attempt: number;
    visible: boolean;
    output: (data: string) => void;
    failed: () => void;
    finished: () => void;
  }) => ReactNode;
}) {
  const { driver, command, environmentId, providerInstanceId } = session;
  const allowed = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const refresh = useAtomCommand(serverEnvironment.refreshProviders, { reportFailure: false });
  const [status, setStatus] = useState<Status>("confirm");
  const [expanded, expand] = useState(false);
  const [needsInput, prompt] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [slow, setSlow] = useState(false);
  const busy = useRef(false);
  const tail = useRef("");
  const offline = useRef(false);
  const denied = useRef(false);
  const claude = driver === "claudeAgent";
  const name = claude ? "Claude" : "Codex";
  const source = claude ? "claude.ai" : "chatgpt.com";
  const location = command.includes(".ps1")
    ? t("请按安装提示确认位置。", "Follow the installer’s location prompts.")
    : t("默认装在你的个人目录。", "By default, it installs in your home folder.");
  const running = status === "running";
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => {
      expand(true);
      setSlow(true);
    }, 30000);
    return () => clearTimeout(timer);
  }, [running, attempt]);
  function output(data: string) {
    if (!running) return;
    const text = (tail.current + data).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").slice(-1024);
    tail.current = text;
    if (
      /could not resolve|failed to connect|network|timed? ?out|ENOTFOUND|ECONN|offline|网络|无法连接/i.test(
        text,
      )
    )
      offline.current = true;
    if (/permission denied|access denied|权限不足/i.test(text)) denied.current = true;
    if (
      /password|passphrase|press (?:any key|enter|return)|\byes\/no\b|\by\/n\b|\bn\/y\b|select (?:a|an|one)|choose|❯ .+\n|密码|口令|请选择|按回车|[?？]\s*$/im.test(
        text,
      )
    ) {
      prompt(true);
      expand(true);
      tail.current = "";
    }
  }
  function start() {
    if (!allowed || busy.current) return;
    busy.current = true;
    tail.current = "";
    offline.current = false;
    denied.current = false;
    setSlow(false);
    prompt(false);
    expand(false);
    setAttempt((n) => n + 1);
    setStatus("running");
  }
  function failed() {
    busy.current = false;
    setStatus("failed");
  }
  async function finished(manual = false) {
    if (!running) return;
    setStatus("checking");
    try {
      const result = await refresh({ environmentId, input: { instanceId: providerInstanceId } });
      if (result._tag !== "Success") return failed();
      const installed = appAtomRegistry
        .get(serverEnvironment.providersValueAtom(environmentId))
        ?.some((p) => p.instanceId === providerInstanceId && p.installed);
      if (!installed) {
        if (manual) {
          setStatus("running");
          return;
        }
        return failed();
      }
      setStatus("done");
      toastManager.add({
        type: "success",
        title: t(name + " 装好了，现在可以登录。", name + " is installed. You can sign in now."),
      });
    } catch {
      failed();
    }
  }
  const message = !allowed
    ? t("没有安装权限，请联系管理员。", "Ask your administrator for installation access.")
    : status === "confirm"
      ? t(
          "将从 " + source + " 获取 " + name + " 安装程序。",
          "Download the " + name + " installer from " + source + ". ",
        ) + location
      : running
        ? needsInput
          ? t(
              "安装程序需要你输入或选择，请看下方提示。",
              "The installer needs your input. Follow the prompt below.",
            )
          : t("正在安装 " + name + "…", "Installing " + name + "…")
        : status === "checking"
          ? t("正在检查安装结果…", "Checking installation…")
          : status === "done"
            ? t("装好了，现在可以登录。", "Installed. You can sign in now.")
            : offline.current
              ? t(
                  "没装成功，连不上下载站点。请检查网络后重试。",
                  "Couldn’t reach the download site. Check your connection and retry.",
                )
              : denied.current
                ? t(
                    "没装成功，没有写入权限。请检查文件夹权限后重试。",
                    "Installation failed. Check folder permissions and retry.",
                  )
                : t(
                    "没装成功，未检测到可用工具。请查看详情后重试。",
                    "No working installation was detected. See details and retry.",
                  );
  return (
    <div className="mt-3 min-w-0 rounded-lg border border-border/70 bg-background p-3 text-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <span role="status" className="min-w-0 flex-1 basis-52 text-xs [overflow-wrap:anywhere]">
          {message}
        </span>
        {(status === "confirm" || status === "failed") && (
          <Button
            type="button"
            size="sm"
            disabled={!allowed}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
              }
            }}
            onClick={start}
          >
            {status === "confirm" ? t("开始安装", "Start installation") : t("重试", "Retry")}
          </Button>
        )}
        {slow && running && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={!allowed}
            onClick={() => void finished(true)}
          >
            {t("重新检查", "Check again")}
          </Button>
        )}
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          {expanded ? t("收起详情", "Hide details") : t("查看详情", "View details")}
        </Button>
        <Button type="button" size="xs" variant="ghost-muted" onClick={onClose}>
          {t("关闭", "Close")}
        </Button>
      </div>
      {status === "failed" && (
        <a
          className="text-xs underline"
          target="_blank"
          rel="noreferrer"
          href={
            claude
              ? "https://code.claude.com/docs/en/setup"
              : "https://developers.openai.com/codex/cli/"
          }
        >
          {t("安装说明", "Installation guide")}
        </a>
      )}
      <div hidden={!expanded}>
        <code className="block select-text break-all py-2 text-xs">{command}</code>
        {attempt > 0 &&
          renderTerminal({
            attempt,
            visible: expanded,
            output,
            failed,
            finished: () => void finished(),
          })}
      </div>
    </div>
  );
}
