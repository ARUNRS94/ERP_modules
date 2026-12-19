/** Rounding and totals shared by every document (quotations, orders, invoices, POs, bills). */

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const round3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;
export const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

/** Reads a number from anything a driver or form may hand over ("12.50", 12.5, null). Bad input is 0. */
export const num = (value: unknown): number => {
  if (value === null || value === undefined || value === "") return 0;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
};

export const sum = (values: readonly number[]) => round2(values.reduce((a, b) => a + b, 0));

/** Amounts closer than this are treated as equal (half a paisa / cent). */
export const EPSILON = 0.005;

export type DiscountType = "percent" | "amount";

export interface PriceInput {
  quantity: number;
  unitPrice: number;
  discountType?: DiscountType;
  discountValue?: number;
  /** Tax % (GST, VAT or sales tax). */
  taxRate?: number;
}

export interface PriceResult {
  gross: number;
  discountAmount: number;
  taxableValue: number;
  taxAmount: number;
  lineTotal: number;
}

/** Prices exclude tax. The discount comes off the line's gross before tax, and never exceeds it. */
export function priceLine(line: PriceInput): PriceResult {
  const gross = round2(num(line.quantity) * num(line.unitPrice));
  const value = num(line.discountValue);
  let discountAmount = line.discountType === "percent" ? round2((gross * value) / 100) : round2(value);
  discountAmount = Math.min(Math.max(discountAmount, 0), gross);
  const taxableValue = round2(gross - discountAmount);
  const taxAmount = round2((taxableValue * num(line.taxRate)) / 100);
  return { gross, discountAmount, taxableValue, taxAmount, lineTotal: round2(taxableValue + taxAmount) };
}

export interface Totals {
  subtotal: number;
  discountTotal: number;
  taxableTotal: number;
  taxTotal: number;
  grandTotal: number;
}

export function priceLines(lines: readonly PriceInput[]): { results: PriceResult[] } & Totals {
  const results = lines.map(priceLine);
  const taxableTotal = sum(results.map((r) => r.taxableValue));
  const taxTotal = sum(results.map((r) => r.taxAmount));
  return {
    results,
    subtotal: sum(results.map((r) => r.gross)),
    discountTotal: sum(results.map((r) => r.discountAmount)),
    taxableTotal,
    taxTotal,
    grandTotal: round2(taxableTotal + taxTotal),
  };
}

/** Splits tax into Indian GST heads: IGST between states, CGST + SGST within one. */
export function splitTax(taxAmount: number, interState: boolean) {
  if (interState) return { cgst: 0, sgst: 0, igst: round2(taxAmount) };
  const cgst = round2(taxAmount / 2);
  return { cgst, sgst: round2(taxAmount - cgst), igst: 0 };
}

/** True when both states are known and differ. */
export function isInterState(homeState?: string | null, partyState?: string | null) {
  if (!homeState || !partyState) return false;
  return homeState.trim().toLowerCase() !== partyState.trim().toLowerCase();
}

/** Rounds a grand total to whole currency units, returning the adjustment (e.g. -0.40). */
export function roundOff(total: number) {
  const rounded = Math.round(total);
  return { rounded, adjustment: round2(rounded - total) };
}
