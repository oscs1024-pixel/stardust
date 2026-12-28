import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  CHATGPT_USAGE_URL,
  quotaAccounts,
  type QuotaAccount as HostQuotaAccount,
} from "@t3tools/shared/usageLimits";
export { quotaAccounts } from "@t3tools/shared/usageLimits";
import * as Schema from "effect/Schema";

import { quotaReadingStale } from "./usageQuotaPresentation";

// The workshop also runs on hosts that expose accounts without desktop migration metadata.
export type QuotaAccount = HostQuotaAccount & {
  readonly equivalentIds?: readonly string[];
  readonly migratedIds?: ReadonlyArray<{ readonly previous: string; readonly current: string }>;
};
export function chatGptUsageLink(account: QuotaAccount) {
  const limits = account.limits;
  return account.driver === "codex" &&
    !account.failed &&
    limits?.unavailable?.reason === "unsupported" &&
    limits.windows.length === 0 &&
    limits.externalUsage?.url === CHATGPT_USAGE_URL
    ? CHATGPT_USAGE_URL
    : null;
}

export interface QuotaProfileMigration {
  readonly previous: string;
  readonly current: string;
}

const readAccounts: (
  presentations: Parameters<typeof quotaAccounts>[0],
  migration?: QuotaProfileMigration | null,
) => readonly QuotaAccount[] = quotaAccounts;

export const QUOTA_PREFERENCES_KEY = "t3code:quota-topbar:v1";
/** The top bar refreshes readings every 10 minutes while visible, so a reading this young still counts as current. */
export const QUOTA_TOPBAR_FRESH_MS = 30 * 60_000;
export const QUOTA_TOPBAR_REFRESH_MS = 10 * 60_000;
export const QuotaPreferencesSchema = Schema.Struct({
  pins: Schema.NullOr(Schema.Array(Schema.String)),
  pinsEdited: Schema.optionalKey(Schema.Boolean),
  seenChatGptConnectionIds: Schema.optionalKey(Schema.Array(Schema.String)),
  windows: Schema.Record(Schema.String, Schema.String),
  showNames: Schema.Boolean,
  followSession: Schema.optionalKey(Schema.Boolean),
  /** False once the user reorders pins by hand; their order then wins over remaining quota. */
  sortByRemaining: Schema.optionalKey(Schema.Boolean),
});
export type QuotaPreferences = typeof QuotaPreferencesSchema.Type;
export const DEFAULT_QUOTA_PREFERENCES: QuotaPreferences = {
  pins: null,
  pinsEdited: false,
  windows: {},
  showNames: true,
  followSession: true,
  sortByRemaining: true,
};
/** Translate only proven source IDs. Keep offline pins recoverable and newer window edits intact. */
export function migrateQuotaPreferences(
  preferences: QuotaPreferences,
  accounts: readonly QuotaAccount[],
): QuotaPreferences {
  const current = new Set(
    accounts.flatMap((account) => [account.id, ...(account.equivalentIds ?? [])]),
  );
  const aliases = new Map<string, string>();
  for (const account of accounts) {
    for (const binding of account.migratedIds ?? []) {
      if (!current.has(binding.previous)) aliases.set(binding.previous, binding.current);
    }
  }
  const pins = preferences.pins;
  const changedPins = pins?.some((id) => aliases.has(id));
  const changedWindows = Object.keys(preferences.windows).some((id) => aliases.has(id));
  if (!changedPins && !changedWindows) return preferences;
  const windows = { ...preferences.windows };
  for (const [previous, id] of aliases) {
    if (Object.hasOwn(windows, previous)) {
      windows[id] ??= windows[previous]!;
      delete windows[previous];
    }
  }
  return {
    ...preferences,
    pins: changedPins && pins ? [...new Set(pins.map((id) => aliases.get(id) ?? id))] : pins,
    windows,
  };
}
/** Fill free capsule slots for new ChatGPT connections without restoring accounts the user unpinned. */
export function reconcileQuotaPreferences(
  preferences: QuotaPreferences,
  accounts: readonly QuotaAccount[],
): QuotaPreferences {
  const migrated = migrateQuotaPreferences(preferences, accounts);
  if (migrated.pinsEdited !== true || migrated.pins === null) return migrated;
  const seen = new Set(migrated.seenChatGptConnectionIds);
  const added = accounts
    .filter(
      (account) =>
        account.driver === "codex" &&
        account.limits?.externalUsage &&
        !seen.has(account.id) &&
        !account.equivalentIds?.some((id) => seen.has(id)),
    )
    .map((account) => account.id);
  if (added.length === 0) return migrated;
  return {
    ...migrated,
    pins:
      migrated.pins.length === 0
        ? migrated.pins
        : [...new Set([...migrated.pins, ...added])].slice(0, 4),
    seenChatGptConnectionIds: [...seen, ...added],
  };
}

/** Keep edits bound to the pinned machine when a pooled login changes its first reporting row. */
export function pinnedQuotaIdentity(
  account: QuotaAccount,
  preferences: QuotaPreferences,
): QuotaAccount {
  if (!account.equivalentIds?.length) return account;
  const ids = [account.id, ...account.equivalentIds];
  const selected =
    preferences.pins?.find((pin) => ids.includes(pin)) ??
    ids.find((id) => preferences.windows[id] !== undefined);
  return selected && selected !== account.id
    ? { ...account, id: selected, equivalentIds: ids.filter((id) => id !== selected) }
    : account;
}

export function quotaPins(
  preferences: QuotaPreferences,
  accounts: readonly QuotaAccount[],
): readonly string[] {
  if (preferences.pinsEdited === true && preferences.pins !== null)
    return [
      ...new Set(
        preferences.pins.map(
          (pin) =>
            accounts.find((account) => account.id === pin || account.equivalentIds?.includes(pin))
              ?.id ?? pin,
        ),
      ),
    ].slice(0, 4);
  const drivers = new Set<string>();
  const priority = ["codex", "claudeAgent", "antigravity"];
  const primary = [...accounts]
    .sort(
      (a, b) =>
        (priority.indexOf(a.driver) < 0 ? 10 : priority.indexOf(a.driver)) -
        (priority.indexOf(b.driver) < 0 ? 10 : priority.indexOf(b.driver)),
    )
    .filter((a) => {
      if (
        !a.limits?.windows.length ||
        a.limits.unavailable?.reason === "unsupported" ||
        drivers.has(a.driver)
      )
        return false;
      drivers.add(a.driver);
      return true;
    })
    .slice(0, 3);
  const extraCodex = accounts.filter(
    (account) => account.driver === "codex" && !primary.includes(account),
  );
  return [...primary, ...extraCodex].slice(0, 4).map((account) => account.id);
}
/** The login the open thread's provider instance signs in with, when it has a quota to show. */
export function followedQuotaAccount(
  accounts: readonly QuotaAccount[],
  current: { readonly environmentId: string; readonly instanceId: string } | null,
): QuotaAccount | null {
  if (current === null) return null;
  return (
    accounts.find(
      (account) =>
        (account.driver === "codex" ||
          (account.limits?.windows.length &&
            account.limits.unavailable?.reason !== "unsupported")) &&
        account.instances.some(
          (instance) =>
            instance.environmentId === current.environmentId &&
            instance.instanceId === current.instanceId,
        ),
    ) ?? null
  );
}

/**
 * Pinned accounts, plus the open thread's account first when it is not pinned and following is on.
 * The extra chip is never saved, so it leaves with the thread.
 */
export function quotaShownIds(
  preferences: QuotaPreferences,
  accounts: readonly QuotaAccount[],
  current: { readonly environmentId: string; readonly instanceId: string } | null,
): { readonly ids: readonly string[]; readonly followedId: string | null } {
  const pins = quotaPins(preferences, accounts);
  const followed =
    preferences.followSession === false ? null : followedQuotaAccount(accounts, current);
  if (followed === null) return { ids: pins, followedId: null };
  return {
    ids: pins.includes(followed.id) ? pins : [followed.id, ...pins].slice(0, 4),
    followedId: followed.id,
  };
}
/** Instance IDs are local to an environment. Guessing across two machines can report another login. */
export function quotaInstanceEnvironment(
  accounts: readonly QuotaAccount[],
  instanceId: string,
): string | null {
  const environments = new Set(
    accounts.flatMap((account) =>
      account.instances
        .filter((instance) => instance.instanceId === instanceId)
        .map((instance) => instance.environmentId),
    ),
  );
  return environments.size === 1 ? [...environments][0]! : null;
}

export function quotaWindow(
  account: QuotaAccount,
  preferences: QuotaPreferences,
): ServerProviderUsageWindow | null {
  if (account.limits?.unavailable?.reason === "unsupported") return null;
  const wanted = preferences.windows[account.id];
  if (wanted) return account.limits?.windows.find((w) => `${w.kind}:${w.id}` === wanted) ?? null;
  return (
    account.limits?.windows.find((w) => w.kind === "weekly") ?? account.limits?.windows[0] ?? null
  );
}
export function quotaState(
  account: QuotaAccount,
  window: ServerProviderUsageWindow | null,
  now: number,
) {
  if (!window || !Number.isFinite(window.usedPercent))
    return { remaining: null, state: "unknown" as const };
  const reset = Date.parse(window.resetsAt ?? "");
  if (Number.isFinite(reset) && reset <= now)
    return { remaining: Math.round(100 - window.usedPercent), state: "reset" as const };
  const stale = quotaReadingStale(
    account.limits,
    now,
    account.connected,
    account.failed,
    QUOTA_TOPBAR_FRESH_MS,
  );
  return {
    remaining: Math.round(100 - Math.max(0, Math.min(100, window.usedPercent))),
    state: stale ? ("stale" as const) : ("current" as const),
  };
}

/** Keep quota derivation and subscribers asleep for catalog/status-only pushes. */
export function createQuotaAccountsSelector(migration?: QuotaProfileMigration | null) {
  let previousInputs: readonly unknown[] | undefined;
  let previous: readonly QuotaAccount[] = [];
  return (presentations: Parameters<typeof quotaAccounts>[0]): readonly QuotaAccount[] => {
    const inputs = [...presentations].flatMap(([id, p]) => [
      id,
      p.entry.target.label,
      p.connection.phase,
      p.serverConfig === null,
      p.serverConfig?.usageLimitSources,
      p.serverConfig?.providers.length,
      ...(p.serverConfig?.providers ?? []).flatMap((provider) => [
        provider.instanceId,
        provider.driver,
        provider.enabled,
        provider.installed,
        provider.availability,
        provider.displayName,
        provider.accentColor,
        provider.auth,
        provider.usageLimits,
      ]),
    ]);
    if (
      previousInputs?.length === inputs.length &&
      inputs.every((value, i) => value === previousInputs![i])
    )
      return previous;
    previousInputs = inputs;
    previous = readAccounts(presentations, migration);
    return previous;
  };
}

/**
 * The open thread's account first, then the most remaining quota first, unreadable accounts last.
 * Ties keep their original order.
 */
export function sortQuotaAccounts(
  accounts: readonly QuotaAccount[],
  preferences: QuotaPreferences,
  now: number,
  followedId: string | null,
): QuotaAccount[] {
  const rank = (account: QuotaAccount) => {
    if (account.id === followedId) return Number.POSITIVE_INFINITY;
    const { remaining } = quotaState(account, quotaWindow(account, preferences), now);
    return remaining ?? -1;
  };
  if (preferences.sortByRemaining === false) {
    // Manual order: keep the pinned order, with only the open thread's account moved to the front.
    return accounts.toSorted((a, b) => Number(b.id === followedId) - Number(a.id === followedId));
  }
  return accounts
    .map((account, index) => ({ account, index, rank: rank(account) }))
    .toSorted((a, b) => b.rank - a.rank || a.index - b.index)
    .map(({ account }) => account);
}

/** Amber at 20% left or less: below that the reading is something to act on. */
export const QUOTA_LOW_PERCENT = 20;
export const isQuotaLow = (remaining: number | null): boolean =>
  remaining !== null && remaining <= QUOTA_LOW_PERCENT;

/** Three rings with numbers fill the 192px capsule; further pins stay in the panel. */
export const QUOTA_CAPSULE_MAX = 3;
export type QuotaCapsuleLayout = "solo" | "duo" | "num";
export const quotaCapsuleLayout = (count: number): QuotaCapsuleLayout =>
  count === 1 ? "solo" : count === 2 ? "duo" : "num";

export interface QuotaCapsuleReading {
  readonly remaining: number | null;
  readonly state: ReturnType<typeof quotaState>["state"];
  readonly low: boolean;
  /** Set when nothing is left: when it comes back. */
  readonly recoversAt: string | null;
}

export function quotaCapsuleReading(
  account: QuotaAccount,
  window: ServerProviderUsageWindow | null,
  now: number,
  keepAfterReset = false,
): QuotaCapsuleReading {
  const { remaining, state } = quotaState(account, window, now);
  // A window past its reset has no number until the next probe, except in the classic header,
  // which keeps showing the last reading, greyed.
  const value = state === "reset" && !keepAfterReset ? null : remaining;
  return {
    remaining: value,
    state,
    low: state === "current" && isQuotaLow(value),
    recoversAt:
      state !== "reset" && value !== null && value <= 0 ? (window?.resetsAt ?? null) : null,
  };
}

/** The 5-hour and the weekly window, in that order; either may be missing. */
export function quotaCapsuleWindows(account: QuotaAccount) {
  if (account.limits?.unavailable?.reason === "unsupported") return [];
  const windows = account.limits?.windows ?? [];
  return (["session", "weekly"] as const).flatMap((kind) => {
    const window = windows.find((w) => w.kind === kind);
    return window ? [{ kind, window }] : [];
  });
}

/**
 * The one number a three-account capsule has room for: the account's chosen window, unless
 * another of its windows is used up, because then the account cannot be used at all.
 */
export function quotaCapsuleHeadline(
  account: QuotaAccount,
  preferences: QuotaPreferences,
  now: number,
  keepAfterReset = false,
): QuotaCapsuleReading {
  const chosen = quotaCapsuleReading(
    account,
    quotaWindow(account, preferences),
    now,
    keepAfterReset,
  );
  const usedUp = quotaCapsuleWindows(account)
    .map(({ window }) => quotaCapsuleReading(account, window, now))
    .filter((reading) => reading.state === "current" && reading.recoversAt !== null)
    .toSorted((a, b) => Date.parse(b.recoversAt!) - Date.parse(a.recoversAt!));
  return usedUp[0] ?? chosen;
}

/**
 * A number on the ring, only while two logins of one brand are shown side by side. It is the
 * number in the login's name when those differ, else its place among that brand's logins.
 */
export function quotaCapsuleBadges(
  shown: readonly QuotaAccount[],
  accounts: readonly QuotaAccount[],
): ReadonlyMap<string, number> {
  const badges = new Map<string, number>();
  for (const driver of new Set(shown.map((account) => account.driver))) {
    const twins = shown.filter((account) => account.driver === driver);
    if (twins.length < 2) continue;
    const named = twins.map((account) => Number(/([1-9])\s*\u53f7?$/.exec(account.title)?.[1]));
    const useNames = named.every(Number.isInteger) && new Set(named).size === twins.length;
    const all = accounts.filter((account) => account.driver === driver);
    twins.forEach((account, index) => {
      badges.set(
        account.id,
        useNames ? named[index]! : all.findIndex((entry) => entry.id === account.id) + 1,
      );
    });
  }
  return badges;
}
