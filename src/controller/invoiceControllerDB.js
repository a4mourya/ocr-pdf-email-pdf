const pdf = require('pdf-parse');
const axios = require('axios');
const { extractInvoiceJsonWithZod } = require('../services/aiExtractionServiceDB.zod');
const {postInvoiceJson,postInvoicePerLine   } = require('../services/sap-post.serviceDB');
const { mapExtractedWithDb } = require('../services/keyMapping.service');
const { extractInvoiceFromImage } = require('../services/aiImageExtraction.serviceDB.zod');
async function getTextFromPdf(buffer) {
  const data = await pdf(buffer);
  return data.text || '';
}

function buildResponse({ canonical, sapResult }) {
  return {
    status: 'ok',
    extracted: canonical,
    sap: sapResult,
  };
}

/**
 * POST /api/invoices/extract-and-sync
 * Body (JSON): { rawText?: string, options?: {...} }
 * or Multipart: file=<pdf>
 */
exports.extractAndSync = async (req, res, next) => {
  try {
    const isImage = !!(req.file && req.fileKind === 'image');
    const isPdf   = !!(req.file && req.fileKind === 'pdf');

    let canonical;

    // 1) If client sent raw text, use the text extractor
    if (req.body?.rawText && String(req.body.rawText).trim()) {
      canonical = await extractInvoiceJsonWithZod(req.body.rawText);

    // 2) If a PDF file was uploaded, extract text with pdf-parse, then run the text extractor
    } else if (isPdf && req.file?.buffer) {
      const rawText = await getTextFromPdf(req.file.buffer);
      if (!rawText.trim()) {
        return res.status(400).json({ error: 'PDF text was empty after parsing.' });
      }
      canonical = await extractInvoiceJsonWithZod(rawText);

    // 3) If an IMAGE file was uploaded, call the Vision extractor directly
    } else if (isImage && req.file?.buffer) {
      canonical = await extractInvoiceFromImage(req.file.buffer, req.file.mimetype);

    } else {
      return res.status(400).json({
        error: 'Provide rawText, or upload a PDF/IMAGE in form-data under one of: file, pdf, invoice, fileupload.'
      });
    }
     console.log(`------${JSON.stringify(canonical)}-----`);
    //    if (canonical?.docType !== 'TAX_INVOICE') {
    //    const sapResult = {
    //       data: [
    //         {
    //           MSG: 'Extraction says this is not a Tax Invoice.',
    //           error: 'Extraction says this is not a Tax Invoice.'
    //         }
    //       ],status:200
    //     };
    //   return res.status(200).json({ status: true,sap: sapResult });
    // }

    // Use supplier GSTIN as vendorKey (or default)
    const vendorKey = canonical?.supplier?.gstin || 'default';
    const { mapped, unmapped, autoSaved } = await mapExtractedWithDb(canonical, vendorKey);

    const sapResult = await postInvoiceJson(mapped);
    return res.json({ status: true, sap: sapResult });

  } catch (err) {
    next(err);
  }
};

