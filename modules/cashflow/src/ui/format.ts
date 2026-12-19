import type { Period, Report, View } from "../types";

export const total = (values: number[]) => Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100;

export function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const formatDate = (iso: string, locale: string | undefined, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(asDate(iso));

export function periodLabel(view: View, p: Period, locale?: string) {
  if (view === "month") return formatDate(p.from, locale, { month: "short", year: "numeric" });
  const format = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  return p.from === p.to ? format.format(asDate(p.from)) : format.formatRange(asDate(p.from), asDate(p.to));
}

/** A week's dates, with the year unless it is this year. */
export function weekLabel(p: Period, locale?: string) {
  const label = periodLabel("week", p, locale);
  return p.from.slice(0, 4) === today().slice(0, 4) ? label : `${label} ${p.from.slice(0, 4)}`;
}

export function rangeLabel(report: Report, locale?: string) {
  const first = report.periods[0]!;
  const last = report.periods[report.periods.length - 1]!;
  if (report.view === "week") return formatDate(first.from, locale, { month: "long", year: "numeric" });
  return new Intl.DateTimeFormat(locale, { month: "short", year: "numeric", timeZone: "UTC" }).formatRange(
    asDate(first.from),
    asDate(last.from),
  );
}

export interface Money {
  /** With currency symbol, for standalone figures. */
  full(amount: number): string;
  /** Without symbol, for table cells. */
  cell(amount: number): string;
}

export function moneyFormat(report: Report, locale?: string, alsoShown: number[] = []): Money {
  // Show decimals everywhere or nowhere, so columns of figures line up.
  const values = [
    ...alsoShown,
    report.balanceToday,
    report.outlook.lowest.amount,
    report.settings.minimumBalance,
    ...report.closing.map((c) => c?.amount ?? 0),
    ...report.categories.flatMap((c) => c.items.flatMap((i) => [...i.planned, ...i.actual])),
  ];
  const digits = values.some((v) => !Number.isInteger(v)) ? 2 : 0;
  const fraction = { minimumFractionDigits: digits, maximumFractionDigits: digits };
  const full = new Intl.NumberFormat(locale, { style: "currency", currency: report.settings.currency, ...fraction });
  const cell = new Intl.NumberFormat(locale, fraction);
  return { full: (a) => full.format(a), cell: (a) => (a === 0 ? "0" : cell.format(a)) };
}

export { parseAmount } from "../csv";

export function defaultEntryDate(period: Period | undefined) {
  const now = today();
  if (!period || (now >= period.from && now <= period.to)) return now;
  return now > period.to ? period.to : period.from;
}
