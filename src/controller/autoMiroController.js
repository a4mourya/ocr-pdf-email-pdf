const fetch = require("node-fetch");
require("dotenv").config();

/**
 * Render Auto Miro page (first load empty)
 */
exports.renderForm = async (req, res) => {
  try {
    const user = req.session.user;
    const successMsg = req.session.success;
    const errorMsg = req.session.error;

    delete req.session.success;
    delete req.session.error;

    res.render("automiro", {
      title: "Auto Miro",
      user,
      success: successMsg,
      error: errorMsg,
      data: [],
    });
  } catch (err) {
    console.error("Error loading Auto Miro:", err);
    res.status(500).send("Error loading Auto Miro page");
  }
};

/**
 * Fetch SAP MIRO data and paginate
 */
exports.fetchSAPData = async (req, res) => {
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

    // Pagination
    const page = parseInt(req.query.page) || 1;
    const limit = 10;
    const totalItems = sapData.length;
    const totalPages = Math.ceil(totalItems / limit);
    const start = (page - 1) * limit;
    const paginatedData = sapData.slice(start, start + limit);

    res.json({
      currentPage: page,
      totalPages,
      totalItems,
      data: paginatedData,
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
