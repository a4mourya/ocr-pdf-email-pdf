console.log(">>> Loaded src/app.js");
const path = require('path');
const express = require('express');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const morgan = require('morgan');
const expressLayouts = require('express-ejs-layouts');
const dotenv = require('dotenv');
dotenv.config();


const app = express();
app.use(express.json({ limit: "10mb" })); // parse JSON bodies
app.use(express.urlencoded({ extended: true }));

const { pool } = require('./db');
const routes = require('./routes');


const PORT = process.env.PORT || 3097;


// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(expressLayouts);
app.set('layout', 'layout');

// Static + parsers
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(morgan('dev'));
app.use(express.static('public'));


// Sessions (stored in PostgreSQL)
app.use(session({
    store: new pgSession({
        pool: pool,                    // your existing pg pool
        schemaName: 'tearmsdb',       // 👈 add this
        tableName: 'session'         // 👈 matches your table
    }),
    secret: process.env.SESSION_SECRET || 'keyboard cat',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 30 * 24 * 60 * 60 * 1000 } // 30 days
}));


// Tiny flash helper (no extra package)
app.use((req, res, next) => {
    res.locals.flash = req.session.flash || {};
    delete req.session.flash;
    next();
});


// Expose logged-in user to views
app.use((req, res, next) => {
    res.locals.currentUser = req.session.user || null;
    next();
});
app.use((req, res, next) => {
    res.locals.user = req.session.user || null;
    next();
});

app.use((req, res, next) => {
  res.locals.currentRoute = req.path;  // ✅ now accessible in ALL EJS files
  next();
});


// Routes
app.use('/', routes);


// 404
app.use((req, res) => {
    res.status(404).render('404', { title: 'Not Found' });
});

// ✅ Test DB connection once at startup
pool.connect()
    .then(client => {
        console.log('✅ Database connected successfully');
        client.release();
    })
    .catch(err => {
        console.error('❌ Database connection error:', err.stack);
    });

// const server =app.listen(PORT, () => console.log(` 🚀 Server running on http://localhost:${PORT}`));
const os = require('os');
const networkInterfaces = os.networkInterfaces();
const ip = Object.values(networkInterfaces)
  .flat()
  .find((iface) => iface.family === 'IPv4' && !iface.internal)?.address || 'localhost';

const server = app.listen(3096, () => {
  console.log("Server running on http://localhost:3096");
});

/** BUMP TIMEOUTS ABOVE YOUR ROUTE TIMEOUT WINDOW **/
server.requestTimeout = 20 * 60_000;   // default 5 min (or 2 min on some Node versions); set to 20 min
server.headersTimeout = 21 * 60_000;   // must be > requestTimeout
server.keepAliveTimeout = 22 * 60_000; // slightly larger

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  res.status(500).json({ ok: false, error: err?.message || String(err) });
});
