const fs = require('fs');
const path = require('path');

function sanitize(name) {
  return (name || '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
}

async function uniquePath(dir, base) {
  const ext = path.extname(base);
  const name = path.basename(base, ext);
  let candidate = path.join(dir, base);
  let i = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${name} (${i++})${ext}`);
  }
  return candidate;
}

module.exports = { sanitize, uniquePath };
