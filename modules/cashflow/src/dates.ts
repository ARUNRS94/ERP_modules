import type { Period, View } from "./types";

// Plain calendar dates as ISO strings, computed in UTC so no timezone can shift a day.
const DAY = 86_400_000;
const parse = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const format = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (iso: string, days: number) => format(parse(iso) + days * DAY);
export const daysIn = (p: Period) => (parse(p.to) - parse(p.from)) / DAY + 1;
export const monthOf = (iso: string) => iso.slice(0, 7);

export function isDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parse(value)) && format(parse(value)) === value;
}

/** month is YYYY-MM */
export function addMonths(month: string, count: number) {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export function monthPeriod(month: string): Period {
  return { from: `${month}-01`, to: addDays(`${addMonths(month, 1)}-01`, -1) };
}

/** The calendar weeks of a month, clipped at its edges so they add up to exactly that month. */
export function weeksOf(month: string, weekStart: number): Period[] {
  const { from, to } = monthPeriod(month);
  const weeks: Period[] = [];
  for (let start = from; start <= to; ) {
    const weekday = new Date(parse(start)).getUTCDay();
    const end = addDays(start, 6 - ((weekday - weekStart + 7) % 7));
    weeks.push({ from: start, to: end < to ? end : to });
    start = addDays(end, 1);
  }
  return weeks;
}

/** First month of the (financial) year containing the given month. */
export function yearStart(month: string, yearStartMonth: number) {
  return addMonths(month, -((Number(month.slice(5, 7)) - yearStartMonth + 12) % 12));
}

export function periodsFor(view: View, month: string, weekStart: number, yearStartMonth: number): Period[] {
  if (view === "week") return weeksOf(month, weekStart);
  const first = yearStart(month, yearStartMonth);
  return Array.from({ length: 12 }, (_, i) => monthPeriod(addMonths(first, i)));
}

/** Dates from `from` to `to`, every so many weeks or months. The 31st falls back to a shorter month's last day. */
export function occurrences(from: string, to: string, every: number, unit: View) {
  const dates: string[] = [];
  for (let i = 0; ; i += every) {
    const date = unit === "week" ? addDays(from, i * 7) : sameDayIn(from, addMonths(monthOf(from), i));
    if (date > to) return dates;
    dates.push(date);
  }
}

/** The same day in another month, or that month's last day if it is shorter. */
export function sameDayIn(iso: string, month: string) {
  const last = monthPeriod(month).to;
  const day = `${month}-${iso.slice(8)}`;
  return day < last ? day : last;
}
