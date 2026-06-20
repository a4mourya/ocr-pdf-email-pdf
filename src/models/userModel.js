const { pool } = require('../db');


async function findByEmail(username, comp_code) {
     const { rows } = await pool.query(
    `
    SELECT *
    FROM tearmsdb.users
    WHERE LOWER(TRIM(username)) = LOWER(TRIM($1))
      AND TRIM(comp_code::text) = TRIM($2::text)
    LIMIT 1
    `,
    [username, comp_code]
  );

  return rows[0] || null;
}


async function findById(id) {
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1 LIMIT 1', [id]);
    return rows[0] || null;
}


async function createUser({ username, comp_code, password_hash }) {
    const { rows } = await pool.query(
        'INSERT INTO tearmsdb.users (username,comp_code, password) VALUES ($1, $2,$3) RETURNING id, username, created_at',
        [username,comp_code, password_hash]
    );
    return rows[0];
}


module.exports = { findByEmail, findById, createUser };