"use client";

import { useState, type FormEvent } from "react";
import { addDays, addMonths, monthOf, sameDayIn } from "../dates";
import type { Report, View } from "../types";
import type { Api } from "./Cashflow";
import { Dialog } from "./Dialog";
import { ItemOptions } from "./EntryForm";
import { parseAmount, today } from "./format";

const FREQUENCIES: { label: string; every: number; unit: View }[] = [
  { label: "Every week", every: 1, unit: "week" },
  { label: "Every 2 weeks", every: 2, unit: "week" },
  { label: "Every 4 weeks", every: 4, unit: "week" },
  { label: "Every month", every: 1, unit: "month" },
  { label: "Every 3 months", every: 3, unit: "month" },
  { label: "Every 6 months", every: 6, unit: "month" },
  { label: "Every year", every: 12, unit: "month" },
];

interface Props {
  report: Report;
  api: Api;
  onChanged(): Promise<void>;
  onClose(): void;
}

export function RepeatDialog({ report, api, onChanged, onClose }: Props) {
  const [itemId, setItemId] = useState("");
  const [amount, setAmount] = useState("");
  const [frequency, setFrequency] = useState(3);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(() => {
    const start = today();
    return addDays(sameDayIn(start, addMonths(monthOf(start), 12)), -1);
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const item = report.categories.flatMap((c) => c.items).find((i) => i.id === itemId);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const value = parseAmount(amount);
    if (!value || value < 0) return setMessage({ text: "Enter an amount above 0.", bad: true });
    const { every, unit } = FREQUENCIES[frequency]!;
    setBusy(true);
    try {
      const { dates } = await api<{ dates: number }>("POST", "repeat-plan", { itemId, amount: value, from, to, every, unit });
      await onChanged();
      setMessage({ text: `${item?.name} planned ${dates} ${dates === 1 ? "time" : "times"}.` });
      setAmount("");
      setItemId("");
    } catch (error) {
      setMessage({ text: (error as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Repeat a plan" onClose={onClose}>
      <form className="cf-form" onSubmit={(e) => void submit(e)}>
        <label className="cf-wide">
          Item
          <select required value={itemId} onChange={(e) => setItemId(e.target.value)}>
            <option value="" disabled>
              Choose an item
            </option>
            <ItemOptions report={report} />
          </select>
        </label>
        <label>
          Amount each time ({report.settings.currency})
          <input required inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label>
          How often
          <select value={frequency} onChange={(e) => setFrequency(Number(e.target.value))}>
            {FREQUENCIES.map((f, i) => (
              <option key={f.label} value={i}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          First date
          <input required type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          Until
          <input required type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <p className="cf-note cf-wide">
          This replaces any plan {item ? `${item.name} has` : "the item has"} between these dates. You can still change single
          weeks afterwards.
        </p>
        <button type="submit" className="cf-button cf-primary" disabled={busy}>
          Plan it
        </button>
      </form>
      {message && (
        <p className={`cf-message ${message.bad ? "cf-error" : ""}`} role={message.bad ? "alert" : "status"}>
          {message.text}
        </p>
      )}
    </Dialog>
  );
}
