"use client";

import { useState, type FormEvent } from "react";
import type { Kind, Report } from "../types";
import type { Api } from "./Cashflow";
import { Dialog } from "./Dialog";
import { formatDate, parseAmount } from "./format";

interface Props {
  report: Report;
  locale?: string;
  api: Api;
  onChanged(): Promise<void>;
  onClose(): void;
}

export function SettingsDialog({ report, locale, api, onChanged, onClose }: Props) {
  const { settings, sources } = report;
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<Kind>("expense");
  const [general, setGeneral] = useState({ ...settings, openingBalance: String(settings.openingBalance), minimumBalance: String(settings.minimumBalance) });

  const run = async (text: string, method: string, path: string, body?: unknown) => {
    setMessage(null);
    try {
      await api(method, path, body);
      await onChanged();
      setMessage({ text });
      return true;
    } catch (e) {
      setMessage({ text: (e as Error).message, bad: true });
      return false;
    }
  };

  const saveGeneral = (e: FormEvent) => {
    e.preventDefault();
    const openingBalance = parseAmount(general.openingBalance);
    const minimumBalance = parseAmount(general.minimumBalance);
    if (minimumBalance === null) return setMessage({ text: "Enter the minimum balance as a number.", bad: true });
    if (openingBalance === null) return setMessage({ text: "Enter the opening balance as a number.", bad: true });
    void run("Settings saved.", "PATCH", "settings", {
      ...general,
      currency: general.currency.trim().toUpperCase(),
      openingBalance,
      minimumBalance,
    });
  };

  const rename = (path: string, before: string, input: HTMLInputElement) => {
    const name = input.value.trim();
    if (!name) input.value = before;
    else if (name !== before) void run("Name saved.", "PATCH", path, { name });
  };

  const saveClient = (input: HTMLInputElement) => {
    const name = input.value.trim();
    if (!name) input.value = report.client.name;
    else if (name !== report.client.name) void run("Client name saved.", "PATCH", "", { name });
  };

  const active = report.categories.filter((c) => !c.archived);
  const incomeItems = active.filter((c) => c.kind === "income").flatMap((c) => c.items.filter((i) => !i.archived));

  return (
    <Dialog title="Settings" onClose={onClose}>
      {message && (
        <p className={`cf-message ${message.bad ? "cf-error" : ""}`} role={message.bad ? "alert" : "status"}>
          {message.text}
        </p>
      )}

      <section>
        <h3>Client</h3>
        <div className="cf-manage-row cf-manage-category">
          <input
            className="cf-input"
            aria-label="Client name"
            defaultValue={report.client.name}
            maxLength={80}
            onBlur={(e) => saveClient(e.currentTarget)}
          />
          <button
            type="button"
            className="cf-quiet"
            onClick={() =>
              void run(
                report.client.archived ? "Client brought back." : "Client archived. Find it under Show archived in the client list.",
                "PATCH",
                "",
                { archived: !report.client.archived },
              )
            }
          >
            {report.client.archived ? "Bring back" : "Archive client"}
          </button>
        </div>
      </section>

      <section>
        <h3>Categories and items</h3>
        {active.map((category) => (
          <div key={category.id} className="cf-manage">
            <div className="cf-manage-row cf-manage-category">
              <input
                className="cf-input"
                aria-label={`Name of category ${category.name}`}
                defaultValue={category.name}
                maxLength={80}
                onBlur={(e) => rename(`categories/${category.id}`, category.name, e.currentTarget)}
              />
              <span className="cf-note">{category.kind === "income" ? "Money in" : "Money out"}</span>
              <button
                type="button"
                className="cf-quiet"
                aria-label={`Remove category ${category.name}`}
                onClick={() => void run(`${category.name} removed.`, "DELETE", `categories/${category.id}`)}
              >
                Remove
              </button>
            </div>
            {category.items.filter((i) => !i.archived).map((item) => (
              <div key={item.id} className="cf-manage-row">
                <input
                  className="cf-input"
                  aria-label={`Name of item ${item.name}`}
                  defaultValue={item.name}
                  maxLength={80}
                  onBlur={(e) => rename(`items/${item.id}`, item.name, e.currentTarget)}
                />
                <select
                  aria-label={`Category of ${item.name}`}
                  value={category.id}
                  onChange={(e) =>
                    void run(`${item.name} moved.`, "PATCH", `items/${item.id}`, { categoryId: e.target.value })
                  }
                >
                  {active.filter((c) => c.kind === category.kind).map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="cf-quiet"
                  aria-label={`Remove item ${item.name}`}
                  onClick={() => void run(`${item.name} removed. Its history is kept.`, "DELETE", `items/${item.id}`)}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        ))}
        <form
          className="cf-manage-row cf-new-category"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(`${newName.trim()} added.`, "POST", "categories", { name: newName, kind: newKind })) setNewName("");
          }}
        >
          <input
            className="cf-input"
            required
            maxLength={80}
            aria-label="New category name"
            placeholder="New category, such as Savings"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <select aria-label="New category type" value={newKind} onChange={(e) => setNewKind(e.target.value as Kind)}>
            <option value="expense">Money out</option>
            <option value="income">Money in</option>
          </select>
          <button type="submit" className="cf-button">Add category</button>
        </form>
      </section>

      {sources.length > 0 && (
        <section>
          <h3>Income from your app</h3>
          <p className="cf-note">
            If your app sends both invoices and the payments that settle them, count only one so the money isn&apos;t added twice.
          </p>
          {sources.map((s) => (
            <div key={s.source} className="cf-manage-row">
              <label className="cf-check">
                <input
                  type="checkbox"
                  checked={s.counted}
                  onChange={(e) =>
                    void run(
                      e.target.checked ? `${s.label} now count as income.` : `${s.label} no longer count as income.`,
                      "PATCH",
                      `sources/${s.source}`,
                      { counted: e.target.checked },
                    )
                  }
                />
                Count {s.label.toLowerCase()}
              </label>
              <select
                aria-label={`Item for ${s.label}`}
                value={s.itemId}
                onChange={(e) => void run(`${s.label} moved.`, "PATCH", `sources/${s.source}`, { itemId: e.target.value })}
              >
                {incomeItems.map((i) => (
                  <option key={i.id} value={i.id}>{i.name}</option>
                ))}
              </select>
            </div>
          ))}
        </section>
      )}

      <section>
        <h3>Balance and calendar</h3>
        <form className="cf-form" onSubmit={saveGeneral}>
          <label>
            Opening balance
            <input
              inputMode="decimal"
              value={general.openingBalance}
              onChange={(e) => setGeneral({ ...general, openingBalance: e.target.value })}
            />
          </label>
          <label>
            At the start of
            <input
              type="date"
              required
              value={general.openingDate}
              onChange={(e) => setGeneral({ ...general, openingDate: e.target.value })}
            />
          </label>
          <label>
            Warn me below
            <input
              inputMode="decimal"
              value={general.minimumBalance}
              onChange={(e) => setGeneral({ ...general, minimumBalance: e.target.value })}
            />
          </label>
          <label>
            Currency code
            <input
              required
              maxLength={3}
              value={general.currency}
              onChange={(e) => setGeneral({ ...general, currency: e.target.value })}
            />
          </label>
          <label>
            Week starts on
            <select value={general.weekStart} onChange={(e) => setGeneral({ ...general, weekStart: Number(e.target.value) })}>
              {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                // 2023-01-01 was a Sunday.
                <option key={d} value={d}>{formatDate(`2023-01-0${d + 1}`, locale, { weekday: "long" })}</option>
              ))}
            </select>
          </label>
          <label>
            Year starts in
            <select
              value={general.yearStartMonth}
              onChange={(e) => setGeneral({ ...general, yearStartMonth: Number(e.target.value) })}
            >
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {formatDate(`2023-${String(i + 1).padStart(2, "0")}-01`, locale, { month: "long" })}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="cf-button cf-primary">Save settings</button>
        </form>
      </section>
    </Dialog>
  );
}
