// src/services/aiExtractionService.zod.js
const OpenAI = require('openai');
const { z } = require('zod');
const { setTimeout: sleep } = require('timers/promises');
require('dotenv').config({ override: true });

if (!process.env.OPENAI_API_KEY) throw new Error('Missing OPENAI_API_KEY');

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  maxRetries: 0, // we handle retries ourselves below
});

// ---- helper: dynamic import for CJS ----
async function getZodTextFormat() {
  const mod = await import('openai/helpers/zod');
  return mod.zodTextFormat;
}

// ---- Zod schema (no optionals; use .nullable()) ----
const Txt = z.string().nullable();
const Num = z.number().nullable();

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

// ---- light throttle (3 RPM -> ~22s) + retry on 429 ----
let lastCall = 0;
const MIN_GAP_MS = 22_000;

async function gate() {
  const wait = Math.max(0, lastCall + MIN_GAP_MS - Date.now());
  if (wait) await sleep(wait);
}

function nextWaitMsFromHeaders(headers) {
  if (!headers || !headers.get) return null;
  const ra = headers.get('retry-after');
  if (ra && !Number.isNaN(Number(ra))) return Number(ra) * 1000;
  const reset = headers.get('x-ratelimit-reset-requests');
  if (reset && !Number.isNaN(Number(reset))) return Number(reset); // often ms
  return null;
}

// ---- main API call ----
async function extractInvoiceJsonWithZod(rawText) {
  const zodTextFormat = await getZodTextFormat();

  const MAX_CHARS = 120_000; // keep prompt reasonable
  const snippet = rawText.length > MAX_CHARS ? rawText.slice(0, MAX_CHARS) : rawText;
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

      // Prefer .parse() when available
      if (typeof client.responses.parse === 'function') {
        const resp = await client.responses.parse({
          model: 'gpt-4o-mini',
          input: prompt,
          text: { format: zodTextFormat(InvoiceSchema, 'invoice') },
        });
        return resp.output_parsed;
      }

      // Fallback for older SDKs
      const resp = await client.responses.create({
        model: 'gpt-4o-mini',
        input: prompt,
        text: { format: zodTextFormat(InvoiceSchema, 'invoice') },
      });
      if (resp.output_parsed) return resp.output_parsed;
      return JSON.parse(resp.output_text);

    } catch (err) {
      // Not a rate-limit OR out of retries: bubble up
      if (err.status !== 429 || attempt === MAX_RETRIES) throw err;

      // Respect server hints first, else backoff with jitter
      const hinted = nextWaitMsFromHeaders(err.headers || err.response?.headers);
      const backoff = hinted ?? (20_000 * Math.pow(1.5, attempt) + Math.floor(Math.random() * 1000));
      await sleep(backoff);
    }
  }
}

module.exports = { extractInvoiceJsonWithZod, InvoiceSchema };
