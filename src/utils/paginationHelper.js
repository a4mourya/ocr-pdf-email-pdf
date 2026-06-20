exports.paginate = async (pool, baseQuery, params = [], page = 1, limit = 10) => {
  const offset = (page - 1) * limit;

  const countQuery = `SELECT COUNT(*) FROM (${baseQuery}) AS count_table`;
  const countResult = await pool.query(countQuery, params);
  const totalCount = parseInt(countResult.rows[0].count);
  const totalPages = Math.ceil(totalCount / limit);

  const dataQuery = `${baseQuery} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
  const dataResult = await pool.query(dataQuery, [...params, limit, offset]);

  return {
    data: dataResult.rows,
    totalCount,
    totalPages,
    currentPage: page
  };
};
