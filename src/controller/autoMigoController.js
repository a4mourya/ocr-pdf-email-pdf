const fetch = require("node-fetch"); // Remove if Node 18+
require("dotenv").config();

/**
 * Render Auto Migo main page (no DB, empty first render)
 */
exports.renderForm = async (req, res) => {
  try {
    const user = req.session.user;
    const successMsg = req.session.success;
    const errorMsg = req.session.error;

    delete req.session.success;
    delete req.session.error;

    res.render("automigo", {
      title: "Auto Migo",
      user,
      success: successMsg,
      error: errorMsg,
      data: [],
    });
  } catch (err) {
    console.error("Error rendering Auto Migo page:", err);
    res.status(500).send("Error loading Auto Migo page");
  }
};

/**
 * Fetch SAP API data and paginate
 */
exports.fetchSAPData = async (req, res) => {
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
 * Post selected data to SAP Migo POST endpoint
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
      res.json({ message: "Data sent successfully to SAP Migo", response: result });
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