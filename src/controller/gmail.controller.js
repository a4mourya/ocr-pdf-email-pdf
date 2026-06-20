const path = require('path');
const GmailService = require('../services/gmail.service');
const { DEFAULTS } = require('../config');
const { log } = require('../utils/logger');
const { postInvoiceJson } = require('../services/sap-post.service');
const service = new GmailService();

const asBool = (v, fallback) => (v === undefined ? fallback : String(v).toLowerCase() === 'true');
const asInt  = (v, fallback) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

function buildMessage(result, query) {
  const { savedCount, markedRead, details, outDir, jsonOutDir } = result;

  const jsonCount = (details || []).reduce((sum, d) => {
    if (!Array.isArray(d.extracts)) return sum;
    return sum + d.extracts.filter(x => x && x.json && !x.debug).length;
  }, 0);

  if (!savedCount) {
    return `No PDFs found for query "${query}". Try changing the query (e.g., remove 'is:unread' or add 'newer_than:90d').`;
  }

  const parts = [
    `Downloaded ${savedCount} PDF(s)`,
    jsonCount ? `extracted ${jsonCount} JSON file(s)` : `no JSON extracted`,
    markedRead ? `marked ${markedRead} email(s) as read` : `did not mark emails as read`,
    `PDF dir: ${outDir}`,
    `JSON dir: ${jsonOutDir}`
  ];
  return parts.join(' · ');
}

async function downloadAndMark(req, res) {
  try {
    const query      = req.query.query || DEFAULTS.QUERY;
    const outDir     = req.query.out ? path.resolve(process.cwd(), req.query.out) : DEFAULTS.OUT_DIR;
    const jsonOutDir = req.query.jsonOut ? path.resolve(process.cwd(), req.query.jsonOut) : undefined;
    const max        = asInt(req.query.max, DEFAULTS.MAX);
    const markRead   = asBool(req.query.markRead, DEFAULTS.MARK_READ);

    log('HTTP', `GET /download -> query="${query}", max=${max}, markRead=${markRead}, out=${outDir}${jsonOutDir ? ', jsonOut=' + jsonOutDir : ''}`);

    const result  = await service.processEmails({ query, outDir, max, markRead, jsonOutDir });
    const message = buildMessage(result, query);

    const posts = [];
for (const d of result.details || []) {
  for (const ex of d.extracts || []) {
    if (!ex?.json || ex.debug) {
      posts.push({ json: ex?.json || null, skipped: ex?.debug ? 'debug JSON' : 'no json file' });
      continue;
    }
    try {
      const resp = await postInvoiceJson(ex.json);
      posts.push({ json: ex.json, status: resp.status, response: resp.data });
    } catch (e) {
      posts.push({ json: ex.json, error: e.message });
    }
  }
}
//console.log(`posts__posts`, JSON.stringify(posts, null, 2));
return res.status(200).json({ ok: true, message, ...result, posts });

  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || String(err) });
  }
}

module.exports = { downloadAndMark };
