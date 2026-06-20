const path = require('path');
const fsp = require('fs/promises');

const { fileupload } = require('../models/fileModel');
const {extractPdfText }=require('../services/pdfService');
const {extractInvoiceJsonWithZod}=require('../services/aiExtractionService');
const {extractInvoiceJsonFromImage}=require('../services/aiExtractionService.zod');
const { postInvoiceJson } = require('../services/sap-post-with-web.service');

exports.renderForm = (req, res) => {
  const successMsg = req.session.success;
  const errorsMsg = req.session.error;
  delete req.session.success;
  delete req.session.error;

  res.render('fileupload', { title: 'fileupload',user: req.session.user,success: successMsg,error: errorsMsg, dl: req.query.dl || ''});
};

exports.create = async (req, res, next) => {

    //console.log(req.body.fileKind);return false;
  try {
    if (!req.file) return res.status(400).send('No file uploaded.');

    const savedName = req.file.filename;
    const filepath = `/pdfupload/${savedName}`;
    const absPath  = req.file.path || path.join(process.cwd(), 'public', 'pdfupload', savedName);

    // 1) Extract + 2) AI → JSON
    let invoiceJson;
    if(req.body.fileKind=='pdf'){
        const rawText = await extractPdfText(absPath);
        invoiceJson = await extractInvoiceJsonWithZod(rawText);

    }else if(req.body.fileKind=='image'){
     invoiceJson = await extractInvoiceJsonFromImage({imagePath: absPath,
        mimetype: req.file.mimetype});
    }
    
   
    // 3) Save to DB (optional)
    try {
      await fileupload({ name: savedName, file: filepath, data: invoiceJson });
    } catch (dbErr) {
      req.session.error = `Failed to save invoice JSON: ${dbErr.message}`;
    }

    // 4) Write .txt to a public folder
    const pretty    = JSON.stringify(invoiceJson, null, 2);
    const filename  = `invoice_${new Date().toISOString().replace(/[:.]/g, '-')}.txt`;
    const exportDir = path.join(process.cwd(), 'public', 'invoice_txt_exports');
    await fsp.mkdir(exportDir, { recursive: true });
    const filePath = path.join(exportDir, filename);
    await fsp.writeFile(filePath, pretty, 'utf8');

    let sapMsg = '';
    try {
      const sapResp = await postInvoiceJson(invoiceJson);
      // Try to extract something meaningful for the toast/message
      const summary = typeof sapResp === 'string' ? sapResp : JSON.stringify(sapResp);
      sapMsg = ` • SAP sync OK`;
      // If you want to store SAP response along with the doc, uncomment:
      // await fileupload({ name: `${savedName}-sap`, file: 'SAP', data: { request: invoiceJson, response: sapResp } });
    } catch (sapErr) {
      // Don’t kill the flow—user can still download the extracted JSON
      const prev = req.session.error ? `${req.session.error}; ` : '';
      req.session.error = `${prev}SAP sync failed: ${sapErr.message}`;
      sapMsg = ` • SAP sync failed`;
      console.log(`${prev}SAP sync failed: ${sapErr.message}`);
    }

    // 6) Success + redirect to form with download link
    req.session.success = `Extraction complete${sapMsg}.`;

    // dl points to a static file under /public (served by express.static)
    return res.redirect(`/fileupload?dl=${encodeURIComponent('/invoice_txt_exports/' + filename)}`);
  } catch (err) {
    return next(err);
  }
};
