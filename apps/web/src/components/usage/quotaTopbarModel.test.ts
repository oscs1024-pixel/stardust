import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { collectLimitAccounts, collectLimitPools, limitPoolId } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_QUOTA_PREFERENCES,
  quotaAccounts,
  createQuotaAccountsSelector,
  isQuotaLow,
  migrateQuotaPreferences,
  reconcileQuotaPreferences,
  pinnedQuotaIdentity,
  quotaPins,
  quotaShownIds,
  QUOTA_CAPSULE_MAX,
  quotaCapsuleBadges,
  quotaCapsuleHeadline,
  quotaCapsuleLayout,
  quotaCapsuleReading,
  quotaCapsuleWindows,
  quotaInstanceEnvironment,
  quotaState,
  quotaWindow,
  sortQuotaAccounts,
} from "./quotaTopbarModel";

const now = Date.parse("2026-10-24T12:00:00Z");
function provider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: "private@example.invalid" },
    checkedAt: new Date(now).toISOString(),
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        {
          id: "primary",
          kind: "session",
          label: "5h",
          usedPercent: 28,
          resetsAt: new Date(now + 3600000).toISOString(),
          windowDurationMins: 300,
        },
        {
          id: "secondary",
          kind: "weekly",
          label: "Week",
          usedPercent: 38,
          resetsAt: new Date(now + 86400000).toISOString(),
        },
      ],
    },
    ...overrides,
  };
}
function present(providers: readonly ServerProvider[], phase = "connected", environment = "env") {
  return new Map([
    [
      EnvironmentId.make(environment),
      { entry: { target: { label: "Test" } }, connection: { phase }, serverConfig: { providers } },
    ],
  ]);
}
describe("quota topbar data", () => {
  it("restores four migrated pins, in order, together with their chosen windows", () => {
    const providers = ["one", "two", "three", "four"].map((id) =>
      provider({
        instanceId: ProviderInstanceId.make(id),
        auth: { status: "authenticated", email: `${id}@example.invalid` },
      }),
    );
    const previous = quotaAccounts(present(providers, "connected", "old"));
    const next = createQuotaAccountsSelector({ previous: "old", current: "new" })(
      present(providers, "connected", "new"),
    );
    const original = {
      ...DEFAULT_QUOTA_PREFERENCES,
      pinsEdited: true,
      sortByRemaining: false,
      pins: previous.map((account) => account.id).reverse(),
      windows: { [previous[1]!.id]: "session:primary" },
    };
    expect(migrateQuotaPreferences(original, previous)).toBe(original);
    const recovered = migrateQuotaPreferences(original, next);
    expect(recovered).toEqual({
      ...original,
      pins: next.map((account) => account.id).reverse(),
      windows: { [next[1]!.id]: "session:primary" },
    });
    expect(migrateQuotaPreferences(recovered, next)).toBe(recovered);
    expect(
      migrateQuotaPreferences(
        original,
        quotaAccounts(present(providers, "connected", "other"), {
          previous: "old",
          current: "new",
        }),
      ),
    ).toBe(original);
  });

  it("keeps the pinned machine across subscription pooling, reconnection order and remote disconnect", () => {
    const native = present([provider()], "connected", "local");
    const remote = present([provider()], "connected", "remote");
    const legacyId = quotaAccounts(present([provider()], "connected", "legacy"))[0]!.id;
    const localId = quotaAccounts(native)[0]!.id;
    const remoteId = quotaAccounts(remote)[0]!.id;
    const migration = { previous: "legacy", current: "local" };
    const saved = {
      ...DEFAULT_QUOTA_PREFERENCES,
      pinsEdited: true,
      pins: [legacyId],
      windows: { [legacyId]: "session:primary" },
    };
    const remotePin = { ...saved, pins: [remoteId], windows: { [remoteId]: "session:primary" } };
    const remoteFirst = quotaAccounts(new Map([...remote, ...native]), migration);
    const restored = migrateQuotaPreferences(saved, remoteFirst);
    expect(restored.pins).toEqual([localId]);
    for (const rows of [
      remoteFirst,
      quotaAccounts(new Map([...native, ...remote]), migration),
      quotaAccounts(native, migration),
    ]) {
      const display = rows.map((row) => pinnedQuotaIdentity(row, restored));
      expect(quotaPins(restored, display)).toEqual([localId]);
      expect(quotaWindow(display[0]!, restored)?.id).toBe("primary");
      expect(migrateQuotaPreferences(restored, rows)).toBe(restored);
    }
    for (const rows of [
      remoteFirst,
      quotaAccounts(new Map([...native, ...remote]), migration),
      quotaAccounts(remote, migration),
    ]) {
      const display = rows.map((row) => pinnedQuotaIdentity(row, remotePin));
      expect(display[0]!.id).toBe(remoteId);
      expect(migrateQuotaPreferences(remotePin, rows)).toBe(remotePin);
    }
    const unrelated = present(
      [provider({ auth: { status: "authenticated", email: "different@example.invalid" } })],
      "connected",
      "remote",
    );
    expect(migrateQuotaPreferences(saved, quotaAccounts(unrelated, migration))).toBe(saved);
  });

  it("keeps unknown and live pins, with already edited window selections taking priority", () => {
    const [account] = quotaAccounts(present([provider()]), { previous: "old", current: "env" });
    const previousId = account!.migratedIds![0]!.previous;
    const id = account!.id;
    const saved = {
      ...DEFAULT_QUOTA_PREFERENCES,
      pinsEdited: true,
      pins: ["offline", previousId, id],
      windows: { [id]: "weekly:secondary", [previousId]: "session:primary", offline: "other" },
    };
    expect(migrateQuotaPreferences(saved, [account!])).toEqual({
      ...saved,
      pins: ["offline", id],
      windows: { [id]: "weekly:secondary", offline: "other" },
    });
    expect(migrateQuotaPreferences(saved, [account!, { ...account!, id: previousId }])).toBe(saved);
  });

  it("ignores provider probes/catalogs but refreshes quota, account and connection changes", () => {
    const select = createQuotaAccountsSelector();
    const original = provider();
    const first = select(present([original]));
    expect(select(present([{ ...original, checkedAt: "2026-10-24T13:00:00Z", models: [] }]))).toBe(
      first,
    );
    const limits = { ...original.usageLimits!, windows: [] };
    const changed = select(present([{ ...original, usageLimits: limits }]));
    expect(changed).not.toBe(first);
    expect(changed[0]!.limits).toBe(limits);
    const renamed = select(present([{ ...original, displayName: "Other" }]));
    expect(renamed[0]!.alias).toContain("Other");
    const disconnected = select(present([original], "disconnected"));
    expect(disconnected[0]!.connected).toBe(false);
    const unavailable = select(present([{ ...original, availability: "unavailable" }]));
    expect(unavailable).not.toBe(first);
    expect(select(present([]))).toEqual([]);
    expect(select(new Map())).toEqual([]);
  });
  it("keeps a same-email ChatGPT connection visible beside the native Codex instance", () => {
    const native = provider();
    const instanceId = ProviderInstanceId.make("codex_kun");
    const managed = provider({
      instanceId,
      displayName: "ChatGPT - 坤",
      auth: { ...native.auth, subscriptionSharing: true },
      usageLimits: {
        checkedAt: native.checkedAt,
        windows: [],
        unavailable: { reason: "unsupported" },
      },
    });
    const accounts = quotaAccounts(present([native, managed]));
    expect(accounts.map((account) => account.title)).toEqual(["Codex 1", "ChatGPT - 坤"]);
    expect(quotaPins(DEFAULT_QUOTA_PREFERENCES, accounts)).toEqual(
      accounts.map((account) => account.id),
    );
    expect(quotaWindow(accounts[1]!, DEFAULT_QUOTA_PREFERENCES)).toBeNull();
    expect(
      quotaShownIds(DEFAULT_QUOTA_PREFERENCES, accounts, {
        environmentId: "env",
        instanceId,
      }).followedId,
    ).toBe(accounts[1]!.id);
  });

  it("fills an open slot in existing pins once for a new ChatGPT connection", () => {
    const native = provider();
    const managed = provider({
      instanceId: ProviderInstanceId.make("codex_kun"),
      usageLimits: {
        checkedAt: native.checkedAt,
        windows: [],
        unavailable: { reason: "unsupported" },
        externalUsage: { label: "ChatGPT usage", url: "https://chatgpt.com/#settings/Usage" },
      },
    });
    const accounts = quotaAccounts(present([native, managed]));
    const id = accounts[1]!.id;
    const old = { ...DEFAULT_QUOTA_PREFERENCES, pinsEdited: true, pins: ["one", "two", "three"] };
    const next = reconcileQuotaPreferences(old, accounts);
    expect(next.pins).toEqual(["one", "two", "three", id]);
    const unpinned = { ...next, pins: old.pins };
    expect(reconcileQuotaPreferences(unpinned, accounts)).toBe(unpinned);
    expect(reconcileQuotaPreferences({ ...old, pins: [] }, accounts).pins).toEqual([]);
    expect(
      reconcileQuotaPreferences({ ...old, pins: ["a", "b", "c", "d"] }, accounts).pins,
    ).toEqual(["a", "b", "c", "d"]);
  });

  it("does not hide an unreadable workspace behind another workspace on the same email", () => {
    const accounts = quotaAccounts(
      present([
        provider({
          instanceId: ProviderInstanceId.make("one"),
          auth: { status: "authenticated", email: "same@example.invalid", workspaceId: "one" },
        }),
        provider({
          instanceId: ProviderInstanceId.make("two"),
          auth: { status: "authenticated", email: "same@example.invalid", workspaceId: "two" },
          usageLimits: undefined,
        }),
      ]),
    );
    expect(accounts).toHaveLength(2);
    expect(accounts.filter((a) => !a.limits)).toHaveLength(1);
  });
  it("merges the same subscription across environments without exposing account identifiers", () => {
    const accounts = quotaAccounts(
      new Map([
        ...present([provider()], "connected", "a"),
        ...present([provider()], "connected", "b"),
      ]),
    );
    expect(accounts).toHaveLength(1);
    expect(JSON.stringify(accounts)).not.toContain("private@example.invalid");
    expect(quotaPins(DEFAULT_QUOTA_PREFERENCES, accounts)).toEqual([accounts[0]!.id]);
  });
  it("keeps separate accounts and workspaces", () => {
    const accounts = quotaAccounts(
      present([
        provider({
          instanceId: ProviderInstanceId.make("one"),
          auth: { status: "authenticated", email: "same@example.invalid", workspaceId: "one" },
        }),
        provider({
          instanceId: ProviderInstanceId.make("two"),
          auth: { status: "authenticated", email: "same@example.invalid", workspaceId: "two" },
        }),
      ]),
    );
    expect(accounts).toHaveLength(2);
    expect(new Set(accounts.map((a) => a.id)).size).toBe(2);
  });
  it("preserves selected windows and never silently substitutes a missing window", () => {
    const a = quotaAccounts(present([provider()]))[0]!;
    expect(quotaWindow(a, DEFAULT_QUOTA_PREFERENCES)?.kind).toBe("weekly");
    expect(
      quotaWindow(a, { ...DEFAULT_QUOTA_PREFERENCES, windows: { [a.id]: "session:primary" } })
        ?.usedPercent,
    ).toBe(28);
    expect(
      quotaWindow(a, { ...DEFAULT_QUOTA_PREFERENCES, windows: { [a.id]: "weekly:removed" } }),
    ).toBeNull();
  });
  it("keeps cached windows after probe failure, but clears unsupported quotas", () => {
    const base = provider();
    const a = quotaAccounts(
      present([
        { ...base, usageLimits: { ...base.usageLimits!, unavailable: { reason: "probeFailed" } } },
      ]),
    )[0]!;
    expect(a.failed).toBe(true);
    expect(quotaState(a, quotaWindow(a, DEFAULT_QUOTA_PREFERENCES), now)).toEqual({
      remaining: 62,
      state: "stale",
    });
    const unsupported = quotaAccounts(
      present([
        { ...base, usageLimits: { ...base.usageLimits!, unavailable: { reason: "unsupported" } } },
      ]),
    )[0]!;
    expect(
      quotaState(unsupported, quotaWindow(unsupported, DEFAULT_QUOTA_PREFERENCES), now),
    ).toEqual({ remaining: null, state: "unknown" });
  });
  it("labels offline and old snapshots without inventing a balance", () => {
    const a = quotaAccounts(present([provider()], "disconnected"))[0]!;
    expect(quotaState(a, quotaWindow(a, DEFAULT_QUOTA_PREFERENCES), now).state).toBe("stale");
    const live = { ...a, connected: true };
    // The top bar refreshes every 10 minutes while visible, so readings stay current for 30.
    expect(quotaState(live, quotaWindow(live, DEFAULT_QUOTA_PREFERENCES), now + 660000).state).toBe(
      "current",
    );
    expect(
      quotaState(live, quotaWindow(live, DEFAULT_QUOTA_PREFERENCES), now + 31 * 60_000).state,
    ).toBe("stale");
  });
  it("keeps expired values marked refresh-due instead of resetting to 100", () => {
    const a = quotaAccounts(present([provider()]))[0]!;
    const w = {
      ...quotaWindow(a, DEFAULT_QUOTA_PREFERENCES)!,
      resetsAt: new Date(now - 1).toISOString(),
    };
    expect(quotaState(a, w, now)).toEqual({ remaining: 62, state: "reset" });
  });
  it("keeps explicit empty pins and does not replace a temporarily missing pinned account", () => {
    const a = quotaAccounts(present([provider()]));
    expect(quotaPins({ ...DEFAULT_QUOTA_PREFERENCES, pinsEdited: true, pins: [] }, a)).toEqual([]);
    expect(
      quotaPins(
        {
          ...DEFAULT_QUOTA_PREFERENCES,
          pinsEdited: true,
          pins: ["gone", "gone", "a", "b", "c", "d"],
        },
        a,
      ),
    ).toEqual(["gone", "a", "b", "c"]);
  });
  it("includes unreadable enabled channels and excludes disabled ones", () => {
    const accounts = quotaAccounts(
      present([
        provider({ usageLimits: undefined }),
        provider({ instanceId: ProviderInstanceId.make("disabled"), enabled: false }),
      ]),
    );
    expect(accounts).toHaveLength(1);
    expect(quotaState(accounts[0]!, null, now)).toEqual({ remaining: null, state: "unknown" });
  });
  it("recomputes legacy automatic pins when another provider appears", () => {
    const accounts = quotaAccounts(present([provider()]));
    const base = accounts[0]!;
    const antigravity = {
      ...base,
      id: "new-google",
      driver: ProviderDriverKind.make("antigravity"),
    };
    const legacy = { ...DEFAULT_QUOTA_PREFERENCES, pins: [base.id], showNames: false };
    expect(quotaPins(legacy, [...accounts, antigravity])).toContain("new-google");
    expect(quotaPins({ ...legacy, pinsEdited: true }, [...accounts, antigravity])).toEqual([
      base.id,
    ]);
  });
  describe("two logins of one driver", () => {
    const claude = (instance: string, email: string, displayName?: string) =>
      provider({
        instanceId: ProviderInstanceId.make(instance),
        driver: ProviderDriverKind.make("claudeAgent"),
        auth: { status: "authenticated", email },
        ...(displayName ? { displayName } : {}),
      });
    const two = present([
      claude("sample-sub-a", "a@example.invalid", "Claude 示例甲"),
      claude("sample-sub-b", "b@example.invalid", "Claude 示例乙"),
    ]);

    it("titles each login by its instance name, and a lone login by its driver", () => {
      const accounts = quotaAccounts(two);
      expect(accounts.map((a) => a.title)).toEqual(["Claude 示例甲", "Claude 示例乙"]);
      expect(accounts.map((a) => a.label)).toEqual(["Claude", "Claude"]);
      expect(
        quotaAccounts(present([claude("sample-sub-a", "a@example.invalid", "Mine")]))[0]!.title,
      ).toBe("Claude");
      const unnamed = quotaAccounts(
        present([claude("one", "a@example.invalid"), claude("two", "b@example.invalid", "Claude")]),
      );
      expect(unnamed.map((a) => a.title)).toEqual(["Claude 1", "Claude 2"]);
    });

    it("follows the open thread's login, only while it has quota and the setting is on", () => {
      const accounts = quotaAccounts(two);
      const [pro2, pro3] = accounts as [(typeof accounts)[0], (typeof accounts)[0]];
      const pinned = { ...DEFAULT_QUOTA_PREFERENCES, pinsEdited: true, pins: [pro2.id] };
      const on = (instanceId: string) => ({ environmentId: "env", instanceId });
      expect(quotaShownIds(pinned, accounts, on("sample-sub-b"))).toEqual({
        ids: [pro3.id, pro2.id],
        followedId: pro3.id,
      });
      expect(quotaShownIds(pinned, accounts, on("sample-sub-a"))).toEqual({
        ids: [pro2.id],
        followedId: pro2.id,
      });
      for (const current of [
        null,
        on("unknown"),
        { environmentId: "other", instanceId: "sample-sub-b" },
      ])
        expect(quotaShownIds(pinned, accounts, current)).toEqual({
          ids: [pro2.id],
          followedId: null,
        });
      expect(
        quotaShownIds({ ...pinned, followSession: false }, accounts, on("sample-sub-b")).followedId,
      ).toBeNull();
      const noQuota = quotaAccounts(
        present([
          claude("sample-sub-a", "a@example.invalid"),
          { ...claude("sample-sub-b", "b@example.invalid"), usageLimits: undefined },
        ]),
      );
      expect(quotaShownIds(pinned, noQuota, on("sample-sub-b")).followedId).toBeNull();
    });

    it("only infers a machine for uniquely scoped instance IDs", () => {
      const accounts = quotaAccounts(two);
      const instanceId = "sample-sub-b";
      expect(quotaInstanceEnvironment(accounts, instanceId)).toBe("env");
      expect(quotaInstanceEnvironment(accounts, "unknown")).toBeNull();
      const other = quotaAccounts(
        present([claude(instanceId, "c@example.invalid")], "connected", "other"),
      );
      expect(quotaInstanceEnvironment([...accounts, ...other], instanceId)).toBeNull();
    });

    it("gives each Claude login its own limits card instead of one averaged pool", () => {
      const accounts = collectLimitAccounts(two);
      const pooled = collectLimitPools(accounts, now);
      expect(pooled).toHaveLength(1);
      expect(pooled[0]!.accounts).toHaveLength(2);
      const separate = collectLimitPools(accounts, now, {
        separateDrivers: [ProviderDriverKind.make("claudeAgent")],
      });
      expect(
        separate.flatMap((pool) => pool.accounts.map((a) => a.displayName)).toSorted(),
      ).toEqual(["Claude 示例乙", "Claude 示例甲"]);
      expect(separate.every((pool) => pool.accounts.length === 1)).toBe(true);
      expect(new Set(separate.map(limitPoolId)).size).toBe(2);
      const lone = collectLimitPools(
        collectLimitAccounts(present([claude("a", "a@example.invalid")])),
        now,
        {
          separateDrivers: [ProviderDriverKind.make("claudeAgent")],
        },
      );
      expect(lone.map(limitPoolId)).toEqual(["claudeAgent"]);
    });
  });
});

describe("quota topbar order", () => {
  it("puts the open thread's account first, then the most remaining quota, unreadable last", () => {
    const base = quotaAccounts(present([provider()]))[0]!;
    const withUsed = (id: string, used: number | null) => ({
      ...base,
      id,
      limits: {
        ...base.limits!,
        windows:
          used === null ? [] : base.limits!.windows.map((w) => ({ ...w, usedPercent: used })),
      },
    });
    const accounts = [withUsed("a", 90), withUsed("b", 20), withUsed("c", null), withUsed("d", 50)];
    const order = (followed: string | null) =>
      sortQuotaAccounts(accounts, DEFAULT_QUOTA_PREFERENCES, now, followed).map((a) => a.id);
    expect(order(null)).toEqual(["b", "d", "a", "c"]);
    expect(order("a")).toEqual(["a", "b", "d", "c"]);
  });
});

describe("the quota capsule's states", () => {
  const base = () => quotaAccounts(present([provider()]))[0]!;
  const used = (session: number, weekly: number, id = "a", title = "Claude") => {
    const account = base();
    return {
      ...account,
      id,
      title,
      driver: ProviderDriverKind.make("claudeAgent"),
      limits: {
        ...account.limits!,
        windows: account.limits!.windows.map((w) => ({
          ...w,
          usedPercent: w.kind === "session" ? session : weekly,
        })),
      },
    };
  };

  it("shows both windows for one account and one number each for three", () => {
    expect([1, 2, 3].map(quotaCapsuleLayout)).toEqual(["solo", "duo", "num"]);
    expect(quotaCapsuleWindows(used(28, 41)).map((w) => w.kind)).toEqual(["session", "weekly"]);
    expect(QUOTA_CAPSULE_MAX).toBe(3);
  });

  it("numbers two logins of one brand from their names, else their place, and never one alone", () => {
    const one = used(0, 0, "a", "示例 1 号");
    const two = used(0, 0, "b", "示例 2 号");
    expect([...quotaCapsuleBadges([two, one], [one, two])]).toEqual([
      ["b", 2],
      ["a", 1],
    ]);
    const unnamed = [used(0, 0, "x", "work@example.invalid"), used(0, 0, "y", "Team")];
    expect([...quotaCapsuleBadges(unnamed.toReversed(), unnamed)]).toEqual([
      ["y", 2],
      ["x", 1],
    ]);
    expect(quotaCapsuleBadges([one], [one, two]).size).toBe(0);
  });

  it("turns amber at 20% left or less", () => {
    expect(isQuotaLow(20)).toBe(true);
    expect(isQuotaLow(21)).toBe(false);
    expect(isQuotaLow(null)).toBe(false);
    const account = used(80, 10);
    expect(quotaCapsuleReading(account, account.limits!.windows[0]!, now)).toMatchObject({
      remaining: 20,
      low: true,
      recoversAt: null,
    });
  });

  it("says when a used-up account comes back, even if the chosen window has room", () => {
    // The default choice is the weekly window; a used-up 5-hour window still blocks the account.
    const account = used(100, 41);
    expect(quotaCapsuleHeadline(account, DEFAULT_QUOTA_PREFERENCES, now)).toMatchObject({
      remaining: 0,
      low: true,
      recoversAt: account.limits!.windows[0]!.resetsAt,
    });
    // With both used up, the later reset is when it is usable again.
    const both = used(100, 100);
    expect(quotaCapsuleHeadline(both, DEFAULT_QUOTA_PREFERENCES, now).recoversAt).toBe(
      both.limits!.windows[1]!.resetsAt,
    );
    expect(quotaCapsuleHeadline(used(28, 41), DEFAULT_QUOTA_PREFERENCES, now)).toMatchObject({
      remaining: 59,
      recoversAt: null,
    });
  });
});
