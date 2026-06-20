const router = require('express').Router();
const autoMigoController = require('../controller/autoMigoController');

router.get('/automigo', autoMigoController.renderForm);
router.get("/api/automigo", autoMigoController.fetchSAPData);
router.post("/api/automigo/post", autoMigoController.postMigoData);






module.exports = router;