const fs = require('fs').promises;
const pdfParse = require('pdf-parse');

async function extractPdfText(absPath) {
  const buf = await fs.readFile(absPath);
  const { text } = await pdfParse(buf);
  return text.replace(/\r/g, '').replace(/[^\S\r\n]+/g, ' ').trim();
}

module.exports = { extractPdfText };