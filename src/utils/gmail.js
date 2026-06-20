function decodeBase64Url(data) {
  const base64 = data.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(base64, "base64");
}

function* walkParts(part) {
  if (!part) return;
  if (Array.isArray(part.parts)) {
    for (const p of part.parts) yield* walkParts(p);
  }
  yield part;
}

function headerValue(headers, name) {
  const h = (headers || []).find(h => h.name?.toLowerCase() === name.toLowerCase());
  return h?.value || "";
}

// "Sender Name" <user@example.com>  OR  user@example.com
function parseFromEmail(fromHeader = "") {
  const first = fromHeader.split(",")[0].trim();
  const m = first.match(/^(?:"?([^"]*)"?\s*)?<(.+?)>$/);
  if (m) return { name: (m[1] || "").trim(), email: m[2].trim() };
  return { name: "", email: first.replace(/^"+|"+$/g, "") };
}

module.exports = { decodeBase64Url, walkParts, headerValue, parseFromEmail };
