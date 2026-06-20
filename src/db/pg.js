const { Pool } = require('pg');
require('dotenv').config({ override: true });

/**
 * Prefer DATABASE_URL; else fall back to individual PG* env vars.
 */
const pool = new Pool(
  process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL, max: 10 }
    : {
        host: process.env.PGHOST,
        port: +(process.env.PGPORT || 5432),
        database: process.env.PGDATABASE,
        user: process.env.PGUSER,
        password: process.env.PGPASSWORD,
        max: 10,
      }
);

pool.on('error', (err) => {
  console.error('Unexpected PG pool error', err);
  // In a real service you may want to process.exit(1)
});

async function query(text, params) {
  const client = await pool.connect();
  try {
    return await client.query(text, params);
  } finally {
    client.release();
  }
}

module.exports = { pool, query };
