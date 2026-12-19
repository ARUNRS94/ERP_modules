import type { AuditEvent, Period, Report, View } from "../types";
import { formatDate, moneyFormat, periodLabel, weekLabel } from "./format";

const SETTINGS: Record<string, string> = {
  currency: "currency",
  weekStart: "first day of the week",
  yearStartMonth: "first month of the year",
  openingBalance: "opening balance",
  openingDate: "opening date",
  minimumBalance: "low-balance limit",
};

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Turns audit events into sentences. Details hold plain values, so wording and formats follow the viewer. */
export function describer(report: Report, locale?: string) {
  const money = (amount: number) => moneyFormat(report, locale, [amount]).full(amount);
  const date = (iso: string) => formatDate(iso, locale, { day: "numeric", month: "short", year: "numeric" });
  const month = (m: string) => formatDate(`${m}-01`, locale, { month: "short", year: "numeric" });
  const period = (p: Period & { view: View }) => (p.view === "week" ? weekLabel(p, locale) : periodLabel("month", p, locale));
  const setting = (key: string, value: string | number) => {
    if (key === "weekStart") return formatDate(`2023-01-0${Number(value) + 1}`, locale, { weekday: "long" });
    if (key === "yearStartMonth") return formatDate(`2023-${String(value).padStart(2, "0")}-01`, locale, { month: "long" });
    if (key === "openingDate") return date(String(value));
    return key === "currency" ? String(value) : money(Number(value));
  };

  return function describe({ action, details: d }: AuditEvent): string {
    switch (action) {
      case "plan.start":
        return `${d.item}: plan recorded when history was switched on`;
      case "plan.set":
        return `${d.item}: plan for ${period(d.period)} changed from ${money(d.before)} to ${money(d.after)}`;
      case "plan.move":
        return `${d.item}: ${money(d.amount)} of the plan moved from ${period(d.from)} to ${period(d.to)}`;
      case "plan.copy":
        return `${d.item}: plan copied from ${month(d.from)} to ${d.to.map(month).join(", ")}`;
      case "plan.repeat":
        return `${d.item}: ${money(d.amount)} planned every ${d.every === 1 ? d.unit : `${d.every} ${d.unit}s`} from ${date(d.from)} to ${date(d.to)}`;
      case "plan.restore":
        return `${d.item}: plan restored from version ${d.version}`;
      case "commitment.add":
        return `${d.reference}${d.party ? ` (${d.party})` : ""}: ${money(d.amount)} of ${d.item} planned for ${date(d.date)}`;
      case "commitment.move":
        return `${d.reference}: ${money(d.amount)} pushed from ${date(d.from)} to ${date(d.to)}`;
      case "commitment.pay":
        return `${d.reference}: ${money(d.amount)} recorded on ${date(d.date)}, due ${date(d.dueDate)}${d.left > 0 ? `, ${money(d.left)} left` : ""}`;
      case "commitment.cancel":
        return `${d.reference}: cancelled`;
      case "commitment.reopen":
        return `${d.reference}: reopened`;
      case "commitment.update": {
        const { before: b, after: a } = d;
        const changes = Object.keys(a).map((k) =>
          k === "amount" ? `amount from ${money(b[k])} to ${money(a[k])}` : `${k} from "${b[k]}" to "${a[k]}"`,
        );
        return `${d.reference}: changed ${changes.join(", ")}`;
      }
      case "client.add":
        return `Client ${d.name} added`;
      case "client.rename":
        return `Client renamed from ${d.before} to ${d.after}`;
      case "client.archive":
        return `Client ${d.name} archived`;
      case "client.restore":
        return `Client ${d.name} brought back from the archive`;
      case "entry.add":
        return `${d.item}: entry of ${money(d.amount)} on ${date(d.date)} added${d.note ? ` (${d.note})` : ""}`;
      case "entry.delete":
        return `${d.item}: entry of ${money(d.amount)} on ${date(d.date)} deleted${d.note ? ` (${d.note})` : ""}`;
      case "entry.update": {
        const { before: b, after: a } = d;
        const changes = [
          b.item !== a.item && `item from ${b.item} to ${a.item}`,
          b.amount !== a.amount && `amount from ${money(b.amount)} to ${money(a.amount)}`,
          b.date !== a.date && `date from ${date(b.date)} to ${date(a.date)}`,
          b.note !== a.note && `note from "${b.note}" to "${a.note}"`,
        ].filter(Boolean);
        return `${b.item}: entry of ${money(b.amount)} on ${date(b.date)} changed: ${changes.join(", ")}`;
      }
      case "entry.import":
        return `${plural(d.added, "entry", "entries")} imported from a file${d.skipped ? `, ${d.skipped} skipped as already recorded` : ""}`;
      case "item.add":
        return `${d.item}: item added to ${d.category}`;
      case "item.rename":
        return `Item ${d.before} renamed to ${d.after}`;
      case "item.move":
        return `${d.item}: item moved from ${d.before} to ${d.after}`;
      case "item.remove":
        return `${d.item}: item removed, with its future plans`;
      case "category.add":
        return `Category ${d.category} added (${d.kind === "income" ? "money in" : "money out"})`;
      case "category.rename":
        return `Category ${d.before} renamed to ${d.after}`;
      case "category.remove":
        return `Category ${d.category} removed`;
      case "settings.update":
        return `Settings changed: ${Object.keys(d.after)
          .map((k) => `${SETTINGS[k] ?? k} from ${setting(k, d.before[k])} to ${setting(k, d.after[k])}`)
          .join(", ")}`;
      case "income.receive": {
        const label = report.sources.find((s) => s.source === d.source)?.label ?? d.source;
        const counts = (["added", "updated", "removed"] as const).filter((k) => d[k] > 0).map((k) => `${d[k]} ${k}`);
        const only = d.records.length === 1 ? d.records[0] : null;
        const detail = only
          ? `: ${only.externalId}, ${only.change === "updated" ? `${money(only.before)} to ${money(only.after)}` : money(only.after ?? only.before)}`
          : "";
        return `${label} from your app: ${counts.join(", ")}${detail}`;
      }
      case "income.setting": {
        const changes = [
          d.counted !== undefined && (d.counted ? "now counted as income" : "no longer counted as income"),
          d.item && `shown under ${d.item}`,
        ].filter(Boolean);
        return `${d.label}: ${changes.join(", ")}`;
      }
      default:
        return action; // written by a newer version of the module
    }
  };
}

export const formatTime = (iso: string, locale?: string) =>
  new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(
    new Date(iso),
  );
