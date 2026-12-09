import { transaction, audit } from '../db.js';
import { fail, hashPassword } from '../domain.js';
import { loginKey, normalizePhoneNumber } from '../identity.js';
import { USER_COLUMNS } from '../middleware/auth.js';

export async function createAccount(pool, input, actorId = null) {
  const email = input.email.trim().toLowerCase();
  const phone = input.phoneNumber === undefined ? null : normalizePhoneNumber(input.phoneNumber);
  if (input.phoneNumber !== undefined && !phone) {
    fail(400, 'Nomor telepon tidak valid. Gunakan awalan 0, 62, atau kode negara dengan +.');
  }
  const biduk = input.bidukNumber?.trim() ?? null;
  const passwordHash = await hashPassword(input.password);

  return transaction(pool, async (client) => {
    const {
      rows: [user],
    } = await client.query(
      `INSERT INTO users(name,email,password_hash,role,organization_id,phone_number,biduk_number)
       VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING ${USER_COLUMNS}`,
      [
        input.name.trim(),
        email,
        passwordHash,
        input.role,
        input.organizationId ?? null,
        phone,
        biduk,
      ],
    );
    const identifiers = new Set(
      [email, phone, biduk].filter((value) => value !== null).map(loginKey),
    );
    for (const key of identifiers) {
      await client.query('INSERT INTO user_login_identifiers(login_key,user_id) VALUES($1,$2)', [
        key,
        user.id,
      ]);
    }
    await audit(
      client,
      actorId ?? user.id,
      actorId ? 'USER_CREATED' : 'USER_REGISTERED',
      'user',
      user.id,
      { role: user.role },
    );
    return user;
  });
}
