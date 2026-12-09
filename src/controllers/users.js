import { transaction, audit } from '../db.js';
import { fail } from '../domain.js';
import { USER_COLUMNS } from '../middleware/auth.js';
import { createAccount } from '../services/accounts.js';

export function createUserController({ pool }) {
  const listUsers = async (req) =>
    (
      await pool.query(
        `SELECT ${USER_COLUMNS} FROM users ORDER BY created_at,id LIMIT $1 OFFSET $2`,
        [req.validatedQuery.limit, req.validatedQuery.offset],
      )
    ).rows;

  const createUser = async (req, res) => {
    const user = await createAccount(pool, req.body, req.user.id);
    return res.status(201).send(user);
  };

  const setUserActive = async (req) => {
    if (req.params.id.toLowerCase() === req.user.id && !req.body.active) {
      fail(400, 'Cannot deactivate yourself');
    }
    return transaction(pool, async (client) => {
      const {
        rows: [user],
      } = await client.query(`UPDATE users SET active=$1 WHERE id=$2 RETURNING ${USER_COLUMNS}`, [
        req.body.active,
        req.params.id,
      ]);
      if (!user) fail(404, 'User not found');
      await audit(client, req.user.id, 'USER_ACTIVE_CHANGED', 'user', user.id, {
        active: user.active,
      });
      return user;
    });
  };

  return { listUsers, createUser, setUserActive };
}
