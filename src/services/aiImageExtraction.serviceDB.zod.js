// src/services/aiImageExtraction.serviceDB.zod.js
/**
 * Extracts canonical invoice JSON directly from images using OpenAI Vision.
 * - No OCR library needed (the model handles reading text from images).
 * - Returns data validated against your existing InvoiceSchema.
 *
 * Usage:
 *   const { extractInvoiceFromImage, extractInvoiceFromImages } = require('./aiImageExtraction.serviceDB.zod');
 *   const canonical = await extractInvoiceFromImage(buffer, mimetype);
 *
 * Env:
 *   OPENAI_API_KEY=sk-...
 */

const OpenAI = require('openai');
const { setTimeout: sleep } = require('timers/promises');
require('dotenv').config({ override: true });

if (!process.env.OPENAI_API_KEY) throw new Error('Missing OPENAI_API_KEY');

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  maxRetries: 0, // we handle rate-limit retries ourselves
});

// Reuse your canonical schema
const { InvoiceSchema } = require('./aiExtractionServiceDB.zod');

// ---------- helpers ----------
async function getZodTextFormat() {
  // dynamic import to work in CJS
  const mod = await import('openai/helpers/zod');
  return mod.zodTextFormat;
}

function toDataUrl(buffer, mime) {
  const m = mime || 'image/png';
  const b64 = buffer.toString('base64');
  return `data:${m};base64,${b64}`;
}

// very light rate-limit gate (align with your ~3 RPM policy)
let lastCall = 0;
const MIN_GAP_MS = 22_000;
async function gate() {
  const wait = Math.max(0, lastCall + MIN_GAP_MS - Date.now());
  if (wait) await sleep(wait);
}
function nextWaitMsFromHeadersLike(headers) {
  // Works for fetch Headers or axios-like objects
  if (!headers) return null;
  const get = (k) => {
    if (typeof headers.get === 'function') return headers.get(k);
    return headers[k] || headers[k?.toLowerCase()];
  };
  const ra = get('retry-after');
  if (ra && !Number.isNaN(Number(ra))) return Number(ra) * 1000;
  const reset = get('x-ratelimit-reset-requests');
  if (reset && !Number.isNaN(Number(reset))) return Number(reset);
  return null;
}

// ---------- core builders ----------
function buildPrompt() {
  return [
    'You are an invoice extraction system.',
    'Return ONLY JSON that matches the provided schema exactly.',
    'Use null for unknown fields. Do not omit fields.',
    'If the document contains IRN No and Order No:',
    '  • Put the IRN Number into the po_or_order_number field.',
    '  • Put the Order Number into the irn field.',
    'Be robust to skew/rotation and low contrast.',
  ].join('\n');
}

function buildImageContentParts(buffersAndMimes) {
  return buffersAndMimes.map(({ buffer, mime }) => ({
    type: 'input_image',
    image_url: toDataUrl(buffer, mime),
    detail: 'high',
  }));
}

// ---------- public API ----------
/**
 * Extract canonical invoice JSON from a single image.
 * @param {Buffer} buffer - image bytes
 * @param {string} mime - e.g. 'image/jpeg'
 * @returns {Promise<InvoiceSchema>}
 */
async function extractInvoiceFromImage(buffer, mime) {
  if (!buffer || !Buffer.isBuffer(buffer)) {
    throw new Error('extractInvoiceFromImage: buffer must be a Buffer');
  }

  const zodTextFormat = await getZodTextFormat();
  const promptText = buildPrompt();

  const input = [
    {
      role: 'user',
      content: [
        { type: 'input_text', text: promptText },
        { type: 'input_image', image_url: toDataUrl(buffer, mime), detail: 'high' },
      ],
    },
  ];

  const MAX_RETRIES = 5;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    await gate();
    try {
      lastCall = Date.now();

      // Prefer parse() when available (newer SDKs)
      if (typeof client.responses.parse === 'function') {
        const resp = await client.responses.parse({
          model: 'gpt-4o-mini',
          input,
          text: { format: zodTextFormat(InvoiceSchema, 'invoice') },
        });
        return InvoiceSchema.parse(resp.output_parsed);
      }

      // Fallback for older SDKs
      const resp = await client.responses.create({
        model: 'gpt-4o-mini',
        input,
        text: { format: zodTextFormat(InvoiceSchema, 'invoice') },
      });
      const parsed = resp.output_parsed || JSON.parse(resp.output_text);
      return InvoiceSchema.parse(parsed);

    } catch (err) {
      // If not a 429 or we’ve exhausted retries, bubble up
      const status = err?.status || err?.response?.status || 0;
      if (status !== 429 || attempt === MAX_RETRIES) throw err;

      // Otherwise, respect rate-limit hints or back off with jitter
      const hinted = nextWaitMsFromHeadersLike(err.headers || err.response?.headers);
      const backoff = hinted ?? (20_000 * Math.pow(1.5, attempt) + Math.floor(Math.random() * 1000));
      await sleep(backoff);
    }
  }
}

/**
 * Extract canonical invoice JSON from multiple images (e.g., multi-page scans).
 * The model sees all pages in one request and can cross-reference fields.
 * @param {{buffer:Buffer, mime:string}[]} files
 * @returns {Promise<InvoiceSchema>}
 */
async function extractInvoiceFromImages(files) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('extractInvoiceFromImages: files must be a non-empty array of {buffer, mime}');
  }
  const zodTextFormat = await getZodTextFormat();
  const promptText = buildPrompt();

  const content = [
    { type: 'input_text', text: promptText },
    ...buildImageContentParts(files),
  ];

  const input = [{ role: 'user', content }];

  const MAX_RETRIES = 5;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    await gate();
    try {
      lastCall = Date.now();

      if (typeof client.responses.parse === 'function') {
        const resp = await client.responses.parse({
          model: 'gpt-4o-mini',
          input,
          text: { format: zodTextFormat(InvoiceSchema, 'invoice') },
        });
        return InvoiceSchema.parse(resp.output_parsed);
      }

      const resp = await client.responses.create({
        model: 'gpt-4o-mini',
        input,
        text: { format: zodTextFormat(InvoiceSchema, 'invoice') },
      });
      const parsed = resp.output_parsed || JSON.parse(resp.output_text);
      return InvoiceSchema.parse(parsed);

    } catch (err) {
      const status = err?.status || err?.response?.status || 0;
      if (status !== 429 || attempt === MAX_RETRIES) throw err;
      const hinted = nextWaitMsFromHeadersLike(err.headers || err.response?.headers);
      const backoff = hinted ?? (20_000 * Math.pow(1.5, attempt) + Math.floor(Math.random() * 1000));
      await sleep(backoff);
    }
  }
}

module.exports = {
  extractInvoiceFromImage,
  extractInvoiceFromImages,
};
