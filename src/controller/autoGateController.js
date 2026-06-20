const fetch = require("node-fetch"); // remove if Node 18+
require("dotenv").config();

/**
 * Render the main Auto Gate page (no DB, just initial empty render)
 */
exports.renderForm = async (req, res) => {
  try {
    const user = req.session.user;
    const successMsg = req.session.success;
    const errorMsg = req.session.error;

    delete req.session.success;
    delete req.session.error;

    res.render("autogate", {
      title: "Auto Gate",
      user,
      success: successMsg,
      error: errorMsg,
      data:[]
    });
  } catch (err) {
    console.error("Error rendering Auto Gate page:", err);
    res.status(500).send("Error loading Auto Gate page");
  }
};

/**
 * Fetch SAP API data with Basic Auth and paginate
 */
exports.fetchSAPData = async (req, res) => {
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

    // ✅ Flatten data (repeat header for each lineitem)
    const flattened = sapData.flatMap((record) =>
      (record.LINEITEMS || []).map((item) => ({
        GSTIN: record.GSTIN,
        NAME: record.NAME,
        PO_NUMBER: record.PO_NUMBER,
        PO_DATE: record.PO_DATE,
        NUMBER: record.NUMBER,
        PAN: record.PAN,
        IRN: record.IRN,
        DATE: record.DATE,
        GATENO: record.GATENO,
        DESCRIPTION: item.DESCRIPTION,
        MATERIAL: item.MATERIAL,
        HSN: item.HSN,
        IGSTAMOUNT: item.IGSTAMOUNT,
        SGSTAMOUNT: item.SGSTAMOUNT,
        CGSTAMOUNT: item.CGSTAMOUNT,
        CGSTPERCENT: item.CGSTPERCENT,
        SGSTPERCENT: item.SGSTPERCENT,
        IGSTPERCENT: item.IGSTPERCENT,
        NETAMOUNT: item.NETAMOUNT,
        TAXABLE: item.TAXABLE,
        UOM: item.UOM,
        QTY: item.QTY,
        RATE: item.RATE,
        KEY: record.KEY,
      }))
    );

    // ✅ Pagination logic
    const page = parseInt(req.query.page) || 1;
    const limit = 10;
    const totalItems = flattened.length;
    const totalPages = Math.ceil(totalItems / limit);
    const start = (page - 1) * limit;
    const end = start + limit;
    const paginatedData = flattened.slice(start, end);

    res.json({
      currentPage: page,
      totalPages,
      totalItems,
      data: paginatedData,
    });
  } catch (err) {
    console.error("Error fetching SAP AutoGate data:", err);
    res.status(500).json({ error: "Failed to fetch SAP data" });
  }
};

/**
 * POST selected data to another SAP endpoint
 */
exports.postSelectedToSAP = async (req, res) => {
  try {
    const payload = req.body; // selected JSON
    const postUrl = process.env.SAP_GATE_POST_URL;

    const authHeader =
      "Basic " +
      Buffer.from(
        `${process.env.SAP_BASIC_USER}:${process.env.SAP_BASIC_PASS}`
      ).toString("base64");
      
    console.log("📡 Sending to SAP:", postUrl);
    console.log("🔐 Auth user:", process.env.SAP_BASIC_USER);
    console.log("📦 Payload:", JSON.stringify(payload, null, 4));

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
      console.log("✅ SAP JSON Response:", result);
      res.json({ message: "Data sent successfully", response: result });
    } else {
      // If SAP returned HTML or plain text, capture and log it
      const text = await response.text();
      console.error("⚠️ SAP returned non-JSON response:\n", text.slice(0, 500));
      res.status(500).json({
        error: "SAP did not return valid JSON",
        sapResponseSnippet: text.slice(0, 300) + "...",
      });
    }
  } catch (err) {
    console.error("❌ Error posting data to SAP:", err);
    res.status(500).json({ error: "Failed to post data to SAP" });
  }
};

