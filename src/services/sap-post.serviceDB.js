// src/services/sap-post.serviceDB.js  (NO CSRF)
const fs = require('fs/promises');
const axios = require('axios');
const https = require('https');

/** Convert to YYYYMMDD; keeps 8-digit as-is */
function toYYYYMMDD(dateInput) {
  if (!dateInput) return null;
  if (/^\d{8}$/.test(String(dateInput))) return String(dateInput);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateInput));
  if (iso) return iso[1] + iso[2] + iso[3];
  const dt = new Date(dateInput);
  if (isNaN(dt)) return null;
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

/* ---------- small numeric helpers ---------- */
function n(v) {
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}
function round2(x) {
  return x == null ? null : Math.round((x + Number.EPSILON) * 100) / 100;
}

/* ---------- canonical -> mapped ---------- */
function mapCanonicalToFixed(canonical) {
  const inv  = canonical || {};
  const sup  = inv.supplier || {};
  const meta = inv.invoice  || {};

  const rawItems = Array.isArray(inv.line_items)
    ? inv.line_items
    : Array.isArray(inv.items) ? inv.items : [];

  const items = rawItems.map(li => {
    // basics
    const qty  = n(li?.quantity ?? li?.qty);
    const rate = n(li?.rate);

    // --- TAXABLE ---
    // prefer explicit taxable from source; otherwise derive as qty * rate
    let taxable = n(li?.taxable_amount ?? li?.taxable);
    if (taxable == null && qty != null && rate != null) {
      taxable = round2(qty * rate);
    }

    //console.log(taxable); return false;
    // --- TAXES ---
    const igstPercent = n(li?.igst_percent ?? li?.igstPercent);
    const cgstPercent = n(li?.cgst_percent ?? li?.cgstPercent);
    const sgstPercent = n(li?.sgst_percent ?? li?.sgstPercent);

    let igstAmount = n(li?.igst_amount ?? li?.igstAmount);
    let cgstAmount = n(li?.cgst_amount ?? li?.cgstAmount);
    let sgstAmount = n(li?.sgst_amount ?? li?.sgstAmount);

    // Will we compute net? Only if any tax info exists.
    const anyTaxInfo =
      igstPercent != null || cgstPercent != null || sgstPercent != null ||
      igstAmount  != null || cgstAmount  != null || sgstAmount  != null;

    // derive missing tax amounts ONLY when we have taxable and we intend to compute net
    if (anyTaxInfo && taxable != null) {
      if (igstAmount == null && igstPercent != null) igstAmount = round2(taxable * igstPercent / 100);
      if (cgstAmount == null && cgstPercent != null) cgstAmount = round2(taxable * cgstPercent / 100);
      if (sgstAmount == null && sgstPercent != null) sgstAmount = round2(taxable * sgstPercent / 100);
    }

    // --- NET ---
    // start from provided value (if any)
    let netAmount = n(li?.net_amount ?? li?.netAmount);

    // Only auto-compute net when at least one tax is present.
    // This prevents "net == taxable" when no taxes are provided.
    if (netAmount == null && anyTaxInfo && taxable != null) {
      const taxSum = (igstAmount ?? 0) + (cgstAmount ?? 0) + (sgstAmount ?? 0);
      netAmount = round2(taxable + taxSum);
    }

    // Convention: grandTotal mirrors netAmount if present
    const grandTotal = netAmount ?? null;
//console.log(`taxable_${taxable}_taxable`);return false;
    return {
      description : li?.description ?? null,
      hsn         : li?.hsn_sac ?? li?.hsn ?? null,
      qty         : qty,
      uom         : li?.uom ?? null,
      rate        : rate,
      taxable     : taxable,
      igstPercent,
      igstAmount,
      cgstPercent,
      cgstAmount,
      sgstPercent,
      sgstAmount,
      netAmount,
      grandTotal,
    };
  });

  const poNumber = meta?.order_number ?? inv?.order?.number ?? null;
  const poDateRaw = meta?.order_date ?? inv?.order?.date ?? null;

  return {
    name      : sup?.name ?? null,
    gstin     : sup?.gstin ?? null,
    cin       : sup?.cin ?? null,
    pan       : sup?.pan ?? null,
    number    : meta?.number ?? null,
    date      : meta?.date ? toYYYYMMDD(meta.date) : null,
    irn       : meta?.irn ?? null,
    po_number : poNumber,
    po_date   : poDateRaw ? toYYYYMMDD(poDateRaw) : null,
    lineitems : items
  };
}

/* ---------- already-mapped -> normalized ---------- */
function normalizeFixed(obj) {
  const out = { ...(obj || {}) };
  if ('date' in out) out.date = toYYYYMMDD(out.date);
  if ('po_date' in out) out.po_date = toYYYYMMDD(out.po_date);
  return out;
}

/* ---------- accept both shapes ---------- */
function toSapOne(input) {
  if (!input || typeof input !== 'object') return null;
  const looksCanonical = !!(input.supplier || input.invoice || input.items || input.line_items);
  const looksFixed = !!(input.name && Array.isArray(input.lineitems));
  if (looksCanonical) return mapCanonicalToFixed(input);
  if (looksFixed)     return normalizeFixed(input);
  if (input.name && input.number) return normalizeFixed({ ...input, lineitems: input.lineitems || [] });
  return null;
}
function toSapArray(input) {
  if (Array.isArray(input)) return input.map(toSapOne).filter(Boolean);
  const one = toSapOne(input);
  return one ? [one] : [];
}

/* ---------- HTTP helpers ---------- */
function buildHeaders() {
  const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
  if (process.env.SAP_BASIC_USER && process.env.SAP_BASIC_PASS) {
    const b64 = Buffer.from(`${process.env.SAP_BASIC_USER}:${process.env.SAP_BASIC_PASS}`, 'utf8').toString('base64');
    headers.Authorization = `Basic ${b64}`;
  } else if (process.env.SAP_BASIC_B64) {
    headers.Authorization = `Basic ${process.env.SAP_BASIC_B64}`;
  } else if (process.env.SAP_BEARER_TOKEN) {
    headers.Authorization = `Bearer ${process.env.SAP_BEARER_TOKEN}`;
  }
  if (process.env.SAP_COOKIE) headers.Cookie = process.env.SAP_COOKIE;
  return headers;
}
function buildAxiosOpts() {
  const reject = String(process.env.SAP_REJECT_UNAUTHORIZED || 'true').toLowerCase() !== 'false';
  const httpsAgent = !reject ? new https.Agent({ rejectUnauthorized: false }) : undefined;
  const timeout = Number(process.env.SAP_TIMEOUT_MS || 30000);
  return { httpsAgent, timeout };
}

/* ---------- single ---------- */
async function postInvoiceJson(jsonOrPath) {
  const SAP_URL = process.env.SAP_URL;
  if (!SAP_URL) throw new Error('SAP_URL is not set');

  const raw = typeof jsonOrPath === 'string'
    ? JSON.parse(await fs.readFile(jsonOrPath, 'utf-8'))
    : jsonOrPath;

  const payload = toSapArray(raw);        // ALWAYS an array
  const headers = buildHeaders();
  const ax = buildAxiosOpts();
console.log(`payload_${JSON.stringify(payload)}_payload`);
  try {
    const resp = await axios.post(SAP_URL, payload, { headers, ...ax });
    return { status: resp.status, data: resp.data, url: SAP_URL, payload };
  } catch (err) {
    const status = err.response?.status || 0;
    const data = err.response?.data || err.message;
    return { status, data, url: SAP_URL, payload, error: true };
  }
}

/* ---------- bulk ---------- */
function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
function dedupeInvoices(arr) {
  const seen = new Set();
  const out = [];
  for (const inv of arr) {
    const key = `${inv.number || ''}|${inv.date || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(inv);
  }
  return out;
}
async function postInvoicesJson(jsonOrPathOrArray, options = {}) {
  const SAP_URL = process.env.SAP_URL;
  if (!SAP_URL) throw new Error('SAP_URL is not set');

  const raw = typeof jsonOrPathOrArray === 'string'
    ? JSON.parse(await fs.readFile(jsonOrPathOrArray, 'utf-8'))
    : jsonOrPathOrArray;

  let payloadAll = toSapArray(raw);
  if (!payloadAll.length) {
    return { status: 400, error: true, message: 'No invoices to send', url: SAP_URL, payload: [] };
  }
  if (options.dedupe || String(process.env.SAP_DEDUPE || 'false').toLowerCase() === 'true') {
    payloadAll = dedupeInvoices(payloadAll);
  }

  const headers = buildHeaders();
  const ax = buildAxiosOpts();
  const batchSize = Math.max(1, Number(options.batchSize || process.env.SAP_BATCH_SIZE || 50));
  const batches = chunk(payloadAll, batchSize);
  const results = [];

  for (let i = 0; i < batches.length; i++) {
    try {
      const resp = await axios.post(SAP_URL, batches[i], { headers, ...ax });
      results.push({ index: i, count: batches[i].length, status: resp.status, data: resp.data });
    } catch (err) {
      const status = err.response?.status || 0;
      const data = err.response?.data || err.message;
      results.push({ index: i, count: batches[i].length, status, data, error: true });
      if (String(process.env.SAP_STOP_ON_ERROR || 'false').toLowerCase() === 'true') break;
    }
    const ms = Number(process.env.SAP_BATCH_SLEEP_MS || 0);
    if (ms > 0) await new Promise(r => setTimeout(r, ms));
  }

  const anyError = results.some(r => r.error);
  return { url: SAP_URL, total: payloadAll.length, batches: batches.length, anyError, results };
}

/* ---------- convenience ---------- */
async function postToSap(data, options = {}) {
  if (Array.isArray(data)) return postInvoicesJson(data, options);
  return postInvoiceJson(data);
}

module.exports = {
  postToSap,
  postInvoiceJson,
  postInvoicesJson,
  mapCanonicalToFixed, // exported in case you want to call it explicitly
};
