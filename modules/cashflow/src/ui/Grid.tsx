"use client";

import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Kind, Period, Report, ReportCategory, ReportItem } from "../types";
import { moneyFormat, parseAmount, periodLabel, today, total, type Money } from "./format";

export type Show = "both" | "planned" | "actual";
type Change = (method: string, path: string, body?: unknown) => Promise<unknown>;

interface GridProps {
  report: Report;
  show: Show;
  locale?: string;
  change: Change;
  onOpenEntries(item: ReportItem, period: Period): void;
  onOpenHistory(item: ReportItem): void;
}

const columnSums = (rows: number[][], length: number) =>
  Array.from({ length }, (_, i) => total(rows.map((r) => r[i] ?? 0)));

export function Grid({ report, show, locale, change, onOpenEntries, onOpenHistory }: GridProps) {
  const money = moneyFormat(report, locale);
  const { periods, categories } = report;
  const now = today();
  const currentIndex = periods.findIndex((p) => now >= p.from && now <= p.to);
  const planned = show !== "actual";
  const actual = show !== "planned";
  const span = show === "both" ? 2 : 1;
  const totalSpan = show === "both" ? 3 : 1;

  const sums = (kind: Kind, key: "planned" | "actual") =>
    columnSums(categories.filter((c) => c.kind === kind).flatMap((c) => c.items.map((i) => i[key])), periods.length);
  const income = { planned: sums("income", "planned"), actual: sums("income", "actual") };
  const expense = { planned: sums("expense", "planned"), actual: sums("expense", "actual") };
  const net = (key: "planned" | "actual") => income[key].map((x, i) => total([x, -expense[key][i]!]));

  // Bring the current period into view when the columns don't all fit.
  const scroller = useRef<HTMLDivElement>(null);
  const rangeKey = `${report.view}${periods[0]!.from}`;
  useEffect(() => {
    const box = scroller.current;
    const column = box?.querySelector<HTMLElement>("th[data-current]");
    const label = box?.querySelector<HTMLElement>("thead th");
    if (!box || !label) return;
    box.scrollLeft = column ? Math.max(0, column.offsetLeft - label.offsetWidth - column.offsetWidth) : 0;
  }, [rangeKey]);

  const figures = (values: { planned: number[]; actual: number[] }, kind: Kind | null) => (
    <>
      {periods.map((p, i) => (
        <Fragment key={p.from}>
          {planned && <td className="cf-start cf-plan">{money.cell(values.planned[i]!)}</td>}
          {actual && (
            <td className={`cf-actual ${planned ? "" : "cf-start"}`}>{money.cell(values.actual[i]!)}</td>
          )}
        </Fragment>
      ))}
      <Totals planned={total(values.planned)} actual={total(values.actual)} kind={kind} show={show} money={money} />
    </>
  );

  return (
      <div className="cf-scroll" ref={scroller} tabIndex={0} role="region" aria-label="Cash flow table">
        <table className={`cf-grid cf-by-${report.view}`}>
          <thead>
            <tr>
              <th rowSpan={show === "both" ? 2 : 1} scope="col" className="cf-label">
                <span className="cf-hidden">Item</span>
              </th>
              {periods.map((p, i) => (
                <th
                  key={p.from}
                  colSpan={span}
                  scope="colgroup"
                  className="cf-start cf-period-name"
                  data-current={i === currentIndex || undefined}
                  aria-current={i === currentIndex ? "date" : undefined}
                >
                  {periodLabel(report.view, p, locale)}
                </th>
              ))}
              <th colSpan={totalSpan} scope="colgroup" className="cf-start cf-period-name">
                Total
              </th>
            </tr>
            {show === "both" && (
              <tr className="cf-sub">
                {periods.map((p) => (
                  <Fragment key={p.from}>
                    <th scope="col" className="cf-start">Planned</th>
                    <th scope="col">Actual</th>
                  </Fragment>
                ))}
                <th scope="col" className="cf-start">Planned</th>
                <th scope="col">Actual</th>
                <th scope="col">Difference</th>
              </tr>
            )}
          </thead>

          <Chart report={report} income={income} expense={expense} span={span} totalSpan={totalSpan} money={money} locale={locale} />

          {categories.map((category) => (
            <tbody key={category.id}>
              <tr className="cf-category">
                <th scope="rowgroup" className="cf-label">{category.name}</th>
                {figures(
                  {
                    planned: columnSums(category.items.map((i) => i.planned), periods.length),
                    actual: columnSums(category.items.map((i) => i.actual), periods.length),
                  },
                  category.kind,
                )}
              </tr>
              {category.items.map((item) => (
                <tr key={item.id}>
                  <th scope="row" className="cf-label">
                    <button type="button" className="cf-name" title="Plan history" onClick={() => onOpenHistory(item)}>
                      {item.name}
                      <span className="cf-hidden">, plan history</span>
                    </button>
                    {item.archived && <span className="cf-note"> (removed)</span>}
                    {report.sources.some((s) => s.itemId === item.id && !s.counted) && (
                      <span className="cf-note"> (not counted)</span>
                    )}
                  </th>
                  {periods.map((p, i) => (
                    <Fragment key={p.from}>
                      {planned && (
                        <td className="cf-start cf-plan">
                          {report.readOnly || item.archived ? (
                            money.cell(item.planned[i]!)
                          ) : (
                            <PlanInput
                              value={item.planned[i]!}
                              committed={item.committed[i]!}
                              money={money}
                              column={i}
                              label={`Planned ${item.name}, ${periodLabel(report.view, p, locale)}`}
                              onSave={(amount) =>
                                change("PUT", "plans", {
                                  itemId: item.id,
                                  view: report.view,
                                  start: p.from,
                                  // Commitments are part of the figure shown, but are changed on their own.
                                  amount: total([amount, -item.committed[i]!]),
                                })
                              }
                            />
                          )}
                        </td>
                      )}
                      {actual && (
                        <td className={`cf-actual ${planned ? "" : "cf-start"}`}>
                          <button
                            type="button"
                            className="cf-cell"
                            aria-label={`Actual ${item.name}, ${periodLabel(report.view, p, locale)}: ${money.full(item.actual[i]!)}. Open entries`}
                            onClick={() => onOpenEntries(item, p)}
                          >
                            {item.actual[i] === 0 ? <span className="cf-zero">0</span> : money.cell(item.actual[i]!)}
                          </button>
                        </td>
                      )}
                    </Fragment>
                  ))}
                  <Totals
                    planned={total(item.planned)}
                    actual={total(item.actual)}
                    kind={category.kind}
                    show={show}
                    money={money}
                  />
                </tr>
              ))}
              {!report.readOnly && !category.archived && (
                <AddItemRow category={category} columns={periods.length * span + totalSpan} change={change} />
              )}
            </tbody>
          ))}

          <tbody className="cf-result">
            <tr>
              <th scope="row" className="cf-label">Net cash flow</th>
              {figures({ planned: net("planned"), actual: net("actual") }, null)}
            </tr>
            <tr>
              <th scope="row" className="cf-label">Closing balance</th>
              {report.closing.map((c, i) => (
                <td key={periods[i]!.from} colSpan={span} className="cf-start">
                  {c ? (
                    <>
                      <strong className={c.amount < 0 ? "cf-bad" : undefined}>{money.cell(c.amount)}</strong>
                      {c.projected && <div className="cf-note">projected</div>}
                    </>
                  ) : (
                    <span className="cf-zero">–</span>
                  )}
                </td>
              ))}
              <td colSpan={totalSpan} className="cf-start" />
            </tr>
          </tbody>
        </table>
      </div>
  );
}

function Totals(props: { planned: number; actual: number; kind: Kind | null; show: Show; money: Money }) {
  const { planned, actual, kind, show, money } = props;
  if (show !== "both") {
    return <td className="cf-start cf-total">{money.cell(show === "planned" ? planned : actual)}</td>;
  }
  const difference = total([actual, -planned]);
  const size = money.cell(Math.abs(difference));
  let text = "0";
  let bad = false;
  if (difference !== 0) {
    if (kind === "expense") {
      bad = difference > 0;
      text = `${size} ${bad ? "over" : "left"}`;
    } else {
      bad = difference < 0;
      text = `${size} ${bad ? "short" : "above"}`;
    }
  }
  return (
    <>
      <td className="cf-start cf-total cf-plan">{money.cell(planned)}</td>
      <td className="cf-total">{money.cell(actual)}</td>
      <td className={`cf-total ${bad && kind === "expense" ? "cf-bad" : ""}`}>{text}</td>
    </>
  );
}

interface PlanInputProps {
  value: number;
  /** The part of value that is commitments: the plan can't go below it here. */
  committed: number;
  money: Money;
  column: number;
  label: string;
  onSave(amount: number): Promise<unknown>;
}

function PlanInput({ value, committed, money, column, label, onSave }: PlanInputProps) {
  // null means "not being edited": show the saved value.
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  const commit = async () => {
    if (draft === null) return;
    const amount = parseAmount(draft);
    if (amount === null || amount < committed) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    if (amount !== value) await onSave(amount);
    setDraft(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setDraft(null);
      setInvalid(false);
    } else if (e.key === "Enter") {
      // Enter moves down the column, as in a spreadsheet.
      const inputs = [
        ...e.currentTarget.closest("table")!.querySelectorAll<HTMLInputElement>(`input[data-column="${column}"]`),
      ];
      const next = inputs[inputs.indexOf(e.currentTarget) + (e.shiftKey ? -1 : 1)];
      if (next) next.focus();
      else e.currentTarget.blur();
    }
  };

  return (
    <input
      className="cf-cell"
      inputMode="decimal"
      autoComplete="off"
      data-column={column}
      data-empty={value === 0 || undefined}
      aria-label={label}
      aria-invalid={invalid || undefined}
      title={
        invalid
          ? committed > 0
            ? `Commitments make up ${money.full(committed)} of this. Enter at least that, or change them on the Commitments tab.`
            : "Enter an amount of 0 or more"
          : committed > 0
            ? `Includes ${money.full(committed)} of commitments`
            : undefined
      }
      data-committed={committed > 0 || undefined}
      value={draft ?? money.cell(value)}
      onFocus={(e) => {
        if (draft === null) setDraft(value === 0 ? "" : String(value));
        const input = e.currentTarget;
        requestAnimationFrame(() => input.select());
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={onKeyDown}
    />
  );
}

function AddItemRow({ category, columns, change }: { category: ReportCategory; columns: number; change: Change }) {
  const [name, setName] = useState<string | null>(null);
  const save = async () => {
    const trimmed = name?.trim();
    if (!trimmed) return setName(null);
    if (await change("POST", "items", { categoryId: category.id, name: trimmed })) setName(null);
  };
  return (
    <tr className="cf-add">
      <th className="cf-label">
        {name === null ? (
          <button type="button" className="cf-quiet" onClick={() => setName("")} aria-label={`Add item to ${category.name}`}>
            Add item
          </button>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <input
              autoFocus
              className="cf-input"
              aria-label={`New item in ${category.name}`}
              placeholder="Item name"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setName(null)}
            />
            <button type="submit" className="cf-button">Add</button>
          </form>
        )}
      </th>
      <td colSpan={columns} />
    </tr>
  );
}

interface ChartProps {
  report: Report;
  income: { planned: number[]; actual: number[] };
  expense: { planned: number[]; actual: number[] };
  span: number;
  totalSpan: number;
  money: Money;
  locale?: string;
}

/** Bars sit in the table's own columns, so the figures underneath are their labels. */
function Chart({ report, income, expense, span, totalSpan, money, locale }: ChartProps) {
  const max = Math.max(1, ...income.planned, ...income.actual, ...expense.planned, ...expense.actual);
  const height = (amount: number) => `${(Math.max(0, amount) / max) * 100}%`;
  return (
    <tbody className="cf-chart">
      <tr>
        <th scope="row" className="cf-label">
          <ul className="cf-legend">
            <li><i className="cf-swatch cf-income" />Income</li>
            <li><i className="cf-swatch cf-expense" />Expenses</li>
            <li><i className="cf-swatch cf-planned" />Planned</li>
          </ul>
        </th>
        {report.periods.map((p, i) => (
          <td key={p.from} colSpan={span} className="cf-start">
            <div
              className="cf-bars"
              tabIndex={0}
              role="img"
              aria-label={`${periodLabel(report.view, p, locale)}: income ${money.full(income.actual[i]!)} of ${money.full(income.planned[i]!)} planned, expenses ${money.full(expense.actual[i]!)} of ${money.full(expense.planned[i]!)} planned`}
            >
              {([["income", income], ["expense", expense]] as const).map(([kind, values]) => (
                <div key={kind} className="cf-slot">
                  <div className={`cf-bar cf-${kind}`} style={{ height: height(values.actual[i]!) }} />
                  {values.planned[i]! > 0 && <div className="cf-mark" style={{ bottom: height(values.planned[i]!) }} />}
                </div>
              ))}
              <div className="cf-tip" aria-hidden>
                <b>{periodLabel(report.view, p, locale)}</b>
                {([["Income", "income", income], ["Expenses", "expense", expense]] as const).map(([label, kind, values]) => (
                  <span key={kind}>
                    <i className={`cf-swatch cf-${kind}`} />
                    {label} {money.full(values.actual[i]!)}
                    <small>of {money.full(values.planned[i]!)} planned</small>
                  </span>
                ))}
              </div>
            </div>
          </td>
        ))}
        <td colSpan={totalSpan} className="cf-start" />
      </tr>
    </tbody>
  );
}
