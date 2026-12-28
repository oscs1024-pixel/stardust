import { ZapIcon } from "~/components/stardust-icons";
import type { CSSProperties } from "react";

import { readUiLocale, uiText as copy } from "~/i18n";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import styles from "./quotaCapsule.module.css";
import {
  chatGptUsageLink,
  quotaCapsuleHeadline,
  quotaCapsuleReading,
  quotaCapsuleWindows,
  quotaWindow,
  type QuotaAccount,
  type QuotaCapsuleLayout,
  type QuotaCapsuleReading,
  type QuotaPreferences,
} from "./quotaTopbarModel";

type Window = NonNullable<ReturnType<typeof quotaWindow>>;

function windowTag(window: Window): string {
  if (window.kind === "session") {
    const hours = (window.windowDurationMins ?? 300) / 60;
    return `${hours}${readUiLocale() === "zh-CN" ? "H" : "h"}`;
  }
  return window.kind === "weekly" ? copy("wk") : copy("mo");
}

/** When a used-up account comes back: the time today, else the day. */
export function quotaRecoveryLabel(recoversAt: string, now: number): string {
  const at = new Date(recoversAt);
  if (!Number.isFinite(at.getTime())) return "0%";
  const locale = readUiLocale();
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const days = Math.floor((at.getTime() - today.getTime()) / 86_400_000);
  if (days <= 0)
    return at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  if (days === 1) return copy("Tomorrow");
  if (days < 7) return at.toLocaleDateString(locale, { weekday: "short" });
  return at.toLocaleDateString(locale, { month: "numeric", day: "numeric" });
}

function Value({ reading, now }: { readonly reading: QuotaCapsuleReading; readonly now: number }) {
  if (reading.recoversAt !== null)
    return (
      <span className={styles["time"]} data-quota-recovery="">
        {quotaRecoveryLabel(reading.recoversAt, now)}
      </span>
    );
  if (reading.remaining === null) return <>–</>;
  return (
    <>
      {reading.remaining}
      <em>%</em>
    </>
  );
}

function Ring({
  account,
  reading,
  badge,
  fast,
}: {
  readonly account: QuotaAccount;
  readonly reading: QuotaCapsuleReading;
  readonly badge: number | undefined;
  readonly fast: boolean;
}) {
  return (
    <span
      className={styles["ring"]}
      data-quota-ring=""
      data-low={reading.low || undefined}
      data-empty={reading.recoversAt !== null || undefined}
      data-unknown={reading.remaining === null || undefined}
      data-remaining={reading.remaining ?? undefined}
      data-dim={reading.state !== "current" || undefined}
      style={{ "--quota-progress": `${reading.remaining ?? 0}%` } as CSSProperties}
    >
      <ProviderInstanceIcon
        driverKind={account.driver}
        displayName={account.title}
        className={styles["logo"]!}
        iconClassName="size-3"
      />
      {badge === undefined ? null : (
        <i className={styles["badge"]} data-quota-badge="">
          {badge}
        </i>
      )}
      {fast ? <ZapIcon data-quota-fast="" className={styles["fast"]} aria-hidden /> : null}
    </span>
  );
}

/**
 * What one account shows in the 192px capsule. One account: both windows as bars. Two: both
 * windows as numbers. Three: the ring and one number.
 */
export function QuotaCapsuleChip({
  account,
  layout,
  preferences,
  now,
  badge,
  fast,
  tagged,
  keepAfterReset,
}: {
  readonly account: QuotaAccount;
  readonly layout: QuotaCapsuleLayout;
  readonly preferences: QuotaPreferences;
  readonly now: number;
  readonly badge: number | undefined;
  readonly fast: boolean;
  /** The accounts shown follow different windows, so a lone number has to name its own. */
  readonly tagged: boolean;
  readonly keepAfterReset: boolean;
}) {
  const headline = quotaCapsuleHeadline(account, preferences, now, keepAfterReset);
  const rows = quotaCapsuleWindows(account).map(({ window }) => ({
    key: window.kind,
    tag: windowTag(window),
    reading: quotaCapsuleReading(account, window, now, keepAfterReset),
  }));
  const chosen = quotaWindow(account, preferences);
  if (rows.length === 0 && chosen && headline.remaining !== null)
    rows.push({ key: chosen.kind, tag: windowTag(chosen), reading: headline });
  // The ring follows the first window; a used-up one takes it over.
  const ring =
    layout === "num"
      ? headline
      : (rows.find((row) => row.reading.recoversAt !== null)?.reading ??
        rows[0]?.reading ??
        headline);
  return (
    <span className={styles["chip"]} data-layout={layout}>
      <Ring account={account} reading={ring} badge={badge} fast={fast} />
      {chatGptUsageLink(account) ? (
        <span className={styles["message"]} data-quota-remaining="">
          {copy("View usage")}
        </span>
      ) : layout === "num" ? (
        <span
          className={styles["number"]}
          data-quota-remaining=""
          data-low={headline.low || undefined}
          data-full={headline.remaining === 100 || undefined}
        >
          {tagged && chosen && headline.remaining !== null && headline.recoversAt === null ? (
            <b>{windowTag(chosen)}</b>
          ) : null}
          <Value reading={headline} now={now} />
        </span>
      ) : rows.length === 0 ? (
        <span className={styles["message"]} data-quota-remaining="">
          {copy("Quota unavailable")}
        </span>
      ) : layout === "duo" ? (
        <span className={styles["pair"]} data-quota-remaining="">
          {rows.map((row) => (
            <span key={row.key} data-low={row.reading.low || undefined}>
              <b>{row.tag}</b>
              <Value reading={row.reading} now={now} />
            </span>
          ))}
        </span>
      ) : (
        <span className={styles["bars"]} data-quota-remaining="">
          {rows.map((row) => (
            <span key={row.key} data-low={row.reading.low || undefined}>
              <b>{row.tag}</b>
              <i>
                <u style={{ width: `${row.reading.remaining ?? 0}%` }} />
              </i>
              <s>
                <Value reading={row.reading} now={now} />
              </s>
            </span>
          ))}
        </span>
      )}
    </span>
  );
}
