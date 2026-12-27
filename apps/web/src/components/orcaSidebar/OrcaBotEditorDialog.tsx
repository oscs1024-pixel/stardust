import { readLocalApi } from "../../localApi";
import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ModelSelection, OrgBot } from "@t3tools/contracts";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { OrgModelChip } from "../organization/OrgDispatch";
import { AssistantAvatar } from "../workdesk/AssistantAvatar";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { cn } from "../../lib/utils";
import type { BotAccent, OrcaBot } from "./orcaBotLogic";
import type { NewBotInput } from "./orcaBotStore";

export function botAccentClasses(accent: BotAccent): string {
  switch (accent) {
    case "amber":
      return "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/25";
    case "emerald":
      return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/25";
    case "violet":
      return "bg-violet-500/15 text-violet-600 dark:text-violet-400 border-violet-500/25";
    case "rose":
      return "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/25";
    default:
      return "bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/25";
  }
}

/** Stands in for the server copy while a new assistant has none; only the model chip reads it. */
const NEW_ORG_BOT: OrgBot = {
  id: "",
  name: "新助手",
  avatar: "",
  accent: "blue",
  isChief: false,
  role: "",
  soul: "",
  memory: "",
  modelSelection: null,
  authority: "",
  dailyBudgetUsd: null,
  projectIds: [],
  createdAt: "",
  updatedAt: "",
};

/** What the server keeps for a Bot and this dialog can change. */
export interface OrgBotSettings {
  readonly modelSelection: ModelSelection | null;
  readonly authority: string;
  readonly dailyBudgetUsd: number | null;
}

/** Only what was changed: a field left alone keeps the server's text, byte for byte. */
export type OrgBotSettingsPatch = Partial<
  OrgBotSettings & {
    readonly name: string;
    readonly role: string;
    readonly soul: string;
    readonly memory: string;
  }
>;

/** Written into the authority text as is. They are what the assistant is asked, not a lock. */
export const AUTHORITY_CHOICES: readonly string[] = [
  "放手做，发布和删除前问我",
  "每一步都先问我",
  "只看不改",
];

export function OrcaBotEditorDialog({
  open,
  onOpenChange,
  initialBot,
  projects,
  onSubmit,
  onDelete,
  orgBot,
  onSubmitOrg,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly initialBot: OrcaBot | null;
  readonly projects: readonly EnvironmentProject[];
  /** `org` comes with a new assistant only, for the server copy the caller creates. */
  readonly onSubmit: (input: NewBotInput, org?: OrgBotSettings) => void;
  readonly onDelete?: (() => void) | undefined;
  /** The server's copy of this Bot; adds model, authority and budget to the form. */
  readonly orgBot?: OrgBot | null;
  readonly onSubmitOrg?: (patch: OrgBotSettingsPatch) => void;
}) {
  // What the form opened with. The server's text wins: it is what the assistant runs with.
  const [start] = useState(() => {
    const text = orgBot ?? initialBot;
    return {
      name: text?.name ?? "",
      role: text?.role ?? "",
      soul: text?.soul ?? "",
      memory: text?.memory ?? "",
      modelSelection: orgBot?.modelSelection ?? null,
      authority: orgBot?.authority ?? "",
      budgetText: orgBot?.dailyBudgetUsd == null ? "" : String(orgBot.dailyBudgetUsd),
      keywordsText: (initialBot?.keywords ?? []).join("，"),
    };
  });
  const [modelSelection, setModelSelection] = useState<ModelSelection | null>(start.modelSelection);
  const ownAuthority =
    start.authority.trim() !== "" && !AUTHORITY_CHOICES.includes(start.authority);
  // null picks the written-by-hand text.
  const [choice, setChoice] = useState<string | null>(ownAuthority ? null : start.authority);
  const [customAuthority, setCustomAuthority] = useState(start.authority);
  const authority = choice ?? customAuthority;
  const [budgetText, setBudgetText] = useState(start.budgetText);
  const [name, setName] = useState(start.name);
  const [role, setRole] = useState(start.role);
  const [soul, setSoul] = useState(start.soul);
  const [memory, setMemory] = useState(start.memory);
  const [keywordsText, setKeywordsText] = useState(start.keywordsText);
  const [projectKeys, setProjectKeys] = useState<string[]>([...(initialBot?.projectKeys ?? [])]);
  const [more, setMore] = useState(false);

  const liveProjects = projects.filter((project) => project.archivedAt == null);
  // Model, authority and budget live on the server: a new assistant sends them along.
  const serverFields = orgBot != null || initialBot === null;

  const toggleProject = (projectKey: string) => {
    setProjectKeys((prev) =>
      prev.includes(projectKey) ? prev.filter((k) => k !== projectKey) : [...prev, projectKey],
    );
  };

  const handleSave = () => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    const keywords =
      initialBot && keywordsText === start.keywordsText
        ? [...initialBot.keywords]
        : keywordsText
            .split(/[,，、\n]+/)
            .map((item) => item.trim())
            .filter(Boolean);
    const budget = Number.parseFloat(budgetText);
    const dailyBudgetUsd = Number.isFinite(budget) && budget > 0 ? budget : null;
    // Both copies only take the fields that were edited; the rest stay exactly as each had them.
    const edited = {
      ...(name !== start.name ? { name: trimmedName } : {}),
      ...(role !== start.role ? { role } : {}),
      ...(soul !== start.soul ? { soul } : {}),
      ...(memory !== start.memory ? { memory } : {}),
    };
    if (initialBot) {
      onSubmit({
        name: initialBot.name,
        avatar: initialBot.avatar,
        accent: initialBot.accent,
        role: initialBot.role,
        soul: initialBot.soul,
        memory: initialBot.memory,
        ...edited,
        projectKeys,
        keywords,
      });
    } else {
      onSubmit(
        {
          name: trimmedName,
          avatar: trimmedName.slice(0, 1),
          accent: "blue",
          role,
          soul,
          memory,
          projectKeys,
          keywords,
        },
        { modelSelection, authority: authority.trim(), dailyBudgetUsd },
      );
    }
    if (orgBot && onSubmitOrg) {
      const patch: OrgBotSettingsPatch = {
        ...edited,
        ...(modelSelection !== start.modelSelection ? { modelSelection } : {}),
        ...(authority !== start.authority ? { authority: authority.trim() } : {}),
        ...(budgetText !== start.budgetText ? { dailyBudgetUsd } : {}),
      };
      if (Object.keys(patch).length > 0) onSubmitOrg(patch);
    }
    onOpenChange(false);
  };

  const chip = (selected: boolean) =>
    cn(
      "cursor-pointer rounded-md border px-2.5 py-1 text-xs transition-colors",
      selected
        ? "border-foreground/50 bg-accent font-medium text-foreground"
        : "border-border bg-background text-muted-foreground hover:text-foreground",
    );
  const label = "block text-xs text-muted-foreground";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-[420px]" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{initialBot ? "编辑助手" : "新建助手"}</DialogTitle>
          {initialBot ? null : (
            <DialogDescription>给一类长期的活找个固定负责人。</DialogDescription>
          )}
        </DialogHeader>

        <DialogPanel
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            if (!(event.target instanceof HTMLInputElement)) return;
            event.preventDefault();
            handleSave();
          }}
        >
          <div className="flex items-center gap-3">
            <AssistantAvatar
              bot={{ id: initialBot?.id ?? "", isChief: orgBot?.isChief ?? false, name }}
              size={36}
            />
            <Input
              aria-label="名称"
              className="min-w-0 flex-1"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="起个名字，例如：视觉总监"
              autoFocus
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="assistant-role" className={label}>
              负责什么
            </label>
            <Input
              id="assistant-role"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="例如：做界面和配图"
            />
          </div>
          {serverFields ? (
            <div data-assistant-model="" className="flex items-center justify-between gap-3">
              <span className={label}>用哪个模型</span>
              <OrgModelChip
                bot={{
                  ...(orgBot ?? NEW_ORG_BOT),
                  modelSelection: null,
                }}
                value={modelSelection}
                onChange={setModelSelection}
                compact
              />
            </div>
          ) : null}

          <Collapsible open={more} onOpenChange={setMore}>
            <CollapsibleTrigger
              data-assistant-more=""
              className="flex cursor-pointer items-center gap-0.5 rounded-sm text-xs text-muted-foreground hover:text-foreground"
            >
              更多
              <ChevronRight
                aria-hidden
                className={cn("size-3.5 transition-transform", more && "rotate-90")}
              />
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="space-y-3 pt-3">
                {serverFields ? (
                  <div className="space-y-1.5">
                    <span id="assistant-authority" className={label}>
                      让它做到哪一步
                    </span>
                    <div
                      role="group"
                      aria-labelledby="assistant-authority"
                      className="flex flex-wrap gap-1.5"
                    >
                      {AUTHORITY_CHOICES.map((item) => (
                        <button
                          key={item}
                          type="button"
                          aria-pressed={choice === item}
                          onClick={() => setChoice(choice === item ? "" : item)}
                          className={chip(choice === item)}
                        >
                          {item}
                        </button>
                      ))}
                      {ownAuthority ? (
                        <button
                          type="button"
                          aria-pressed={choice === null}
                          onClick={() => setChoice(null)}
                          className={chip(choice === null)}
                        >
                          自定义
                        </button>
                      ) : null}
                    </div>
                    {ownAuthority && choice === null ? (
                      <Textarea
                        aria-label="自定义的内容"
                        value={customAuthority}
                        onChange={(e) => setCustomAuthority(e.target.value)}
                        rows={2}
                      />
                    ) : null}
                    {ownAuthority && choice !== null ? (
                      <p className={label}>保存后会替换原来的自定义内容。</p>
                    ) : null}
                  </div>
                ) : null}

                <div className="space-y-1">
                  <label htmlFor="assistant-soul" className={label}>
                    一直要遵守的
                  </label>
                  <Textarea
                    id="assistant-soul"
                    value={soul}
                    onChange={(e) => setSoul(e.target.value)}
                    rows={2}
                    placeholder="例如：发布前先停下问我"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="assistant-memory" className={label}>
                    它该记住的
                  </label>
                  <Textarea
                    id="assistant-memory"
                    value={memory}
                    onChange={(e) => setMemory(e.target.value)}
                    rows={2}
                    placeholder="例如：常用的文件夹、喜欢的风格"
                  />
                </div>

                {serverFields ? (
                  <div className="space-y-1">
                    <label htmlFor="assistant-budget" className={label}>
                      每天最多花多少（美元）
                    </label>
                    <Input
                      id="assistant-budget"
                      inputMode="decimal"
                      value={budgetText}
                      onChange={(e) => setBudgetText(e.target.value.replace(/[^0-9.]/g, ""))}
                      placeholder="不填就不限"
                    />
                  </div>
                ) : null}

                {liveProjects.length > 0 ? (
                  <div className="space-y-1.5">
                    <span className={label}>归它管的项目</span>
                    <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                      {liveProjects.map((project) => {
                        const key = scopedProjectKey(
                          scopeProjectRef(project.environmentId, project.id),
                        );
                        const selected = projectKeys.includes(key);
                        return (
                          <button
                            key={key}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => toggleProject(key)}
                            className={chip(selected)}
                          >
                            {project.title}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                <div className="space-y-1">
                  <label htmlFor="assistant-keywords" className={label}>
                    标题里带这些词的会话也归它
                  </label>
                  <Input
                    id="assistant-keywords"
                    value={keywordsText}
                    onChange={(e) => setKeywordsText(e.target.value)}
                    placeholder="用逗号隔开，例如：发版，打包"
                  />
                </div>
              </div>
            </CollapsiblePanel>
          </Collapsible>
        </DialogPanel>

        <DialogFooter className="sm:justify-between">
          {initialBot && onDelete ? (
            <Button
              type="button"
              size="sm"
              variant="destructive-outline"
              onClick={async () => {
                const confirmed = await readLocalApi()?.dialogs.confirm(
                  `删除助手“${initialBot.name}”？\n助手设定、记忆和预算会删除。会话和任务保留，已有定时任务仍按原配置执行。运行中的助手不能删除。`,
                  { variant: "destructive", confirmLabel: "删除助手" },
                );
                if (!confirmed) return;
                onDelete();
                onOpenChange(false);
              }}
            >
              删除助手
            </Button>
          ) : (
            <div />
          )}
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="button" size="sm" disabled={!name.trim()} onClick={handleSave}>
              {initialBot ? "保存修改" : "创建助手"}
            </Button>
          </div>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
