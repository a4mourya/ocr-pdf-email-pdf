const minimist = require('minimist');
const path = require('path');
const GmailService = require('../services/gmail.service.js');
const { DEFAULTS } = require('../config/index.js');
const { log } = require('../utils/logger.js');

const argv = minimist(process.argv.slice(2), {
  string: ["query", "out"],
  number: ["max"],
  boolean: ["markRead"],
  alias: { q: "query", o: "out", m: "max" },
  default: {
    query: DEFAULTS.QUERY,
    out: DEFAULTS.OUT_DIR,
    max: DEFAULTS.MAX,
    markRead: DEFAULTS.MARK_READ
  }
});

(async () => {
  try {
    const service = new GmailService();
    log("START", "Processing…");
    const result = await service.processEmails({
      query: argv.query,
      outDir: path.resolve(process.cwd(), argv.out),
      max: argv.max,
      markRead: argv.markRead
    });
    console.log("\nSummary:", {
      scanned: result.scanned,
      savedCount: result.savedCount,
      markedRead: result.markedRead,
      outDir: result.outDir
    });
    if (result.savedCount === 0) {
      console.log('\nNo PDFs found. Try queries like:');
      console.log('  --query "has:attachment filename:pdf"');
      console.log('  --query "has:attachment filename:pdf is:unread newer_than:90d"');
      console.log('  --query "from:billing@vendor.com filename:pdf"');
    }
  } catch (err) {
    console.error("Error:", err?.stack || err?.message || String(err));
    process.exit(1);
  }
})();
