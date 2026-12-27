import { useAtomValue } from "@effect/atom-react";
import {
  AuthTerminalOperateScope,
  type EnvironmentId,
  type ServerProvider,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { lazy, Suspense, useRef, useState } from "react";
import { resolveOnboardingProviderLoginCommand } from "../../onboarding/providerReadiness.logic";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { deskText } from "../workdesk/deskText";
import { providerInstall } from "./providerInstall";
import { SettingsRow } from "./settingsLayout";

const InstallTerminal = lazy(async () => ({
  default: (await import("../onboarding/WelcomePage")).AgentInstallTerminal,
}));

export function ProviderInstallRow({
  environmentId,
  provider,
  label,
}: {
  environmentId: EnvironmentId;
  provider: ServerProvider;
  label: string;
}) {
  const gt = useGT();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const allowed = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const refresh = useAtomCommand(serverEnvironment.refreshProviders, { reportFailure: false });
  const checking = useRef(false);
  const [step, setStep] = useState<"idle" | "confirm" | "running" | "checking" | "retry">("idle");
  const plan = providerInstall(
    provider.driver,
    config?.environment.platform.os ?? "unknown",
    allowed,
    provider.setup?.documentationUrl,
  );
  const { instanceId } = provider;
  const recheck = async () => {
    if (checking.current) return;
    checking.current = true;
    setStep("checking");
    try {
      await refresh({ environmentId, input: { instanceId } });
    } finally {
      // A successful probe replaces this row with the existing sign-in controls.
      setStep("retry");
      checking.current = false;
    }
  };
  const login = provider.installed;
  const docs = login
    ? deskText("登录说明", "Sign-in guide")
    : deskText("安装说明", "Installation guide");
  const manual = !plan?.command || !config;
  const open = step === "confirm" || step === "running";
  const checkingNow = step === "checking";
  const text = login
    ? manual
      ? deskText("请按官方说明登录，再刷新。", "Follow the sign-in guide, then refresh.")
      : step === "running"
        ? deskText("请按提示完成登录。", "Follow the prompts to finish signing in.")
        : step === "confirm"
          ? deskText("按回车开始登录。", "Press Enter to start signing in.")
          : checkingNow
            ? deskText("正在检查登录状态…", "Checking sign-in…")
            : step === "retry"
              ? deskText(
                  "还没登录成功，请检查网络后重试。",
                  "Sign-in did not finish. Check your connection and retry.",
                )
              : deskText("登录 Codex 后就能开始对话。", "Sign in to Codex to start chatting.")
    : !plan
      ? deskText(
          "请联系提供方获取安装说明，安装后刷新。",
          "Ask the provider for installation instructions, then refresh.",
        )
      : manual
        ? deskText(
            `这里不能自动安装。请按 ${plan.source} 的说明安装 ${label}，再刷新。`,
            `Automatic installation is unavailable. Follow the guide on ${plan.source} to install ${label}, then refresh.`,
          )
        : checkingNow
          ? deskText("正在检查安装结果…", "Checking installation…")
          : step === "running"
            ? deskText(
                "正在安装，请等安装结束后再登录。",
                "Installing… Wait for installation to finish before signing in.",
              )
            : step === "confirm"
              ? deskText("请确认下方的安装信息。", "Review the installation details below.")
              : step === "retry"
                ? deskText(
                    `还没检测到 ${label}。请检查网络和安装路径，再从 ${plan.source} 重试。`,
                    `${label} was not detected. Check your connection and installation path, then retry from ${plan.source}.`,
                  )
                : deskText(
                    `从 ${plan.source} 安装 ${label}，装好后再登录。`,
                    `Install ${label} from ${plan.source}, then sign in.`,
                  );
  return (
    <SettingsRow
      title={gt("Account")}
      description={
        <span role="status" className="[overflow-wrap:anywhere]">
          {text}
        </span>
      }
      control={
        open && !login ? null : manual ? (
          plan ? (
            <Button
              size="sm"
              variant="outline"
              render={<a href={plan.docs} target="_blank" rel="noreferrer" />}
            >
              {docs}
            </Button>
          ) : null
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={checkingNow || step === "running"}
            onClick={() => (open ? void recheck() : setStep("confirm"))}
          >
            {checkingNow
              ? deskText("检查中…", "Checking…")
              : step === "running"
                ? login
                  ? deskText("登录中…", "Signing in…")
                  : deskText("安装中…", "Installing…")
                : open
                  ? deskText("重新检查", "Check again")
                  : step === "retry"
                    ? deskText("重试", "Retry")
                    : login
                      ? gt("Sign in")
                      : gt("Install")}
          </Button>
        )
      }
    >
      {!manual && step === "retry" && (
        <a className="text-xs underline" href={plan.docs} target="_blank" rel="noreferrer">
          {docs}
        </a>
      )}
      {!manual && open && config && plan.native && plan.command && (
        <Suspense fallback={deskText("正在准备…", "Preparing…")}>
          <InstallTerminal
            session={{
              install: !login,
              environmentId,
              providerInstanceId: instanceId,
              driver: plan.native,
              cwd: config.cwd,
              command: login
                ? resolveOnboardingProviderLoginCommand(
                    provider,
                    config.settings,
                    config.environment.platform.os,
                  )
                : plan.command,
              keybindings: config.keybindings,
            }}
            onCommandStarted={() => {
              if (login) setStep("running");
            }}
            onCommandFinished={() => void recheck()}
            onClose={() => (login ? void recheck() : setStep("idle"))}
          />
        </Suspense>
      )}
    </SettingsRow>
  );
}
