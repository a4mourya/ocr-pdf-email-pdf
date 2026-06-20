// controllers/mobileAppApiController.js
const fetch = require("node-fetch");
const { findByEmail, createUser } = require('../models/userModel');
const bcrypt = require('bcrypt');
/**
 * 📤 Get Auto Gate Selected Data to SAP (for mobile app)
 */
exports.fetchSAPDataMobile = async (req, res) => {
  try {
    const sapUrl = process.env.SAP_API_URL;
    const authHeader =
      "Basic " +
      Buffer.from(
        `${process.env.SAP_USERNAME}:${process.env.SAP_PASSWORD}`
      ).toString("base64");

    const response = await fetch(sapUrl, {
      headers: {
        Authorization: authHeader,
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(`SAP API error: ${response.status} - ${response.statusText}`);
    }

    const sapData = await response.json();

    // ✅ Directly return SAP response without modification
    res.json({
      success: true,
      message: 'Data Found',
      data: sapData,
    });
  } catch (err) {
    console.error("❌ Mobile SAP Fetch Error:", err);
    res.status(500).json({
      success: false,
      message: "Failed to fetch SAP data",
      error: err.message,
    });
  }
};


/**
 * 📤 Post Auto Gate Selected Data to SAP (for mobile app)
 */
exports.postSelectedToSAPMobile = async (req, res) => {
  try {
    const payload = req.body;
    const postUrl = process.env.SAP_URL;

    const authHeader =
      "Basic " +
      Buffer.from(
        `${process.env.SAP_PASSWORD}:${process.env.SAP_PASSWORD}`
      ).toString("base64");

    console.log("📡 Sending data to SAP for Mobile:", postUrl,payload);

    const response = await fetch(postUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: authHeader,
      },
      body: JSON.stringify(payload),
    });

    const contentType = response.headers.get("content-type") || "";
    let result;

    if (contentType.includes("application/json")) {
      result = await response.json();
      res.json({
        success: true,
        message: "Data sent successfully to SAP",
        response: result,
      });
    } else {
      const text = await response.text();
      res.status(500).json({
        success: false,
        message: "SAP returned non-JSON response",
        snippet: text.slice(0, 300),
      });
    }
  } catch (err) {
    console.error("❌ Mobile SAP Post Error:", err);
    res.status(500).json({ success: false, message: "Failed to send data to SAP" });
  }
};


/**
 * Fetch SAP AutoMigo API data and paginate (for mobile app)
 */
exports.fetchSAPDataAutomigo = async (req, res) => {
  try {
    const sapUrl =process.env.SAP_MIGO_GET_URL;

    const authHeader =
      "Basic " +
      Buffer.from(
        `${process.env.SAP_USERNAME || ""}:${process.env.SAP_PASSWORD || ""}`
      ).toString("base64");

    const response = await fetch(sapUrl, {
      headers: {
        Authorization: authHeader,
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(`SAP API error: ${response.status} - ${response.statusText}`);
    }

    const sapData = await response.json();
    if (!Array.isArray(sapData)) {
      return res.status(400).json({ error: "Unexpected SAP response format" });
    }

    // ✅ Pagination
    const page = parseInt(req.query.page) || 1;
    const limit = 10;
    const totalItems = sapData.length;
    const totalPages = Math.ceil(totalItems / limit);
    const start = (page - 1) * limit;
    const end = start + limit;
    const paginatedData = sapData.slice(start, end);

    res.json({
      currentPage: page,
      totalPages,
      totalItems,
      data: paginatedData,
    });
  } catch (err) {
    console.error("Error fetching SAP Auto Migo data:", err);
    res.status(500).json({ error: "Failed to fetch SAP data" });
  }
};



/**
 * 📤 Post AutoMigo Selected Data to SAP (for mobile app)
 */

exports.postMigoData = async (req, res) => {
  try {
    const payload = req.body;
    const postUrl = process.env.SAP_MIGO_POST_URL;

    const authHeader =
      "Basic " +
      Buffer.from(`${process.env.SAP_USERNAME}:${process.env.SAP_PASSWORD}`).toString("base64");

    console.log("📡 Posting to SAP Migo:", postUrl);
    console.log("📦 Payload:", JSON.stringify(payload, null, 2));

    const response = await fetch(postUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: authHeader,
      },
      body: JSON.stringify(payload),
    });

    const contentType = response.headers.get("content-type") || "";
    let result;

    if (contentType.includes("application/json")) {
      result = await response.json();
      res.json({ status:true,message: "Data sent successfully to SAP Migo", response: result });
    } else {
      const text = await response.text();
      console.error("⚠️ SAP returned non-JSON response:\n", text.slice(0, 500));
      res.status(500).json({
        error: "SAP did not return valid JSON",
        sapResponseSnippet: text.slice(0, 300) + "...",
      });
    }
  } catch (err) {
    console.error("❌ Error posting to SAP Migo:", err);
    res.status(500).json({ error: "Failed to post data to SAP Migo" });
  }
};



exports.fetchSAPDataAutoMiro = async (req, res) => {
  try {
    const sapUrl = process.env.SAP_MIRO_GET_URL;

    const authHeader =
      "Basic " +
      Buffer.from(
        `${process.env.SAP_USERNAME}:${process.env.SAP_PASSWORD}`
      ).toString("base64");

    const response = await fetch(sapUrl, {
      headers: {
        Authorization: authHeader,
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(`SAP API error: ${response.status}`);
    }

    const sapData = await response.json();
    if (!Array.isArray(sapData)) {
      return res.status(400).json({ error: "Unexpected SAP response format" });
    }

    res.json({
      status:true,
      msg:'data get succesfully',
      data: sapData,
    });
  } catch (err) {
    console.error("Error fetching SAP MIRO:", err);
    res.status(500).json({ error: "Failed to fetch SAP data" });
  }
};

/**
 * Post selected MIRO records to SAP
 */
exports.postMiroData = async (req, res) => {
  try {
    const payload = req.body;
    const sapUrl = process.env.SAP_MIRO_POST_URL;

    const authHeader =
      "Basic " +
      Buffer.from(
        `${process.env.SAP_USERNAME}:${process.env.SAP_PASSWORD}`
      ).toString("base64");

    console.log("📡 Posting to SAP MIRO →", sapUrl);
    console.log("📦 Payload:", JSON.stringify(payload, null, 2));

    const response = await fetch(sapUrl, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    const contentType = response.headers.get("content-type");

    if (contentType.includes("application/json")) {
      const result = await response.json();
      res.json({
        message: "Data sent successfully to SAP MIRO",
        response: result,
      });
    } else {
      const text = await response.text();
      res.status(500).json({
        error: "SAP did not return valid JSON",
        sapResponseSnippet: text.slice(0, 300) + "...",
      });
    }
  } catch (err) {
    console.error("❌ SAP MIRO POST error:", err);
    res.status(500).json({ error: "Failed to send data to SAP MIRO" });
  }
};




exports.userLogin = async (req, res) => {
  try {
    console.log(`${req.body}`);
      const { username, comp_code, password } = req.body;
     const usernameClean = String(username || '').trim();
      const compCodeClean = String(comp_code || '').trim();
      const passwordClean = String(password || '').trim();
    

       const user = await findByEmail(usernameClean, compCodeClean);
      ///console.log(`_${JSON.stringify(user)}_`);
              if (!user) {
               return res.status(401).json({
              title: 'Login',errors: [{ msg: 'Invalid username or company code' }],old: { username, comp_code }, });
             
            }
      
              const isMatch = await bcrypt.compare(passwordClean, user.password);
    
              if (isMatch) {
                  let data = { id: user.id, name: user.username, comp_code: user.comp_code };
                   return res.status(200).json({
              title: 'Login Sucessfully',status:true,data:data, });
              }
      
             return res.status(401).json({
              title: 'Invalid Password',status:false,old: { username, comp_code }, });

  } catch (err) {
    console.error("❌ Login  error:", err);
    res.status(500).json({ error: "Failed to send data for Login" });
  }
};