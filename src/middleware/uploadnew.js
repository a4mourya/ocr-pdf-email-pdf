// src/middleware/upload.js
const multer = require('multer');
const path = require('path');

// ---------- Allowed types ----------
const ALLOWED = {
  mime: {
    pdf: new Set(['application/pdf']),
    image: new Set([
      'image/jpeg', 'image/png', 'image/webp', 'image/gif',
      'image/tiff', 'image/bmp', 'image/heic', 'image/heif'
    ])
  },
  ext: {
    pdf: new Set(['.pdf']),
    image: new Set([
      '.jpg', '.jpeg', '.png', '.webp', '.gif',
      '.tif', '.tiff', '.bmp', '.heic', '.heif'
    ])
  }
};

// ---------- Helpers ----------
function detectKindFromFile(file) {
  const ext = (path.extname(file.originalname) || '').toLowerCase();
  const mt  = (file.mimetype || '').toLowerCase();
  if (ALLOWED.ext.pdf.has(ext) || ALLOWED.mime.pdf.has(mt)) return 'pdf';
  if (ALLOWED.ext.image.has(ext) || ALLOWED.mime.image.has(mt)) return 'image';
  return null;
}

// Prefer explicit "fileKind" if client sends it (pdf|image), else auto-detect
function resolveKind(req, file) {
  const fromBody = (req.body && String(req.body.fileKind || '').toLowerCase()) || '';
  if (fromBody === 'pdf' || fromBody === 'image') return fromBody;
  return detectKindFromFile(file);
}

// ---------- Multer setup (memory storage for pdf-parse) ----------
const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  const kind = resolveKind(req, file);
  if (!kind) return cb(new Error('Unsupported file type. Only PDF or image files are allowed.'));

  const ext = (path.extname(file.originalname) || '').toLowerCase();
  const mt  = (file.mimetype || '').toLowerCase();

  // Be lenient when mimetype is "application/octet-stream" and extension is correct
  const mimeOk = ALLOWED.mime[kind].has(mt) ||
                 (mt === 'application/octet-stream' && ALLOWED.ext[kind].has(ext));
  const extOk  = ALLOWED.ext[kind].has(ext);

  if (!mimeOk || !extOk) {
    return cb(new Error(`File type mismatch. Expected a valid ${kind.toUpperCase()} (${Array.from(ALLOWED.ext[kind]).join(', ')}).`));
  }

  cb(null, true);
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: Number(process.env.UPLOAD_MAX_BYTES || 10 * 1024 * 1024) // 10 MB default
  }
});

// Field names you’d *prefer* to pick if multiple files are present
const PREFERRED_KEYS = (process.env.UPLOAD_PREFERRED_KEYS || 'file,pdf,invoice,fileupload')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

/**
 * Middleware:
 * - Accepts files from ANY field name (no "Unexpected field" anymore)
 * - Picks the first preferred key (file/pdf/invoice/fileupload) or the first file
 * - Sets req.file (with .buffer, .originalname, etc.) for your controller
 */
function singleFile(req, res, next) {
  upload.any()(req, res, (err) => {
    if (err) {
      const msg = err && err.message ? err.message : 'Upload failed';
      return res.status(400).json({ ok: false, error: msg });
    }

    const files = req.files || [];
    if (!files.length) {
      return res.status(400).json({ ok: false, error: 'No file uploaded. Send as form-data with a File field.' });
    }

    // Pick preferred fieldname, else just take the first file
    req.file = files.find(f => PREFERRED_KEYS.includes(f.fieldname)) || files[0];

    // optional: attach the resolved kind (pdf|image) if you need it downstream
    req.fileKind = resolveKind(req, req.file);

    return next();
  });
}

module.exports = {
  // raw multer instance (useful if you ever need custom routes)
  upload,
  // the ready-to-use middleware most routes need
  singleFile
};
