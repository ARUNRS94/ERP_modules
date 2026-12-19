import { isDate } from "./dates";
import type { Entry, EntryInput, Kind } from "./types";

export interface CsvItem {
  id: string;
  name: string;
  category: string;
  kind: Kind;
}

/** Reads what a person typed ("1,200.50"). Returns null if it isn't an amount. */
export function parseAmount(text: string) {
  const cleaned = text.replace(/[\s,'  ]/g, "");
  if (cleaned === "") return 0;
  return /^-?(\d+\.?\d*|\.\d+)$/.test(cleaned) ? Math.round(Number(cleaned) * 100) / 100 : null;
}

// A spreadsheet runs cells that start like this as formulas, so text ones get a leading apostrophe.
const FORMULA = /^[=+\-@\t\r]/;
const quote = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
const textCell = (value: string) => quote(FORMULA.test(value) ? `'${value}` : value);
const unescapeText = (value: string) => (value[0] === "'" && FORMULA.test(value.slice(1)) ? value.slice(1) : value);

export function entriesToCsv(entries: Entry[], items: CsvItem[]) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const lines = entries.map((e) => {
    const item = byId.get(e.itemId);
    return [
      e.date,
      textCell(item?.name ?? ""),
      textCell(item?.category ?? ""),
      item?.kind === "income" ? "Money in" : "Money out",
      e.amount.toFixed(2),
      textCell(e.note),
    ].join(",");
  });
  // The byte order mark makes Excel read the file as UTF-8.
  return `﻿${["Date,Item,Category,Type,Amount,Note", ...lines].join("\r\n")}\r\n`;
}

/** Splits CSV text into rows, skipping blank ones. Accepts commas, semicolons or tabs. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^﻿/, "");
  const header = source.split(/\r?\n/, 1)[0]!;
  const separator = [",", ";", "\t"].reduce((a, b) => (header.split(b).length > header.split(a).length ? b : a));
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim())) rows.push(row);
    row = [];
    cell = "";
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (source[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === separator) {
      row.push(cell);
      cell = "";
    } else if (c === "\n") endRow();
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) endRow();
  return rows;
}

function readDate(text: string, dayFirst: boolean) {
  const parts = /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})$/.exec(text.trim());
  if (!parts) return null;
  const [, a, b, c] = parts as unknown as [string, string, string, string];
  let iso: string;
  if (a.length === 4) iso = `${a}-${b.padStart(2, "0")}-${c.padStart(2, "0")}`;
  else {
    const year = c.length === 2 ? `20${c}` : c;
    const [day, month] = dayFirst ? [a, b] : [b, a];
    iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  return isDate(iso) ? iso : null;
}

export interface CsvOptions {
  /** Whether 03/04/2026 means 3 April. Dates that start with the year are read either way. */
  dayFirst: boolean;
  /** The item for rows that don't name one. Empty for none. */
  fallbackItemId: string;
}

/** Turns a CSV file into entries, and describes every row it can't use. */
export function csvToEntries(text: string, items: CsvItem[], { dayFirst, fallbackItemId }: CsvOptions) {
  const [header = [], ...rows] = parseCsv(text);
  const names = header.map((h) => h.trim().toLowerCase());
  const column = (...wanted: string[]) => {
    const exact = names.findIndex((n) => wanted.includes(n));
    return exact >= 0 ? exact : names.findIndex((n) => wanted.some((w) => n.startsWith(`${w} `) || n.endsWith(` ${w}`)));
  };
  const dateAt = column("date");
  const amountAt = column("amount");
  const itemAt = column("item");
  const noteAt = column("note", "notes", "description", "details", "narration");
  const entries: EntryInput[] = [];
  const problems: string[] = [];
  if (dateAt < 0 || amountAt < 0) {
    return { entries, problems: ["The first row must have column names, including Date and Amount."] };
  }

  const idByName = new Map(items.map((i) => [i.name.trim().toLowerCase(), i.id]));
  rows.forEach((row, index) => {
    const fail = (reason: string) => problems.push(`Row ${index + 2}: ${reason}`);
    const date = readDate(row[dateAt] ?? "", dayFirst);
    const amount = parseAmount(row[amountAt] ?? "");
    const itemName = unescapeText((row[itemAt] ?? "").trim());
    const itemId = itemName ? idByName.get(itemName.toLowerCase()) : fallbackItemId;
    if (!date) fail(`"${row[dateAt] ?? ""}" is not a date.`);
    else if (!amount) fail(`"${row[amountAt] ?? ""}" is not an amount.`);
    else if (!itemId) fail(itemName ? `there is no item called "${itemName}".` : "no item is given.");
    else entries.push({ itemId, date, amount, note: unescapeText((row[noteAt] ?? "").trim()).slice(0, 500) });
  });
  return { entries, problems };
}
