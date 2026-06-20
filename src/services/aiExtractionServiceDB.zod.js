// src/services/aiExtractionServiceDB.zod.js
const OpenAI = require('openai');
const { z } = require('zod');
const { setTimeout: sleep } = require('timers/promises');
const { extractByAliases } = require('./aliasExtractorDB');
require('dotenv').config({ override: true });

if (!process.env.OPENAI_API_KEY) throw new Error('Missing OPENAI_API_KEY');

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  maxRetries: 0, // we handle retries ourselves
});

/* ───────────────────────────────── helper: dynamic import for CJS ───────────────────────────────── */
async function getZodTextFormat() {
  const mod = await import('openai/helpers/zod');
  return mod.zodTextFormat;
}

/* ───────────────────────────────── Canonical schema ─────────────────────────────────
   Use a coercing Num that tolerates strings like "1,234.50" and blanks → null.
*/
const Txt = z.string().nullable();
const Num = z.preprocess((v) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v;
  const n = Number(String(v).replace(/[, ]/g, ''));
  return Number.isFinite(n) ? n : null;
}, z.number().nullable());

const Supplier = z.object({ name: Txt, gstin: Txt, cin: Txt, pan: Txt });
const Invoice  = z.object({ number: Txt, date: Txt, irn: Txt });
const Order    = z.object({ number: Txt, date: Txt }).nullable();
const Buyer    = z.object({ name: Txt, address: Txt, state: Txt, stateCode: Txt, gstin: Txt, pan: Txt });
const Item     = z.object({
  description: Txt, hsn: Txt, qty: Num, uom: Txt, rate: Num, taxable: Num,
  igstPercent: Num, igstAmount: Num, cgstPercent: Num, cgstAmount: Num,
  sgstPercent: Num, sgstAmount: Num, netAmount: Num
});
const Totals   = z.object({ quantity: Num, taxable: Num, igst: Num, cgst: Num, sgst: Num, grandTotal: Num });
const Bank     = z.object({ companyName: Txt, bankName: Txt, accountNo: Txt, ifsc: Txt, branch: Txt }).nullable();

const InvoiceSchema = z.object({
  supplier: Supplier,
  invoice:  Invoice,
  order:    Order,
  buyer:    Buyer,
  items:    z.array(Item),
  totals:   Totals,
  bank:     Bank,
});

/* ───────────────────────────────── Additional format schemas ───────────────────────────────── */
const GstInvoiceSchema = InvoiceSchema;

const SimpleItem = z.object({
  description: Txt, qty: Num, uom: Txt, rate: Num, netAmount: Num,
  hsn: Txt, taxable: Num,
  igstPercent: Num, igstAmount: Num, cgstPercent: Num, cgstAmount: Num, sgstPercent: Num, sgstAmount: Num,
});
const SimpleTotals = z.object({
  quantity: Num, taxable: Num, igst: Num, cgst: Num, sgst: Num, grandTotal: Num
});
const SimpleInvoiceSchema = z.object({
  supplier: z.object({ name: Txt, gstin: Txt, cin: Txt, pan: Txt }),
  invoice:  z.object({ number: Txt, date: Txt, irn: Txt }),
  order:    Order,
  buyer:    z.object({ name: Txt, address: Txt, state: Txt, stateCode: Txt, gstin: Txt, pan: Txt }),
  items:    z.array(SimpleItem),
  totals:   SimpleTotals,
  bank:     Bank,
});

const VatItem = z.object({
  description: Txt, hsn: Txt, qty: Num, uom: Txt, rate: Num, taxable: Num,
  vatPercent: Num, vatAmount: Num,
  netAmount: Num,
  igstPercent: Num, igstAmount: Num, cgstPercent: Num, cgstAmount: Num, sgstPercent: Num, sgstAmount: Num,
});
const VatTotals = z.object({
  quantity: Num, taxable: Num, vat: Num, grandTotal: Num,
  igst: Num, cgst: Num, sgst: Num,
});
const VatInvoiceSchema = z.object({
  supplier: z.object({ name: Txt, gstin: Txt, cin: Txt, pan: Txt }),
  invoice:  z.object({ number: Txt, date: Txt, irn: Txt }),
  order:    Order,
  buyer:    z.object({ name: Txt, address: Txt, state: Txt, stateCode: Txt, gstin: Txt, pan: Txt }),
  items:    z.array(VatItem),
  totals:   VatTotals,
  bank:     Bank,
});

/* ───────────────────────────────── Registry ───────────────────────────────── */
const SCHEMAS = [
  { id: 'gst',     schema: GstInvoiceSchema,     normalizer: normalizeGstToCanonical },
  { id: 'simple',  schema: SimpleInvoiceSchema,  normalizer: normalizeSimpleToCanonical },
  { id: 'vat',     schema: VatInvoiceSchema,     normalizer: normalizeVatToCanonical },
];

/* ───────────────────────────────── Detection (improved) ───────────────────────────────── */
function normalizeForDetect(s = '') {
  return s.replace(/\u00A0/g, ' '); // NBSP → space
}
function detectFormat(rawText) {
  const has = (rx) => rx.test(rawText);
  if (
    has(/\bGSTIN\b/i) ||
    has(/\bHSN\b/i) ||
    has(/\bIRN\b/i) ||
    has(/\b(?:IGST|CGST|SGST)\b/i)
  ) return 'gst';

  if (
    has(/\bVAT\b/i) ||
    has(/\b(?:IBAN|SWIFT|BIC)\b/i) ||
    has(/\b(?:USD|EUR|GBP|AED|SAR|JPY|CNY|AUD|CAD|CHF|INR)\b/i) ||
    has(/[₹]/)
  ) return 'vat';

  return 'simple';
}

/* ───────────────────────────────── Throttle + 429 handling ───────────────────────────────── */
let lastCall = 0;
const MIN_GAP_MS = 22_000;

async function gate() {
  const wait = Math.max(0, lastCall + MIN_GAP_MS - Date.now());
  if (wait) await sleep(wait);
}

function nextWaitMsFromHeaders(headers) {
  if (!headers) return null;

  // Works with fetch Headers or Axios header object
  const getHeader = (k) => {
    if (typeof headers.get === 'function') return headers.get(k);
    const v = headers[k] || headers[k?.toLowerCase()];
    return Array.isArray(v) ? v[0] : v;
  };

  const ra = getHeader('retry-after');
  if (ra && !Number.isNaN(Number(ra))) return Number(ra) * 1000;

  const reset = getHeader('x-ratelimit-reset-requests');
  if (reset && !Number.isNaN(Number(reset))) return Number(reset); // sometimes ms
  return null;
}

/* ───────────────────────────────── Helpers ───────────────────────────────── */
function safeNum(n) {
  if (n === null || n === undefined || n === '') return null;
  if (typeof n === 'number') return Number.isFinite(n) ? n : null;
  const f = Number(String(n).replace(/[, ]/g, ''));
  return Number.isFinite(f) ? f : null;
}

function normalizeItemsToCanonical(items) {
  return (items || []).map(it => ({
    description: it.description ?? null,
    hsn: it.hsn ?? null,
    qty: safeNum(it.qty),
    uom: it.uom ?? null,
    rate: safeNum(it.rate),
    taxable: safeNum(it.taxable),
    igstPercent: safeNum(it.igstPercent),
    igstAmount: safeNum(it.igstAmount),
    cgstPercent: safeNum(it.cgstPercent),
    cgstAmount: safeNum(it.cgstAmount),
    sgstPercent: safeNum(it.sgstPercent),
    sgstAmount: safeNum(it.sgstAmount),
    netAmount: safeNum(it.netAmount),
  }));
}

function rollupTotalsFromItems(items) {
  const acc = { quantity: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0, grandTotal: 0 };
  for (const it of items) {
    acc.quantity   += safeNum(it.qty)        ?? 0;
    acc.taxable    += safeNum(it.taxable)    ?? 0;
    acc.igst       += safeNum(it.igstAmount) ?? 0;
    acc.cgst       += safeNum(it.cgstAmount) ?? 0;
    acc.sgst       += safeNum(it.sgstAmount) ?? 0;
    acc.grandTotal += safeNum(it.netAmount)  ?? 0;
  }
  // keep legitimate zeros as zeros
  return acc;
}

/* ───────────────────────────────── Normalizers ───────────────────────────────── */
function normalizeGstToCanonical(obj) {
  const items = normalizeItemsToCanonical(obj.items);
  const totals = {
    quantity: safeNum(obj.totals?.quantity),
    taxable:  safeNum(obj.totals?.taxable),
    igst:     safeNum(obj.totals?.igst),
    cgst:     safeNum(obj.totals?.cgst),
    sgst:     safeNum(obj.totals?.sgst),
    grandTotal: safeNum(obj.totals?.grandTotal),
  };
  const needsRoll = [totals.quantity, totals.taxable, totals.igst, totals.cgst, totals.sgst, totals.grandTotal]
    .every(v => v == null);
  const rolled = needsRoll ? rollupTotalsFromItems(items) : totals;

  return {
    supplier: obj.supplier ?? { name: null, gstin: null, cin: null, pan: null },
    invoice:  obj.invoice ?? { number: null, date: null, irn: null },
    order:    obj.order ?? null,
    buyer:    obj.buyer ?? { name: null, address: null, state: null, stateCode: null, gstin: null, pan: null },
    items,
    totals: rolled,
    bank:    obj.bank ?? null,
  };
}

function normalizeSimpleToCanonical(obj) {
  const items0 = normalizeItemsToCanonical(obj.items);
  const items = items0.map(it => {
    const taxable   = it.taxable ?? ((it.qty != null && it.rate != null) ? safeNum(it.qty * it.rate) : it.taxable);
    const netAmount = it.netAmount ?? taxable ?? null;
    return { ...it, taxable, netAmount };
  });
  const totals = rollupTotalsFromItems(items);
  return {
    supplier: obj.supplier ?? { name: null, gstin: null, cin: null, pan: null },
    invoice:  obj.invoice ?? { number: null, date: null, irn: null },
    order:    obj.order ?? null,
    buyer:    obj.buyer ?? { name: null, address: null, state: null, stateCode: null, gstin: null, pan: null },
    items,
    totals,
    bank: obj.bank ?? null,
  };
}

function normalizeVatToCanonical(obj) {
  const items = (obj.items || []).map(it => {
    const vatAmount  = safeNum(it.vatAmount);
    const vatPercent = safeNum(it.vatPercent);
    const taxable    = safeNum(it.taxable) ?? ((it.qty != null && it.rate != null) ? safeNum(it.qty * it.rate) : null);
    return {
      description: it.description ?? null,
      hsn: it.hsn ?? null,
      qty: safeNum(it.qty),
      uom: it.uom ?? null,
      rate: safeNum(it.rate),
      taxable,
      igstPercent: vatPercent,
      igstAmount: vatAmount,
      cgstPercent: null,
      cgstAmount: null,
      sgstPercent: null,
      sgstAmount: null,
      netAmount: safeNum(it.netAmount) ?? ((taxable != null && vatAmount != null) ? safeNum(taxable + vatAmount) : null),
    };
  });
  const totals = rollupTotalsFromItems(items);
  return {
    supplier: obj.supplier ?? { name: null, gstin: null, cin: null, pan: null },
    invoice:  obj.invoice ?? { number: null, date: null, irn: null },
    order:    obj.order ?? null,
    buyer:    obj.buyer ?? { name: null, address: null, state: null, stateCode: null, gstin: null, pan: null },
    items,
    totals,
    bank: obj.bank ?? null,
  };
}

/* ───────────────────────────────── Core model call using any schema ───────────────────────────────── */
async function extractWithSchema(rawText, zodSchema) {
  const zodTextFormat = await getZodTextFormat();
  const MAX_CHARS = 120_000;
  const snippet = rawText.length > MAX_CHARS ? rawText.slice(0, MAX_CHARS) : rawText;

  // const prompt = [
  //   'You are an extraction system.',
  //   'Return ONLY JSON matching the schema precisely.',
  //   'Use null for unknown fields. Do not omit fields.',
  //   '---',
  //   snippet
  // ].join('\n');

  const prompt = [
  'You are an advanced invoice extraction engine. Return ONLY JSON that matches the schema provided.',
  'Use null for unknown fields. Never guess values.',
  '',

  // --- ITEM DESCRIPTION FIX (stronger rules) ---
  'For items[i].description:',
  '- Copy the description text EXACTLY as it appears in the invoice row,',
  '  including all numbers, codes, slashes, dashes, model identifiers, etc.',
  '- Do NOT drop trailing codes or numbers even if they look like HSN or quantity.',
  '- The description must include everything from the start of the item row',
  '  up to (but NOT including) the HSN code.',
  '- If the description spans multiple lines, join them with a single space.',
  '',
  'Example (very important):',
  '  Raw row (simplified):',
  '  "01 TEX ROVING SE1200/717458/T30 SE1200 1200 998313 131 No 14,541.00 ..."',
  '  Then you MUST set:',
  '    description = "TEX ROVING SE1200/717458/T30 SE1200 1200"',
  '    hsn         = 998313',
  '    qty         = 131',
  '    uom         = "No"',
  '    rate        = 14541',
  '',
  // --- HSN FIX ---
  'HSN must ALWAYS be a 4–8 digit code (e.g., 998313).',
  'Do NOT use quantity, rate, or any random numeric value as HSN.',
  'Alphanumeric codes like "SE1200" belong in description, NOT in HSN.',
  '',
  // --- QTY FIX ---
  'Quantity (qty) must ALWAYS be the number that appears immediately BEFORE the UOM',
  'label (such as No, Nos, PCS, KG, LTR, MTR).',
  'Do NOT use rate or HSN as quantity.',
  'If the number before UOM is unclear or missing, set qty to null.',
  '',
  // --- UOM FIX ---
  'UOM should be the unit specifier (e.g., No, Nos, PCS, KG).',
  '',
  // --- RATE FIX ---
  'Rate is the numeric value under the Rate/Price column. Do NOT take numbers from the description.',
  '',
  // --- SAFETY RULES ---
  'If there is any ambiguity between Qty / Rate / HSN, return null for that numeric field,',
  'but NEVER trim or shorten the description. Description must remain a faithful copy of the text.',
  'Output clean numeric values without commas.',
  '',
  '--- ORIGINAL TEXT BELOW ---',
  snippet
].join('\n');

  const MAX_RETRIES = 5;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    await gate();
    try {
      lastCall = Date.now();

      if (typeof client.responses.parse === 'function') {
        const resp = await client.responses.parse({
          model: 'gpt-4o-mini',
          input: prompt,
          text: { format: zodTextFormat(zodSchema, 'invoice') },
        });
        return resp.output_parsed;
      }

      const resp = await client.responses.create({
        model: 'gpt-4o-mini',
        input: prompt,
        text: { format: zodTextFormat(zodSchema, 'invoice') },
      });
      if (resp.output_parsed) return resp.output_parsed;
      return JSON.parse(resp.output_text);

    } catch (err) {
      if (err.status !== 429 || attempt === MAX_RETRIES) throw err;
      const hinted = nextWaitMsFromHeaders(err.headers || err.response?.headers);
      const backoff = hinted ?? (20_000 * Math.pow(1.5, attempt) + Math.floor(Math.random() * 1000));
      await sleep(backoff);
    }
  }
}

/* ───────────────────────────────── Multi-format → canonical ───────────────────────────────── */
async function extractMultiFormatToCanonical(rawText) {
  const textForDetect = normalizeForDetect(rawText);
  const first = detectFormat(textForDetect);
  const tryOrder = [
    ...SCHEMAS.filter(s => s.id === first),
    ...SCHEMAS.filter(s => s.id !== first),
  ];

  let lastErr;
  for (const { schema, normalizer } of tryOrder) {
    try {
      const parsed = await extractWithSchema(rawText, schema);
      const canonical = normalizer(parsed);
      return InvoiceSchema.parse(canonical);
    } catch (e) {
      lastErr = e;
    }
  }

  // last resort: directly ask for canonical
  try {
    const parsedCanonical = await extractWithSchema(rawText, InvoiceSchema);
    return InvoiceSchema.parse(parsedCanonical);
  } catch (_) {
    throw lastErr || new Error('Extraction failed for all known formats');
  }
}

/* ───────────────────────────────── DB prefill + merge ───────────────────────────────── */
function preferLeft(left, right) {
  if (left === null || left === undefined || left === '') return right ?? null;
  return left;
}

async function prefillFromDB(rawText) {
  // Seed more fields here (e.g., invoice.date, buyer.gstin) as you add alias patterns
  const invoiceNumber = await extractByAliases('invoice.number', rawText);
  return {
    invoice: {
      number: invoiceNumber ?? null,
    },
  };
}

function mergeCanonical(dbPrefill, aiCanonical) {
  const out = { ...aiCanonical };
  if (!out.invoice) out.invoice = { number: null, date: null, irn: null };
  out.invoice.number = preferLeft(dbPrefill.invoice?.number, out.invoice.number);
  return out;
}

/* ───────────────────────────────── Public API ───────────────────────────────── */
async function extractInvoiceJsonWithZod(rawText) {
  const dbPrefill = await prefillFromDB(rawText);                   // DB-first fields
  const aiCanonical = await extractMultiFormatToCanonical(rawText); // AI for the rest
  const merged = mergeCanonical(dbPrefill, aiCanonical);            // DB wins when present
  return InvoiceSchema.parse(merged);                               // final safety net
}

module.exports = {
  extractInvoiceJsonWithZod,
  extractMultiFormatToCanonical,
  InvoiceSchema
};
