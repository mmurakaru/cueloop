import * as v from "valibot";

const MAX_SELECTOR_LENGTH = 1024;
const MAX_QUOTE_LENGTH = 80;
const MAX_RAW_QUOTE_LENGTH = 100_000;

const FiniteSchema = v.pipe(v.number(), v.finite());
const ExtentSchema = v.pipe(v.number(), v.finite(), v.minValue(0));

/**
 * The DOM target an adapter may hand to cueloop. Page script controls the DOM
 * the bridge reads, so adapters parse every answer with this schema: a
 * malformed target becomes no target, the quote is whitespace-collapsed and
 * capped, and extra fields are dropped.
 */
export const BrowserTargetSchema = v.object({
  selector: v.pipe(v.string(), v.minLength(1), v.maxLength(MAX_SELECTOR_LENGTH)),
  quote: v.pipe(
    v.string(),
    v.maxLength(MAX_RAW_QUOTE_LENGTH),
    v.transform((quote) => quote.replace(/\s+/g, " ").trim().slice(0, MAX_QUOTE_LENGTH).trim()),
  ),
  rect: v.object({ x: FiniteSchema, y: FiniteSchema, width: ExtentSchema, height: ExtentSchema }),
});
