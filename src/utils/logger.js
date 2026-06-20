function log(step, msg = "") {
  const t = new Date().toISOString().split("T")[1].replace("Z", "");
  console.log(`[${t}] ${step}${msg ? " - " + msg : ""}`);
}
module.exports = { log };
