const { pool } = require('../db');

async function fileupload({ name, file,json_data }) {
    const { rows } = await pool.query(
        'INSERT INTO tearmsdb.files (filename, filepath,json_data) VALUES ($1, $2,$3) RETURNING id, filename, filepath,json_data created_at',
        [name, file,json_data]
    );
    return rows[0];
}


module.exports = { fileupload };