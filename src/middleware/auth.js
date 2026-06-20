function ensureAuth(req, res, next) {
      res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');

if (req.session && req.session.user) return next();
req.session.flash = { error: 'Please log in to continue.' };
return res.redirect('/');
}



module.exports = { ensureAuth };