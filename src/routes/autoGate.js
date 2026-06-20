const express = require("express");
const router = require('express').Router();
const autoGateController = require('../controller/autoGateController');


router.get('/autogate', autoGateController.renderForm);
router.get("/api/autogate", autoGateController.fetchSAPData);
router.post("/api/autogate/post", autoGateController.postSelectedToSAP);

module.exports = router;