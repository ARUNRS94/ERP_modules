import { z } from "zod";
import { priceLines, type DiscountType } from "./money";
import type { Columns } from "./table";
import { zMoney, zOptRef, zOptText, zPercent, zText } from "./validate";

/**
 * The priced line shared by quotations, sales orders and invoices: item, quantity, price, discount,
 * tax, and free-form attributes for variants (Type: Crib, Size: 120 x 60 cm, Colour: White).
 */
export interface DocLine {
  lineNo: number;
  itemId: string | null;
  sku: string | null;
  name: string;
  description: string | null;
  uom: string;
  quantity: number;
  unitPrice: number;
  discountType: DiscountType;
  discountValue: number;
  discountAmount: number;
  /** HSN / SAC or another tax code. */
  taxCode: string | null;
  taxRate: number;
  taxableValue: number;
  taxAmount: number;
  lineTotal: number;
  attributes: Record<string, string>;
}

export const DOC_LINE_COLUMNS: Columns<DocLine> = {
  lineNo: "int",
  itemId: "text",
  sku: "text",
  name: "text",
  description: "text",
  uom: "text",
  quantity: "num",
  unitPrice: "num",
  discountType: "text",
  discountValue: "num",
  discountAmount: "num",
  taxCode: "text",
  taxRate: "num",
  taxableValue: "num",
  taxAmount: "num",
  lineTotal: "num",
  attributes: "json",
};

/** The SQL for DocLine's columns, to paste into a module's line table. */
export const DOC_LINE_SQL = `
  line_no int not null,
  item_id text,
  sku text,
  name text not null,
  description text,
  uom text not null default 'nos',
  quantity numeric(14,3) not null check (quantity >= 0),
  unit_price numeric(14,4) not null default 0,
  discount_type text not null default 'amount' check (discount_type in ('percent', 'amount')),
  discount_value numeric(14,2) not null default 0,
  discount_amount numeric(14,2) not null default 0,
  tax_code text,
  tax_rate numeric(5,2) not null default 0,
  taxable_value numeric(14,2) not null default 0,
  tax_amount numeric(14,2) not null default 0,
  line_total numeric(14,2) not null default 0,
  attributes jsonb not null default '{}'::jsonb`;

/** A line as people enter it; the amounts are worked out by `buildLines`. */
export const zLineInput = z.object({
  itemId: zOptRef,
  sku: zOptText(60),
  name: zText(200).min(1, "Enter the item name."),
  description: zOptText(4000),
  uom: zText(16).default("nos"),
  quantity: z.number("Enter a quantity.").positive("Quantity must be above 0.").max(1e9),
  unitPrice: zMoney.min(0, "A price can't be negative."),
  discountType: z.enum(["percent", "amount"]).default("amount"),
  discountValue: zMoney.min(0, "A discount can't be negative.").default(0),
  taxCode: zOptText(20),
  taxRate: zPercent.default(0),
  attributes: z.record(z.string().max(40), z.string().max(120)).default({}),
});
export type LineInput = z.input<typeof zLineInput>;

/** Prices lines and returns them with totals, ready to store. */
export function buildLines(input: readonly z.output<typeof zLineInput>[]) {
  const totals = priceLines(input);
  const lines: DocLine[] = input.map((l, i) => {
    const r = totals.results[i]!;
    return {
      lineNo: i + 1,
      itemId: l.itemId,
      sku: l.sku,
      name: l.name,
      description: l.description,
      uom: l.uom || "nos",
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      discountType: l.discountType,
      discountValue: l.discountValue,
      discountAmount: r.discountAmount,
      taxCode: l.taxCode,
      taxRate: l.taxRate,
      taxableValue: r.taxableValue,
      taxAmount: r.taxAmount,
      lineTotal: r.lineTotal,
      attributes: l.attributes,
    };
  });
  const { results: _r, ...sums } = totals;
  return { lines, totals: sums };
}

/** "Type: Crib · Size: 120 x 60 cm · Colour: White" (empty when there are none). */
export function attributeLabel(attributes: Record<string, string> | null | undefined) {
  return Object.entries(attributes ?? {})
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join(" · ");
}

/** Copies a stored line back into input shape (for revisions, conversions and edits). */
export function lineToInput(l: DocLine): z.output<typeof zLineInput> {
  return {
    itemId: l.itemId,
    sku: l.sku,
    name: l.name,
    description: l.description,
    uom: l.uom,
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    discountType: l.discountType,
    discountValue: l.discountValue,
    taxCode: l.taxCode,
    taxRate: l.taxRate,
    attributes: l.attributes ?? {},
  };
}
