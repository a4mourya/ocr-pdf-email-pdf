const fs = require('fs');
const path = require('path');
const multer = require('multer');
const {formatDateTime} = require('../middleware/Helper');
const UPLOAD_DIR = path.join(__dirname, '..', 'public', 'pdfupload');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function sanitize(name) {
  return name.trim().replace(/\s+/g, '-').replace(/[^a-zA-Z0-9\-\.]/g, '');
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const base = sanitize(path.basename(file.originalname, ext) || 'file');
    const stamp = formatDateTime(new Date(), 'Asia/Kolkata');
    let finalName = `${base}_${stamp}${ext}`;
    let counter = 1;
    while (fs.existsSync(path.join(UPLOAD_DIR, finalName))) {
      finalName = `${base}_${stamp}-${counter}${ext}`;
      counter += 1;
    }
    cb(null, finalName);
  }
});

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
    image: new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.tif', '.tiff', '.bmp', '.heic', '.heif'])
  }
};

// IMPORTANT: select must be BEFORE file input in the form
const fileFilter = (req, file, cb) => {
  const kind = (req.body && String(req.body.fileKind || '').toLowerCase()) || null;
  const ext = (path.extname(file.originalname) || '').toLowerCase();

  if (!kind || !ALLOWED.mime[kind]) {
    if (req.session) req.session.error = 'Please choose PDF or Image from the dropdown.';
    return cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', 'fileupload'));
  }

  // be lenient with mimetype when clients send 'application/octet-stream'
  const mimeOk = ALLOWED.mime[kind].has(file.mimetype) ||
                 (file.mimetype === 'application/octet-stream' && ALLOWED.ext[kind].has(ext));
  const extOk = ALLOWED.ext[kind].has(ext);

  if (mimeOk && extOk) return cb(null, true);

  if (req.session) req.session.error = `Only ${kind.toUpperCase()} files are allowed`;
  return cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', 'fileupload'));
};

module.exports = multer({
  storage,
  fileFilter,
  limits: { fileSize: 10 * 1024 * 1024 } // 10 MB
});
