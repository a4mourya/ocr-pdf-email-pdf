// src/services/keyMapping.service.js
// Purpose: Map your extracted "canonical" invoice JSON into your SAP/Postman payload
// using DB-defined mappings. Any missing mapping is auto-guessed, saved to Postgres,
// and used immediately (no UI required).

const { query } = require('../db/pg');

/* =============================================================================
   TRANSFORMS (referenced by DB "transform" column)
============================================================================= */
function applyTransform(id, value) {
  if (!id) return value;
  switch (id) {
    case 'date_iso_to_yyyymmdd': {
      if (!value) return value;
      if (/^\d{8}$/.test(value)) return value;
      if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        const [, y, m, d] = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        return `${y}${m}${d}`;
      }
      const dt = new Date(value);
      if (!isNaN(dt)) {
        const y = dt.getFullYear();
        const m = String(dt.getMonth() + 1).padStart(2, '0');
        const d = String(dt.getDate()).padStart(2, '0');
        return `${y}${m}${d}`;
      }
      return value;
    }
    case 'date_iso_to_dd_mmm_yy': {
      if (!value) return value;
      const months = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
      const dt = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value) : new Date(value);
      if (!isNaN(dt)) {
        const dd = String(dt.getDate()).padStart(2,'0');
        const mon = months[dt.getMonth()];
        const yy = String(dt.getFullYear()).slice(-2);
        return `${dd}-${mon}-${yy}`;
      }
      return value;
    }
    default:
      return value;
  }
}

/* =============================================================================
   DOT-PATH HELPERS (support "[]" for array slots)
============================================================================= */
function getByPath(obj, path, index = null) {
  if (!obj || !path) return undefined;
  const parts = path.split('.');
  let cur = obj;
  for (let p of parts) {
    if (p.endsWith('[]')) {
      const key = p.slice(0, -2);
      const arr = cur?.[key];
      if (!Array.isArray(arr)) return undefined;
      const i = index == null ? 0 : index;
      cur = arr[i];
    } else {
      cur = cur?.[p];
    }
    if (cur === undefined || cur === null) break;
  }
  return cur;
}

function setByPath(dst, path, index, value) {
  const parts = path.split('.');
  let cur = dst;
  for (let i = 0; i < parts.length; i++) {
    const last = i === parts.length - 1;
    let p = parts[i];
    if (p.endsWith('[]')) {
      const key = p.slice(0, -2);
      if (!Array.isArray(cur[key])) cur[key] = [];
      const ii = index == null ? 0 : index;
      if (!cur[key][ii]) cur[key][ii] = {};
      cur = cur[key][ii];
    } else {
      if (last) {
        cur[p] = value;
      } else {
        if (!cur[p] || typeof cur[p] !== 'object') cur[p] = {};
        cur = cur[p];
      }
    }
  }
}

/* =============================================================================
   DB: ENSURE TABLES & DEFAULT SPEC/MAPPINGS
============================================================================= */
async function ensureMappingSpecAndDefaults() {
  await query(`
    CREATE TABLE IF NOT EXISTS tearmsdb.field_map_spec (
      canonical_path TEXT PRIMARY KEY,
      label          TEXT NOT NULL,
      required       BOOLEAN NOT NULL DEFAULT false
    );
    CREATE TABLE IF NOT EXISTS tearmsdb.field_map (
      id             SERIAL PRIMARY KEY,
      vendor_key     TEXT NOT NULL DEFAULT 'default',
      canonical_path TEXT NOT NULL REFERENCES tearmsdb.field_map_spec(canonical_path),
      source_path    TEXT NOT NULL,
      transform      TEXT,
      UNIQUE (vendor_key, canonical_path)
    );
    CREATE INDEX IF NOT EXISTS idx_field_map_vendor ON tearmsdb.field_map (vendor_key);
  `);

  // Seed spec (one-time; ON CONFLICT IGNORE duplicates)
  await query(`
    INSERT INTO tearmsdb.field_map_spec (canonical_path, label, required) VALUES
      ('name',       'Supplier Name',         true),
      ('gstin',      'Supplier GSTIN',        true),
      ('cin',        'Supplier CIN',          false),
      ('pan',        'Supplier PAN',          false),
      ('number',     'Invoice Number',        true),
      ('date',       'Invoice Date',          true),
      ('irn',        'IRN',                   false),
      ('po_number',  'PO Number',             false),
      ('po_date',    'PO Date',               false),

      ('lineitems[].description', 'Item Description', true),
      ('lineitems[].hsn',         'HSN/SAC',          false),
      ('lineitems[].qty',         'Quantity',         true),
      ('lineitems[].uom',         'UOM',              false),
      ('lineitems[].rate',        'Rate',             false),
      ('lineitems[].taxable',     'Taxable',          false),
      ('lineitems[].igstPercent', 'IGST %',           false),
      ('lineitems[].igstAmount',  'IGST Amount',      false),
      ('lineitems[].cgstPercent', 'CGST %',           false),
      ('lineitems[].cgstAmount',  'CGST Amount',      false),
      ('lineitems[].sgstPercent', 'SGST %',           false),
      ('lineitems[].sgstAmount',  'SGST Amount',      false),
      ('lineitems[].netAmount',   'Net Amount',       false),
      ('lineitems[].grandTotal',  'Grand Total',      false)
    ON CONFLICT DO NOTHING;
  `);

  // If you want to also pre-seed default mappings (optional; auto-map will handle it anyway)
  await query(`
    INSERT INTO tearmsdb.field_map (vendor_key, canonical_path, source_path, transform) VALUES
      ('default', 'name',      'supplier.name',     NULL),
      ('default', 'gstin',     'supplier.gstin',    NULL),
      ('default', 'cin',       'supplier.cin',      NULL),
      ('default', 'pan',       'supplier.pan',      NULL),
      ('default', 'number',    'invoice.number',    NULL),
      ('default', 'date',      'invoice.date',      'date_iso_to_yyyymmdd'),
      ('default', 'irn',       'invoice.irn',       NULL),
      ('default', 'po_number', 'order.number',      NULL),
      ('default', 'po_date',   'order.date',        'date_iso_to_yyyymmdd'),

      ('default', 'lineitems[].description', 'items[].description', NULL),
      ('default', 'lineitems[].hsn',         'items[].hsn',         NULL),
      ('default', 'lineitems[].qty',         'items[].qty',         NULL),
      ('default', 'lineitems[].uom',         'items[].uom',         NULL),
      ('default', 'lineitems[].rate',        'items[].rate',        NULL),
      ('default', 'lineitems[].taxable',     'items[].taxable',     NULL),
      ('default', 'lineitems[].igstPercent', 'items[].igstPercent', NULL),
      ('default', 'lineitems[].igstAmount',  'items[].igstAmount',  NULL),
      ('default', 'lineitems[].cgstPercent', 'items[].cgstPercent', NULL),
      ('default', 'lineitems[].cgstAmount',  'items[].cgstAmount',  NULL),
      ('default', 'lineitems[].sgstPercent', 'items[].sgstPercent', NULL),
      ('default', 'lineitems[].sgstAmount',  'items[].sgstAmount',  NULL),
      ('default', 'lineitems[].netAmount',   'items[].netAmount',   NULL),
      ('default', 'lineitems[].grandTotal',  'items[].netAmount',   NULL)
    ON CONFLICT DO NOTHING;
  `);
}

/* =============================================================================
   DB LOADERS / SAVERS
============================================================================= */
async function loadSpec() {
  await ensureMappingSpecAndDefaults(); // safe to call; idempotent
  const { rows } = await query(
    `SELECT canonical_path, label, required
       FROM tearmsdb.field_map_spec
      ORDER BY canonical_path`
  );
  return rows;
}

async function loadMappings(vendorKey = 'default') {
  const { rows } = await query(
    `SELECT canonical_path, source_path, transform
       FROM tearmsdb.field_map
      WHERE vendor_key = $1
      ORDER BY canonical_path`,
    [vendorKey]
  );
  const map = new Map();
  for (const r of rows) map.set(r.canonical_path, { source: r.source_path, transform: r.transform });
  return map;
}

async function saveMappingRow({ vendorKey = 'default', canonical_path, source_path, transform = null }) {
  await query(
    `INSERT INTO tearmsdb.field_map (vendor_key, canonical_path, source_path, transform)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (vendor_key, canonical_path)
     DO UPDATE SET source_path = EXCLUDED.source_path, transform = EXCLUDED.transform`,
    [vendorKey, canonical_path, source_path, transform]
  );
}

/* =============================================================================
   AUTO-MAP: CANDIDATES & LOGIC
============================================================================= */
// For each canonical target, test these source paths (first one with a value wins)
const AUTO_CANDIDATES = {
  // top-level
  'name':      ['supplier.name'],
  'gstin':     ['supplier.gstin'],
  'cin':       ['supplier.cin'],
  'pan':       ['supplier.pan'],
  'number':    ['invoice.number'],
  'date':      ['invoice.date'],
  'irn':       ['invoice.irn'],
  'po_number': ['order.number', 'invoice.order_number', 'orderNo', 'po.no', 'poNumber'],
  'po_date':   ['order.date', 'invoice.order_date', 'po.date', 'poDate'],

  // items
  'lineitems[].description': ['items[].description', 'line_items[].description'],
  'lineitems[].hsn':         ['items[].hsn', 'items[].hsn_sac', 'line_items[].hsn', 'line_items[].hsn_sac'],
  'lineitems[].qty':         ['items[].qty', 'items[].quantity', 'line_items[].qty', 'line_items[].quantity'],
  'lineitems[].uom':         ['items[].uom', 'line_items[].uom'],
  'lineitems[].rate':        ['items[].rate', 'line_items[].rate'],
  'lineitems[].taxable':     ['items[].taxable', 'items[].taxable_amount', 'line_items[].taxable'],
  'lineitems[].igstPercent': ['items[].igstPercent', 'items[].igst_percent', 'line_items[].igstPercent', 'line_items[].igst_percent'],
  'lineitems[].igstAmount':  ['items[].igstAmount',  'items[].igst_amount',  'line_items[].igstAmount',  'line_items[].igst_amount'],
  'lineitems[].cgstPercent': ['items[].cgstPercent', 'items[].cgst_percent', 'line_items[].cgstPercent', 'line_items[].cgst_percent'],
  'lineitems[].cgstAmount':  ['items[].cgstAmount',  'items[].cgst_amount',  'line_items[].cgstAmount',  'line_items[].cgst_amount'],
  'lineitems[].sgstPercent': ['items[].sgstPercent', 'items[].sgst_percent', 'line_items[].sgstPercent', 'line_items[].sgst_percent'],
  'lineitems[].sgstAmount':  ['items[].sgstAmount',  'items[].sgst_amount',  'line_items[].sgstAmount',  'line_items[].sgst_amount'],
  'lineitems[].netAmount':   ['items[].netAmount',   'items[].net_amount',   'line_items[].netAmount',   'line_items[].net_amount'],
  'lineitems[].grandTotal':  ['items[].netAmount',   'items[].net_amount'] // fallback
};

function inferTransformFor(canonicalPath) {
  const p = canonicalPath.toLowerCase();
  if (p === 'date' || p.endsWith('.date') || p === 'po_date') {
    return process.env.MAP_DATE_TRANSFORM || 'date_iso_to_yyyymmdd';
  }
  return null;
}

function autoguessMapping(extracted, canonicalPath) {
  const candidates = AUTO_CANDIDATES[canonicalPath];
  if (!candidates || !candidates.length) return null;

  const isItem = canonicalPath.startsWith('lineitems[].');
  const testIndex = 0; // probe first item
  for (const src of candidates) {
    const val = isItem ? getByPath(extracted, src, testIndex) : getByPath(extracted, src, null);
    if (val !== undefined && val !== null) {
      return { source: src, transform: inferTransformFor(canonicalPath) };
    }
  }
  return null;
}

/* =============================================================================
   tearmsdb API
============================================================================= */
/**
 * Map one extracted canonical invoice JSON into your SAP/Postman payload shape.
 * - Loads spec + mappings
 * - Auto-maps any missing keys, saves them to DB
 * - Returns final mapped object + info
 *
 * @param {object} extracted canonical JSON (from your extractor)
 * @param {string} vendorKey optional (e.g., supplier GSTIN); default 'default'
 * @returns { mapped, unmapped, autoSaved }
 */
async function mapExtractedWithDb(extracted, vendorKey = 'default') {
  const spec = await loadSpec();
  const mappings = await loadMappings(vendorKey);

  const out = { lineitems: [] };
  const unmapped = [];
  const autoSaved = [];

  const itemCount = Array.isArray(extracted?.items) ? extracted.items.length : 0;

  // 1) ensure each spec row has a mapping: load or autoguess+save
  for (const row of spec) {
    const cpath = row.canonical_path;
    if (!mappings.has(cpath)) {
      const guess = autoguessMapping(extracted, cpath);
      if (guess) {
        await saveMappingRow({
          vendorKey,
          canonical_path: cpath,
          source_path: guess.source,
          transform: guess.transform
        });
        mappings.set(cpath, { source: guess.source, transform: guess.transform });
        autoSaved.push(cpath);
      }
    }
  }

  // 2) apply mappings to produce the final object
  for (const row of spec) {
    const cpath = row.canonical_path;
    const mapRow = mappings.get(cpath);

    if (cpath.startsWith('lineitems[].')) {
      const leaf = cpath.replace('lineitems[].', '');
      for (let i = 0; i < itemCount; i++) {
        let val = null;
        if (mapRow) {
          const raw = getByPath(extracted, mapRow.source, i);
          val = applyTransform(mapRow.transform, raw);
        }
        if (out.lineitems[i] == null) out.lineitems[i] = {};
        out.lineitems[i][leaf] = val ?? null;
      }
    } else {
      let val = null;
      if (mapRow) {
        const raw = getByPath(extracted, mapRow.source, null);
        val = applyTransform(mapRow.transform, raw);
      } else {
        unmapped.push({ canonical_path: cpath, label: row.label });
      }
      out[cpath] = val ?? null;
    }
  }

  return { mapped: out, unmapped, autoSaved };
}

/** Manually persist/update a mapping (useful if you add a UI later) */
async function saveMapping({ vendorKey = 'default', canonical_path, source_path, transform = null }) {
  await saveMappingRow({ vendorKey, canonical_path, source_path, transform });
  return { ok: true };
}

module.exports = {
  mapExtractedWithDb,
  saveMapping,
  ensureMappingSpecAndDefaults
};
