import { z } from "zod";

const realDate = (s: string) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/** Zod schemas shared by every module's request validation. */
export const zId = z.uuid("That id is not valid.");
export const zDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date as YYYY-MM-DD.")
  .refine(realDate, "Use a real date.")
  .refine((d) => d >= "1970" && d < "2200", "The date is out of range.");
export const zMoney = z.number("Enter an amount.").finite().min(-1e12, "That amount is too large.").max(1e12, "That amount is too large.");
export const zPositive = zMoney.positive("Enter an amount above 0.");
export const zQty = z.number("Enter a quantity.").finite().min(0, "A quantity can't be negative.").max(1e9, "That quantity is too large.");
export const zPercent = z.number().min(0, "Use 0 to 100.").max(100, "Use 0 to 100.");
export const zText = (max: number) => z.string().trim().max(max, `Use ${max} characters or fewer.`);
export const zName = (max = 200) => zText(max).min(1, "Enter a name.");
/** Optional text: missing, null and blank all become null. */
export const zOptText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use ${max} characters or fewer.`)
    .nullish()
    .transform((v) => v || null);
export const zOptDate = zDate.nullish().transform((v) => v ?? null);
export const zEmail = z
  .email("Enter a valid email.")
  .max(160)
  .nullish()
  .or(z.literal("").transform(() => null))
  .transform((v) => v || null);
/** Ids that other modules or the host app own: uuids, numbers or codes. */
export const zRef = z.union([z.string().trim().min(1).max(100), z.number().int().transform(String)]);
export const zOptRef = zRef.nullish().transform((v) => v ?? null);

/** Paging and search for list endpoints (from the query string). */
export const zListQuery = z.object({
  search: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});
