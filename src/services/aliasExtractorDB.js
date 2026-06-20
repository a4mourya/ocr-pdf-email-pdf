// C:\xampp\htdocs\sap_pdf_data_extract\src\services\aliasExtractor.js
const { query } = require('../db/pg');

function normalizeText(raw) {
  return (raw || '')
    .replace(/\r/g, '')
    .replace(/\u00A0/g, ' ')   // non-breaking space
    .replace(/[ \t]+/g, ' ');
}

function buildInlineValueRegex(headerRegexSource) {
  return new RegExp(String.raw`${headerRegexSource}\s*(?::|-)?\s*([^\n\r]+)`, 'i');
}

function buildNextLineValueRegex(headerRegexSource) {
  return new RegExp(String.raw`${headerRegexSource}\s*(?::|-)?\s*\n\s*([^\n\r]+)`, 'i');
}

async function getAliases(canonicalField) {
    const SCHEMA = process.env.PGSCHEMA || 'public';
const { rows } = await query(
  `SELECT alias_pattern, confidence
     FROM ${SCHEMA}.field_aliases
    WHERE canonical_field = $1
    ORDER BY confidence DESC, id ASC`,
  [canonicalField]
);
  return rows;
}

async function extractByAliases(canonicalField, rawText) {
  const text = normalizeText(rawText);
  const aliases = await getAliases(canonicalField);

  // pass 1: header and value on the same line
  for (const row of aliases) {
    if (!new RegExp(row.alias_pattern, 'i').test(text)) continue;
    const m = buildInlineValueRegex(row.alias_pattern).exec(text);
    if (m && m[1]) {
      const v = m[1].trim().replace(/[;,\s]+$/, '');
      if (v) return v;
    }
  }

  // pass 2: value on the next line
  for (const row of aliases) {
    const m = buildNextLineValueRegex(row.alias_pattern).exec(text);
    if (m && m[1]) {
      const v = m[1].trim().replace(/[;,\s]+$/, '');
      if (v) return v;
    }
  }

  return null;
}

module.exports = { extractByAliases };
