// src/services/sap-post.service.js
const axios = require('axios');

// ENV:
// SAP_URL=http://103.25.174.83:8001/sap/zge_api/invda?sap-client=400
// SAP_USER=MAWAI_ABAP
// SAP_PASS=***************
const SAP_URL  = process.env.SAP_URL;
const SAP_USER = process.env.SAP_USER;
const SAP_PASS = process.env.SAP_PASS;

// --- helpers ---
function toTwo(n) { return n < 10 ? `0${n}` : String(n); }
function monthToMMM(idx0) {
  return ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'][idx0];
}

/**
 * Accepts many common date strings (ISO, dd/mm/yyyy, dd-mm-yyyy, yyyy-mm-dd) and
 * returns SAP-styled DD-MMM-YY (e.g., 15-APR-25). If invalid, returns original.
 */
function formatDateSAP(dateStr) {
  if (!dateStr) return null;
  try {
    let d = new Date(dateStr);

    // If parsing failed, try dd/mm/yyyy or dd-mm-yyyy
    if (isNaN(d)) {
      const m = String(dateStr).match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
      if (m) {
        const dd = parseInt(m[1], 10);
        const mm = parseInt(m[2], 10) - 1;
        const yyyy = parseInt(m[3], 10);
        d = new Date(yyyy, mm, dd);
      }
    }

    if (isNaN(d)) return dateStr; // still invalid → return original

    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');

    return `${yyyy}${mm}${dd}`; // e.g. 20250415
  } catch {
    return dateStr;
  }
}


/**
 * Map your extraction JSON -> SAP API payload (array with a single invoice)
 * Adjust as needed if SAP expects different field names.
 */
function mapToSapPayload(invoiceJson) {
  const supplier = invoiceJson?.supplier || {};
  const inv      = invoiceJson?.invoice  || {};
  const order    = invoiceJson?.order    || {};
  const items    = Array.isArray(invoiceJson?.items) ? invoiceJson.items : [];

  // The Postman example shows line-level grandTotal.
  // If your extractor provides only totals.grandTotal, you can still put per-line netAmount or compute.
  const lineitems = items.map(it => ({
    description:  it.description ?? null,
    hsn:          it.hsn ?? null,
    qty:          it.qty ?? null,
    uom:          it.uom ?? null,
    rate:         it.rate ?? null,
    taxable:      it.taxable ?? null,
    igstPercent:  it.igstPercent ?? 0,
    igstAmount:   it.igstAmount ?? 0,
    cgstPercent:  it.cgstPercent ?? 0,
    cgstAmount:   it.cgstAmount ?? 0,
    sgstPercent:  it.sgstPercent ?? 0,
    sgstAmount:   it.sgstAmount ?? 0,
    netAmount:    it.netAmount ?? null,
    // If you prefer a header grand total, you can also set this from invoiceJson.totals?.grandTotal
    grandTotal:   it.grandTotal ?? (it.netAmount != null ? it.netAmount : null),
  }));

  const payloadOne = {
    name:      supplier.name ?? null,
    gstin:     supplier.gstin ?? null,
    cin:       supplier.cin ?? null,
    pan:       supplier.pan ?? null,

    number:    inv.number ?? null,
    date:      formatDateSAP(inv.date) ?? null,
    irn:       inv.irn ?? null,

    po_number: order?.number ?? null,
    po_date:   formatDateSAP(order?.date) ?? null,

    lineitems,
  };

  // API expects an ARRAY (per your Postman collection)
  return [payloadOne];
}

/**
 * POST the invoice JSON to SAP API (Basic auth). Throws on non-2xx.
 * @param {object} invoiceJson - your extracted invoice JSON
 * @returns {Promise<any>} SAP response data
 */
async function postInvoiceJson(invoiceJson) {
  if (!process.env.SAP_BASIC_USER || !process.env.SAP_BASIC_PASS) {
    throw new Error('Missing SAP_USER/SAP_PASS env vars for Basic Auth.');
  }
  const body = mapToSapPayload(invoiceJson);
 console.log(JSON.stringify(body, null, 2));
  try {
    const res = await axios.post(SAP_URL, body, {
      auth: { username: process.env.SAP_BASIC_USER, password: process.env.SAP_BASIC_PASS },
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      timeout: 30000,
      // If the SAP endpoint uses self-signed TLS and you switch to https, add httpsAgent if needed.
    });
    return res.data;
  } catch (err) {
    // Try to surface useful SAP error details
    const data = err.response?.data;
    const code = err.response?.status;
    const msg  = (data && (data.error?.message || data.message)) || err.message;
    const more = typeof data === 'string' ? data : JSON.stringify(data);
    throw new Error(`SAP POST failed (${code || 'no status'}): ${msg} ${more ? `| body: ${more}` : ''}`);
  }
}

module.exports = { postInvoiceJson, mapToSapPayload, formatDateSAP };
