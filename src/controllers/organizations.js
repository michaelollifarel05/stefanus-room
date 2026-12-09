export function createOrganizationController({ pool }) {
  const listOrganizations = async (req) => {
    const { rows } = await pool.query(
      'SELECT * FROM organizations ORDER BY name,id LIMIT $1 OFFSET $2',
      [req.validatedQuery.limit, req.validatedQuery.offset],
    );
    return rows;
  };

  return { listOrganizations };
}
