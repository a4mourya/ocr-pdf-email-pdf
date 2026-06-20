const { login, postRegister, postLogout } = require('../controller/authController');

const router = require('express').Router();



// FrontEnd Routes
router.get('/', (req, res) => {
  res.render('auth/login', { title: 'Login', errors: [], old: {}, useLayout: false });
});
router.get('/register', (req, res) => {
  res.render('auth/register', { title: 'Register', errors: [], old: {}, useLayout: false });
});



// backendRoutes
router.post('/', login);
router.post('/register', postRegister);
router.post('/logout', postLogout);

module.exports = router;
