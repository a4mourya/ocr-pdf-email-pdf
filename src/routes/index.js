const express = require('express');
const router = express.Router();
const multerLib = require('multer');
const authRoutes = require('./auth');
const dashboardRoutes = require('./dashboard');
const fileuploadRoutes = require('./fileupload');
const autoGate = require('./autoGate.js');
const autoMigo = require('./autoMigo.js');
const autoMiro = require('./autoMiro.js');
const mobileApiRoutes = require('./mobileApi.js'); // ✅ NEW IMPORT


const { ensureAuth } = require('../middleware/auth');
const { downloadAndMark } =require('../controller/gmail.controller.js');
const { withTimeout } = require('../middleware/with-timeout');
const upload = require('../middleware/upload');
const { extractAndSync } = require('../controller/invoiceControllerDB.js');
router.get('/download', withTimeout(15 * 60 * 1000), downloadAndMark);
const { singleFile } = require('../middleware/uploadnew.js');


router.get('/', (req, res) => {
  if (req.session.user) {
    return res.redirect('/dashboard'); // use the real route
  }
  return res.render('auth/login', {
    title: 'Login',
    errors: [],
    old: {},
    layout: false,           // express-ejs-layouts flag
  });
});

router.post('/extract-and-sync', singleFile, extractAndSync);
router.post('/save', async (req, res, next) => {
  try {
    const { vendorKey='default', canonical_path, source_path, transform=null } = req.body;
    if (!canonical_path || !source_path) {
      return res.status(400).json({ ok:false, error:'canonical_path and source_path are required' });
    }
    const r = await saveMapping({ vendorKey, canonical_path, source_path, transform });
    res.json(r);
  } catch (e) { next(e); }
});

// ✅ Mount mobile APIs (no authentication for mobile unless needed)
router.use('/api/mobile', mobileApiRoutes);

// Mount sub-routers
router.use(authRoutes);                      // e.g., /login, /logout, /register
router.use(ensureAuth, dashboardRoutes);     // should define GET /dashboard → res.render('dashboard')
router.use(ensureAuth, fileuploadRoutes);    // e.g., /fileupload
router.use(ensureAuth, autoGate);
router.use(ensureAuth, autoMigo);
router.use(ensureAuth, autoMiro);




module.exports = router;
