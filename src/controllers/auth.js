import { fail, verifyPassword, hashPassword } from '../domain.js';
import { loginKey } from '../identity.js';
import { createAccount } from '../services/accounts.js';

const dummyHash = await hashPassword('unusable-random-placeholder');

export function createAuthController({ pool, signToken }) {
  const login = async (req, res) => {
    const { identifier, email, password } = req.body;
    const {
      rows: [user],
    } = await pool.query(
      `SELECT u.* FROM users u
       JOIN user_login_identifiers i ON i.user_id=u.id
       WHERE i.login_key=$1 AND u.active`,
      [loginKey(identifier ?? email)],
    );
    // Run scrypt even for unknown emails to reduce account enumeration through timing.
    const valid = await verifyPassword(password, user?.password_hash ?? dummyHash);
    if (!user || !valid) fail(401, 'Invalid identifier or password');
    return { accessToken: signToken(user.id), tokenType: 'Bearer', expiresIn: 3600 };
  };

  const getCurrentUser = async (req) => req.user;

  const register = async (req, res) => {
    const user = await createAccount(pool, { ...req.body, role: 'MEMBER' });
    return res.status(201).send(user);
  };

  return { login, getCurrentUser, register };
}
