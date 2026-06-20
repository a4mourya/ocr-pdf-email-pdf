// routes/mobileApi.js
const express = require("express");
const router = express.Router();
const mobileAppApiController = require("../controller/mobileAppApiController");



// 🟢 GET SAP data for mobile app (Auto Gate)
router.get("/sap-data", mobileAppApiController.fetchSAPDataMobile);

// 🔵 POST selected data to SAP (Auto Gate)
router.post("/sap-send", mobileAppApiController.postSelectedToSAPMobile);


// 🟢 GET SAP data for mobile app (Auto Migo)
router.get("/sap-dataAutomigo",mobileAppApiController.fetchSAPDataAutomigo);

// 🔵POST SAP data for mobile app (Auto Migo)
router.post("/sap-sendAutomigo",mobileAppApiController.postMigoData);


// 🟢 GET SAP data for mobile app (Auto Miro)
router.get("/sap-dataAutoMiro",mobileAppApiController.fetchSAPDataAutoMiro);

// 🔵POST SAP data for mobile app (Auto Miro)
router.post("/sap-sendAutoMiro",mobileAppApiController.postMiroData);
router.post("/login_user",mobileAppApiController.userLogin);









module.exports = router;
