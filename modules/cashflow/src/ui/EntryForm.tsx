"use client";

import { useState } from "react";
import type { EntryInput, Report } from "../types";
import { parseAmount } from "./format";

export function ItemOptions({ report, keep }: { report: Report; keep?: string }) {
  return report.categories.map((c) => (
    <optgroup key={c.id} label={c.name}>
      {c.items
        .filter((i) => !i.archived || i.id === keep)
        .map((i) => (
          <option key={i.id} value={i.id}>
            {i.name}
          </option>
        ))}
    </optgroup>
  ));
}

interface Props {
  report: Report;
  initial: EntryInput | { itemId: string; date: string; amount?: undefined; note?: undefined };
  /** Leave out the item choice when the dialog is already about one item. */
  fixedItem?: boolean;
  submitLabel: string;
  busy: boolean;
  onInvalid(message: string): void;
  /** Resolves to true once saved. */
  onSubmit(entry: EntryInput): Promise<boolean>;
  onCancel?(): void;
}

/** Give it a new `key` to start over with different initial values. */
export function EntryForm({ report, initial, fixedItem, submitLabel, busy, onInvalid, onSubmit, onCancel }: Props) {
  const [itemId, setItemId] = useState(initial.itemId);
  const [date, setDate] = useState(initial.date);
  const [amount, setAmount] = useState(initial.amount === undefined ? "" : String(initial.amount));
  const [note, setNote] = useState(initial.note ?? "");

  return (
    <form
      className="cf-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const value = parseAmount(amount);
        if (!value) return onInvalid("Enter an amount other than 0. Use a minus sign for a refund.");
        if (await onSubmit({ itemId, date, amount: value, note })) {
          setAmount("");
          setNote("");
        }
      }}
    >
      {!fixedItem && (
        <label className="cf-wide">
          Item
          <select required value={itemId} onChange={(e) => setItemId(e.target.value)}>
            <option value="" disabled>
              Choose an item
            </option>
            <ItemOptions report={report} keep={initial.itemId} />
          </select>
        </label>
      )}
      <label>
        Amount ({report.settings.currency})
        <input required inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <label>
        Date
        <input required type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className="cf-wide">
        Note (optional)
        <input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <button type="submit" className="cf-button cf-primary" disabled={busy}>
        {submitLabel}
      </button>
      {onCancel && (
        <button type="button" className="cf-button" onClick={onCancel}>
          Cancel
        </button>
      )}
    </form>
  );
}
