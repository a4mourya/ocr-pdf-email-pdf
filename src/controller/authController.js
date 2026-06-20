const bcrypt = require('bcrypt');
const { validationResult } = require('express-validator');
const { findByEmail, createUser } = require('../models/userModel');

// Register user
exports.postRegister = async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
        return res.status(422).render('auth/register', {
            title: 'Register',
            errors: errors.array(),
            old: req.body,
            useLayout: false
        });
    }
    const { username, comp_code, password } = req.body;
    // Check if username and company code already exists
    const usernameClean = String(username || '').trim();
      const compCodeClean = String(comp_code || '').trim();
    const existingUser = await findByEmail(usernameClean, compCodeClean);


    if (existingUser) {
        return res.status(409).render('auth/register', {
            title: 'Register',
            errors: [{ msg: 'Username already in use' }],
            old: req.body,
            useLayout: false
        });
    }
    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);
    // Create new user
    const newUser = await createUser({ username, comp_code, password_hash: hashedPassword });
    // Auto-login new user
    req.session.user = { id: newUser.id, name: newUser.username };
    req.session.flash = { success: `Welcome, ${newUser.username}! Your account was created.` };
    res.redirect('/dashboard');
}

// Login user
exports.login = async (req, res) => {
    const { username, comp_code, password } = req.body;
     const usernameClean = String(username || '').trim();
      const compCodeClean = String(comp_code || '').trim();
      const passwordClean = String(password || '').trim();
    try {
        const user = await findByEmail(usernameClean, compCodeClean);
///console.log(`_${JSON.stringify(user)}_`);
        if (!user) {
            return res.status(401).render('auth/login', {
                title: 'Login',
                errors: [{ msg: 'Invalid username or company code' }],
                old: { username, comp_code },
                useLayout: false
            });
        }

        const isMatch = await bcrypt.compare(passwordClean, user.password);
console.log(`____${isMatch}___`);
        if (isMatch) {
            req.session.user = { id: user.id, name: user.username, comp_code: user.comp_code };
            return res.redirect('/dashboard');
        }

        res.status(401).render('auth/login', {
            title: 'Login',
            errors: [{ msg: 'Invalid password' }],
            old: { username, comp_code },
            useLayout: false
        });

    } catch (err) {
        console.error(err);
        res.status(500).render('auth/login', {
            title: 'Login',
            errors: [{ msg: 'Server error. Please try again.' }],
            old: { username, comp_code },
            useLayout: false
        });
    }
};
// Logout user
exports.postLogout = async (req, res) => {
    req.session.destroy(() => {
        res.redirect('/');
    });
}
