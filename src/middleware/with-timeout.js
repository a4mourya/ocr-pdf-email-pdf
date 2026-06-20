function withTimeout(ms = 15 * 60_000) {
  return (req, res, next) => {
    let done = false;
    const clear = () => { if (!done) { clearTimeout(timer); done = true; } };
    const timer = setTimeout(() => {
      if (res.headersSent || res.writableEnded) return;
      res.set('Connection', 'close');
      res.status(504).json({ ok: false, error: `Request timed out after ${ms}ms` });
    }, ms);
    res.once('finish', clear);
    res.once('close', clear);
    res.once('error', clear);
    next();
  };
}
module.exports = { withTimeout };