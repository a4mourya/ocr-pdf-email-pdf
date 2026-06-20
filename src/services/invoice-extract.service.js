// src/services/invoice-extract.service.js
// CommonJS – OpenAI Responses API + Zod (all top-level keys REQUIRED; nullable when unknown)

const fs = require("fs/promises");
const path = require("path");
const pdfParse = require("pdf-parse");
const OpenAI = require("openai");
const { z } = require("zod");
const { zodToJsonSchema } = require("zod-to-json-schema");
require("dotenv").config();

if (!process.env.OPENAI_API_KEY) {
  throw new Error("OPENAI_API_KEY is not set. Add it to your .env");
}

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

/* ======================= Zod schema (keys required; values can be null) ======================= */
const ZStr = z.string().nullable();
const ZNum = z.number().nullable();

const Supplier = z.object({
  name: z.string(),           // expect present
  gstin: ZStr,
  pan: ZStr,
  cin: ZStr,
  address: ZStr
});

const Party = z.object({
  name: z.string(),
  gstin: ZStr,
  pan: ZStr,
  address: ZStr,
  state: ZStr,
  state_code: ZStr
});

const Consignee = z.object({
  name: ZStr,
  address: ZStr,
  state: ZStr,
  state_code: ZStr,
  gstin: ZStr
});

const InvoiceMeta = z.object({
  number: z.string(),
  date: z.string(),           // we’ll normalize if needed
  order_number: ZStr,
  order_date: ZStr,
  irn: ZStr,
  place_of_supply: ZStr
});

const LineItem = z.object({
  description: z.string(),
  hsn_sac: ZStr,
  quantity: ZNum,
  uom: ZStr,
  rate: ZNum,
  taxable_amount: ZNum,
  igst_percent: ZNum,
  igst_amount: ZNum,
  cgst_percent: ZNum,
  cgst_amount: ZNum,
  sgst_percent: ZNum,
  sgst_amount: ZNum,
  net_amount: ZNum
});

const Totals = z.object({
  taxable_amount: ZNum,
  igst: ZNum,
  cgst: ZNum,
  sgst: ZNum,
  grand_total: ZNum,
  currency: ZStr
});

const Bank = z.object({
  name: ZStr,
  account_no: ZStr,
  ifsc: ZStr,
  branch: ZStr
});

// IMPORTANT: All top-level keys are REQUIRED, but some are NULLABLE:
const InvoiceZod = z.object({
  supplier: Supplier,
  buyer: Party,
  consignee: Consignee.nullable(),           // required + nullable
  invoice: InvoiceMeta,
  line_items: z.array(LineItem),
  totals: Totals,
  bank: Bank.nullable(),                     // required + nullable
  terms: z.array(z.string()).nullable()      // required + nullable
}).strict();

// Inline JSON Schema (no $ref) for Structured Outputs
const jsonSchema = zodToJsonSchema(InvoiceZod, {
  target: "jsonSchema7",
  $refStrategy: "none"
});

/* ================================= helpers ================================= */
function chunkText(text, maxChars = 14000) {
  if (!text || text.length <= maxChars) return [text || ""];
  const out = [];
  for (let i = 0; i < text.length; i += maxChars) out.push(text.slice(i, i + maxChars));
  return out;
}

function pickOutputText(resp) {
  if (resp && typeof resp === "object") {
    if (resp.output_text) return resp.output_text;
    if (resp.output?.[0]?.content?.[0]?.text) return resp.output[0].content[0].text;
  }
  return null;
}

/**
 * Extract one chunk via Responses API (new field: text.format + required name)
 * We require ALL top-level keys; model must output null if missing.
 */
async function extractChunk(text) {
  const response = await client.responses.create({
    model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    instructions:
      "You are an expert GST invoice parser. " +
      "Return ONLY JSON that matches the provided schema. " +
      "All top-level keys must be present. If a value is not found, use null. " +
      "Use numbers (no commas) and ISO dates (YYYY-MM-DD).",
    input: text,
    text: {
      format: {
        type: "json_schema",
        name: "invoice",          // REQUIRED by new API
        schema: jsonSchema,       // inline schema (no $ref)
        strict: true
      }
    }
  });

  const jsonString = pickOutputText(response);
  if (!jsonString) throw new Error("Model returned no output_text");
  const parsed = JSON.parse(jsonString);
  const json_parsed_inv= InvoiceZod.parse(parsed); // validate shape
  //console.log(json_parsed_inv);
 return json_parsed_inv;
}

async function mergeDeepPreferNonNull(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
  if (a && typeof a === "object" && b && typeof b === "object") {
    const out = { ...a };
    for (const k of Object.keys(b)) {
      const av = out[k]; const bv = b[k];
      if (av == null && bv != null) out[k] = bv;
      else if (Array.isArray(av) && Array.isArray(bv)) out[k] = [...av, ...bv];
      else if (typeof av === "object" && typeof bv === "object") out[k] = await mergeDeepPreferNonNull(av, bv);
    }
    return out;
  }
  return b ?? a;
}

function normalizeInvoice(obj) {
  // e.g., 15-APR-25 -> 2025-04-15
  if (obj?.invoice?.date) {
    obj.invoice.date = obj.invoice.date.replace(/(\d{2})-(\w{3})-(\d{2})/i, (m, d, mon, yy) => {
      const months = { JAN:"01", FEB:"02", MAR:"03", APR:"04", MAY:"05", JUN:"06",
                       JUL:"07", AUG:"08", SEP:"09", OCT:"10", NOV:"11", DEC:"12" };
      return `20${yy}-${months[mon.toUpperCase()] || "01"}-${d.padStart(2,"0")}`;
    });
  }
  return obj;
}

/* ================================= main ================================= */
async function extractInvoiceJsonFromPdf(pdfPath) {
  const buf = await fs.readFile(pdfPath);
  const { text } = await pdfParse(buf);

  // Save sidecar text for debugging (helps detect scanned PDFs)
  const txtPath = pdfPath.replace(/\.pdf$/i, '.txt');
  await fs.writeFile(txtPath, text || '');

  if (!text || text.trim().length < 20) {
    throw new Error(`No readable text in PDF (maybe scanned): ${path.basename(pdfPath)}`);
  }

  const chunks = chunkText(text);
  let aggregated = null;

  for (const chunk of chunks) {
    const partial = await extractChunk(chunk);
    aggregated = aggregated ? await mergeDeepPreferNonNull(aggregated, partial) : partial;
  }

  return normalizeInvoice(aggregated);
}

module.exports = { extractInvoiceJsonFromPdf };
