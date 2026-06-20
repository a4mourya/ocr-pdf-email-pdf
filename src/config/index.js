const path = require('path');
require('dotenv').config({ override: true });

const SCOPES = [""];

const PATHS = {
  CREDENTIALS: process.env.CREDENTIALS_PATH || path.join(process.cwd(), "credentials.json"),
  TOKEN: process.env.TOKEN_PATH || path.join(process.cwd(), "token.json"),
};

const DEFAULTS = {
  QUERY: process.env.DEFAULT_QUERY || "has:attachment filename:pdf is:unread",
  OUT_DIR: process.env.OUT_DIR || path.join(process.cwd(), "downloads"),
  MAX: Number(process.env.MAX || 200),
  MARK_READ: String(process.env.MARK_READ || "true").toLowerCase() === "true",
};

module.exports = { SCOPES, PATHS, DEFAULTS };
