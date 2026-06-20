// src/services/sap-post.service.js  (NO CSRF)

const fs = require('fs/promises');
const axios = require('axios');
const https = require('https');

/** Convert ISO (YYYY-MM-DD) or Date-like to DD-MMM-YY (e.g., 2025-04-15 -> 15-APR-25) */
function toDdmmyyMon(dateInput) {
  if (!dateInput) return null;

  // Check if it's already in YYYYMMDD format
  if (/^\d{8}$/.test(dateInput)) {
    return dateInput;
  }

  // Check if it's ISO (YYYY-MM-DD)
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateInput);
  if (isoMatch) {
    return isoMatch[1] + isoMatch[2] + isoMatch[3];
  }

  // Try parsing other date strings
  const dt = new Date(dateInput);
  if (isNaN(dt)) return null; // Invalid date input

  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');

  return `${y}${m}${d}`;
}



/**
 * Map your extractor JSON -> SAP payload expected by Postman:
 * [
 *   {
 *     name, gstin, cin, pan, number, date(DD-MMM-YY), irn, po_number, po_date(DD-MMM-YY),
 *     lineitems: [{ description, hsn, qty, uom, rate, taxable, igstPercent, ... }]
 *   }
 * ]
 */
function mapToSapPostmanStyle(extracted) {
  const inv  = extracted || {};
  const sup  = inv.supplier || {};
  const meta = inv.invoice  || {};

  const items = Array.isArray(inv.line_items) ? inv.line_items.map(li => ({
    description : li?.description ?? null,
    hsn         : li?.hsn_sac ?? null,
    qty         : li?.quantity ?? null,
    uom         : li?.uom ?? null,
    rate        : li?.rate ?? null,
    taxable     : li?.taxable_amount ?? null,
    igstPercent : li?.igst_percent ?? null,
    igstAmount  : li?.igst_amount ?? null,
    cgstPercent : li?.cgst_percent ?? null,
    cgstAmount  : li?.cgst_amount ?? null,
    sgstPercent : li?.sgst_percent ?? null,
    sgstAmount  : li?.sgst_amount ?? null,
    netAmount   : li?.net_amount ?? null,
    grandTotal  : li?.net_amount ?? null
  })) : [];

  return [{
    name      : sup?.name ?? null,
    gstin     : sup?.gstin ?? null,
    cin       : sup?.cin ?? null,
    pan       : sup?.pan ?? null,
    number    : meta?.number ?? null,
    date      : meta?.date ? toDdmmyyMon(meta.date) : null,
    irn       : meta?.irn ?? null,
    po_number : meta?.order_number ?? null,
    po_date   : meta?.order_date ? toDdmmyyMon(meta.order_date) : null,
    lineitems : items
  }];
}

/** Build headers (Basic preferred, optional Cookie; Bearer supported if provided) */
function buildHeaders() {
  const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };

  // Basic via user/pass (recommended: matches Postman)
  if (process.env.SAP_BASIC_USER && process.env.SAP_BASIC_PASS) {
    const b64 = Buffer.from(
      `${process.env.SAP_BASIC_USER}:${process.env.SAP_BASIC_PASS}`, 'utf8'
    ).toString('base64');
    headers.Authorization = `Basic ${b64}`;
  } else if (process.env.SAP_BASIC_B64) {
    // Or pre-encoded base64 of user:pass
    headers.Authorization = `Basic ${process.env.SAP_BASIC_B64}`;
  } else if (process.env.SAP_BEARER_TOKEN) {
    // Only if you truly have a Bearer token (NOT base64 user:pass)
    headers.Authorization = `Bearer ${process.env.SAP_BEARER_TOKEN}`;
  }

  // Optional session cookie (exact string, no quotes in .env)
  if (process.env.SAP_COOKIE) {
    headers.Cookie = process.env.SAP_COOKIE;
  }

  return headers;
}

/**
 * Post one JSON (path or object) to SAP_URL using axios.
 * - If `jsonOrPath` is a string, reads that file and JSON.parse it.
 * - Maps to your Postman payload shape.
 * - NO CSRF handling.
 */
async function postInvoiceJson(jsonOrPath) {
  const SAP_URL = process.env.SAP_URL;
  if (!SAP_URL) throw new Error('SAP_URL is not set');

  const rawObject = typeof jsonOrPath === 'string'
    ? JSON.parse(await fs.readFile(jsonOrPath, 'utf-8'))
    : jsonOrPath;

  const payload = mapToSapPostmanStyle(rawObject);
  console.log('payload_json\n', JSON.stringify(payload, null, 2));

  const headers = buildHeaders();

  const reject = String(process.env.SAP_REJECT_UNAUTHORIZED || 'true').toLowerCase() !== 'false';
  const httpsAgent = !reject ? new https.Agent({ rejectUnauthorized: false }) : undefined;
  const timeout = Number(process.env.SAP_TIMEOUT_MS || 30000);

  try {
    const resp = await axios.post(SAP_URL, payload, { headers, httpsAgent, timeout });
    console.log('resp', { status: resp.status, data: resp.data });
    return { status: resp.status, data: resp.data, url: SAP_URL, payload };
  } catch (err) {
    const status = err.response?.status || 0;
    const data = err.response?.data || err.message;
    console.log('resp_error', { status, data });
    return { status, data, url: SAP_URL, payload, error: true };
  }
}

module.exports = { postInvoiceJson, mapToSapPostmanStyle };
