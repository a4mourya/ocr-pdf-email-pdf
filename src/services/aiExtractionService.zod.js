// src/services/imageInvoiceExtractor.js
// CommonJS — image-only extractor that returns strict JSON

const OpenAI = require('openai');
const { z } = require('zod');
const fs = require('fs');
const path = require('path');

require('dotenv').config({ override: true });
if (!process.env.OPENAI_API_KEY) throw new Error('Missing OPENAI_API_KEY');

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// --- Zod schema for the JSON you want back ---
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

// --- helpers ---
async function getZodTextFormat() {
  const mod = await import('openai/helpers/zod');
  return mod.zodTextFormat;
}

const IMAGE_MIME_BY_EXT = {
  '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.png':'image/png',
  '.webp':'image/webp', '.gif':'image/gif',
  '.tif':'image/tiff',  '.tiff':'image/tiff',
  '.bmp':'image/bmp',   '.heic':'image/heic', '.heif':'image/heif',
};

function bufferToDataUrl(buf, mime = 'image/jpeg') {
  return `data:${mime};base64,${buf.toString('base64')}`;
}
function filePathToDataUrl(imagePath, mimeOverride) {
  const ext = path.extname(imagePath || '').toLowerCase();
  const mime = mimeOverride || IMAGE_MIME_BY_EXT[ext] || 'image/jpeg';
  const buf = fs.readFileSync(imagePath);
  return bufferToDataUrl(buf, mime);
}

/**
 * Extract invoice JSON directly from an image using OpenAI Vision + Structured Outputs.
 * @param {Object} args
 * @param {string} [args.imagePath] - Path to image on disk (JPG/PNG/WebP/GIF/TIFF/BMP/HEIC/HEIF)
 * @param {Buffer} [args.buffer]    - Image bytes
 * @param {string} [args.mimetype]  - Optional MIME (e.g., 'image/png')
 * @returns {Promise<object>}       - JSON matching InvoiceSchema
 */
async function extractInvoiceJsonFromImage({ imagePath, buffer, mimetype } = {}) {
  if (!imagePath && !buffer) throw new Error('Provide either { imagePath } or { buffer }');

  const zodTextFormat = await getZodTextFormat();
  const dataUrl = imagePath
    ? filePathToDataUrl(imagePath, mimetype)
    : bufferToDataUrl(buffer, mimetype || 'image/jpeg');

  const systemText =
    'You are an invoice extractor for Indian GST-style invoices. ' +
    'Return ONLY JSON matching the schema; use null for unknown fields; no extra commentary.';

  const payload = {
    model: 'gpt-4o-mini',
    input: [
      { role: 'system', content: [{ type: 'input_text', text: systemText }] },
      {
        role: 'user',
        content: [
          { type: 'input_text', text: 'Extract the invoice into the given schema.' },
          { type: 'input_image', image_url: dataUrl },
        ],
      },
    ],
    // ✅ Correct place for structured output in Responses API:
    text: { format: zodTextFormat(InvoiceSchema, 'invoice') },
    max_output_tokens: 1500,
  };

  // Prefer parse() if available; else fallback to create()
  if (typeof client.responses.parse === 'function') {
    const resp = await client.responses.parse(payload);
    return resp.output_parsed; // validated JSON
  } else {
    const resp = await client.responses.create(payload);
    if (resp.output_parsed) return resp.output_parsed;
    return JSON.parse(resp.output_text);
  }
}

module.exports = {
  extractInvoiceJsonFromImage,
  InvoiceSchema, // optional export if you want to re-validate
};
