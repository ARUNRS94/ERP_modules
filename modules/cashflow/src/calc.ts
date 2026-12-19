import { addDays, addMonths, daysIn, monthOf, weeksOf } from "./dates";
import type { Kind, Period } from "./types";

// All amounts here are integer hundredths.
export interface DatedAmount {
  itemId: string;
  date: string;
  amount: number;
}

/** Splits a total by weights without losing a cent. */
export function distribute(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  let seen = 0;
  let given = 0;
  return weights.map((w) => {
    seen += w;
    const upTo = Math.round((total * seen) / sum);
    const share = upTo - given;
    given = upTo;
    return share;
  });
}

/**
 * Spreads a month's plan over its weeks. Existing weekly amounts keep their
 * proportions; otherwise each week gets a share for the days it covers.
 */
export function spreadMonth(total: number, weeks: Period[], existing: DatedAmount[]) {
  const current = sumByPeriod(existing, weeks);
  const weights = current.some((x) => x > 0) ? current : weeks.map(daysIn);
  return distribute(total, weights).map((amount, i) => ({ date: weeks[i]!.from, amount }));
}

export function sumByPeriod(rows: DatedAmount[], periods: Period[]): number[] {
  return periods.map((p) => rows.reduce((sum, r) => (r.date >= p.from && r.date <= p.to ? sum + r.amount : sum), 0));
}

interface ClosingInput {
  periods: Period[];
  today: string;
  weekStart: number;
  openingDate: string;
  /** Balance at the start of `since`, which is no later than the first period or the current week. */
  startBalance: number;
  kinds: Map<string, Kind>;
  planned: DatedAmount[];
  /** Entries not tied to a commitment. */
  actual: DatedAmount[];
  /** Entries that pay or receive a commitment. They count as they are, outside the plan rule. */
  linked?: DatedAmount[];
  /** What is still to come on open commitments, dated no earlier than the current week. */
  open?: DatedAmount[];
}

/**
 * Finished weeks use what happened. From the current week on, each item is
 * expected to reach its plan, or stays at its actual amount once it passes it.
 */
export function closingBalances(input: ClosingInput) {
  const { periods, today, weekStart, openingDate, startBalance, kinds } = input;
  const sign = (itemId: string) => (kinds.get(itemId) === "income" ? 1 : -1);
  const actual = input.actual.filter((r) => r.date >= openingDate);
  const linked = (input.linked ?? []).filter((r) => r.date >= openingDate);
  const direct = [...linked, ...(input.open ?? [])];
  const currentWeek = weeksOf(monthOf(today), weekStart).find((w) => today <= w.to)!;
  const actualBefore = (date: string) =>
    [...actual, ...linked].reduce((sum, r) => (r.date < date ? sum + sign(r.itemId) * r.amount : sum), startBalance);

  const end = periods[periods.length - 1]!.to;
  const weeks: { to: string; net: number }[] = [];
  for (let month = monthOf(today); `${month}-01` <= end; month = addMonths(month, 1)) {
    for (const week of weeksOf(month, weekStart)) {
      if (week.to < currentWeek.to || week.to < openingDate) continue;
      const byItem = new Map<string, { planned: number; actual: number }>();
      const add = (rows: DatedAmount[], key: "planned" | "actual") => {
        for (const r of rows) {
          if (r.date < week.from || r.date > week.to) continue;
          const entry = byItem.get(r.itemId) ?? { planned: 0, actual: 0 };
          entry[key] += r.amount;
          byItem.set(r.itemId, entry);
        }
      };
      add(input.planned, "planned");
      add(actual, "actual");
      let net = 0;
      for (const [itemId, x] of byItem) net += sign(itemId) * (x.planned > 0 ? Math.max(x.planned, x.actual) : x.actual);
      for (const r of direct) if (r.date >= week.from && r.date <= week.to) net += sign(r.itemId) * r.amount;
      weeks.push({ to: week.to, net });
    }
  }

  const beforeCurrentWeek = actualBefore(currentWeek.from);
  return periods.map((p) => {
    if (p.to < openingDate) return null;
    if (p.to < currentWeek.from) {
      return { amount: actualBefore(addDays(p.to, 1)), projected: false };
    }
    return {
      amount: weeks.reduce((sum, w) => (w.to <= p.to ? sum + w.net : sum), beforeCurrentWeek),
      projected: true,
    };
  });
}
