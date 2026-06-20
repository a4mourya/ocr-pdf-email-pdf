const router = require('express').Router();
const autoMiroController = require('../controller/autoMiroController');


router.get('/automiro', autoMiroController.renderForm);
router.get("/api/automiro", autoMiroController.fetchSAPData);
router.post("/api/automiro/post", autoMiroController.postMiroData);

module.exports = router;