const router = require('express').Router();
const upload = require('../middleware/upload');
const fileController = require('../controller/fileuploadController');

router.get('/fileupload', fileController.renderForm);
//router.post('/fileupload', upload.single('fileupload'), fileController.create);

router.post('/fileupload', (req, res, next) => {
  upload.single('fileupload')(req, res, (err) => {
    if (err) {                       // Multer rejected (e.g., not a PDF)
      req.session.error = req.session.error || err.message;
      return res.redirect('/fileupload');
    }
    // proceed to controller if upload is OK
    fileController.create(req, res, next);
  });
});

module.exports = router;