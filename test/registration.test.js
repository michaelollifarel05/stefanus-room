import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { buildApp } from '../src/app.js';
import { createPool, transaction } from '../src/db.js';
import { hashPassword } from '../src/domain.js';
import { migrate } from '../scripts/migrate.js';
import { seed } from '../scripts/seed.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) {
  throw new Error(
    'Use a dedicated TEST_DATABASE_URL ending in _test. Tests erase its application data.',
  );
}

test('registration, multiple login identities and legacy account migration', async (t) => {
  const pool = createPool(url);
  const password = 'Registration-test-password!';
  try {
    await migrate(pool);
    await pool.query(
      'TRUNCATE audit_logs,bookings,users,rooms,organizations RESTART IDENTITY CASCADE',
    );
    // Reconstruct the pre-registration schema in the isolated test database.
    // This proves that migration 002 works with existing accounts and hashes.
    const legacyHash = await hashPassword(password);
    const legacy = await transaction(pool, async (client) => {
      await client.query('DROP TABLE user_login_identifiers');
      await client.query('ALTER TABLE users DROP COLUMN phone_number, DROP COLUMN biduk_number');
      await client.query(
        "DELETE FROM schema_migrations WHERE name='002_registration_identifiers.sql'",
      );
      const {
        rows: [user],
      } = await client.query(
        "INSERT INTO users(name,email,password_hash,role) VALUES('Legacy Admin','legacy@example.test',$1,'ADMIN') RETURNING id",
        [legacyHash],
      );
      return user;
    });
    await migrate(pool);
    await migrate(pool);
    await seed(pool, password);
    const app = await buildApp({
      pool,
      jwtSecret: 'registration-test-secret-at-least-32-characters',
      logger: false,
    });
    const register = (body) => request(app).post('/auth/register').send(body);
    const login = (identifier) => request(app).post('/auth/login').send({ identifier, password });
    const input = {
      name: 'Maria',
      email: 'maria@example.test',
      phoneNumber: '0812-3456-7890',
      bidukNumber: 'BD-0001',
      password,
    };
    let adminToken, member, memberToken;

    await t.test('legacy email login and profile survive migration', async () => {
      const result = await request(app)
        .post('/auth/login')
        .send({ email: 'legacy@example.test', password });
      assert.equal(result.status, 200, result.text);
      adminToken = result.body.accessToken;
      const profile = await request(app)
        .get('/auth/me')
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(profile.body.id, legacy.id);
      assert.equal(profile.body.phone_number, null);
      assert.equal(profile.body.biduk_number, null);
      assert.equal(
        (await pool.query('SELECT password_hash FROM users WHERE id=$1', [legacy.id])).rows[0]
          .password_hash,
        legacyHash,
      );
    });

    await t.test('registration requires the five fields and cannot choose privileges', async () => {
      for (const field of Object.keys(input)) {
        const missing = { ...input };
        delete missing[field];
        assert.equal((await register(missing)).status, 400);
      }
      for (const invalid of [
        { ...input, phoneNumber: 'not-a-phone' },
        { ...input, password: 'short' },
        { ...input, role: 'ADMIN' },
        { ...input, organizationId: legacy.id },
      ])
        assert.equal((await register(invalid)).status, 400);
      const result = await register(input);
      assert.equal(result.status, 201, result.text);
      member = result.body;
      assert.equal(member.role, 'MEMBER');
      assert.equal(member.active, true);
      assert.equal(member.organization_id, null);
      assert.equal(member.phone_number, '+6281234567890');
      assert.equal(member.biduk_number, 'BD-0001');
      assert.equal(result.text.includes('password'), false);
      const { rows: logs } = await pool.query('SELECT * FROM audit_logs WHERE entity_id=$1', [
        member.id,
      ]);
      assert.equal(logs.length, 1);
      assert.equal(logs[0].action, 'USER_REGISTERED');
      assert.equal(logs[0].actor_id, member.id);
    });

    await t.test('email, formatted phone and Biduk log into the same account', async () => {
      for (const identifier of [
        'MARIA@EXAMPLE.TEST',
        '081234567890',
        '+62 812 3456 7890',
        'bd-0001',
      ]) {
        const result = await login(identifier);
        assert.equal(result.status, 200, result.text);
        memberToken = result.body.accessToken;
        const profile = await request(app)
          .get('/auth/me')
          .set('Authorization', `Bearer ${memberToken}`);
        assert.equal(profile.body.id, member.id);
        assert.equal(profile.body.phone_number, '+6281234567890');
      }
      assert.equal(
        (await request(app).post('/auth/login').send({ identifier: 'bd-0001', password: 'wrong' }))
          .status,
        401,
      );
      assert.equal((await login('unknown@example.test')).status, 401);
      assert.equal(
        (
          await request(app)
            .post('/auth/login')
            .send({ identifier: input.email, email: input.email, password })
        ).status,
        400,
      );
    });

    await t.test('duplicate and cross-field identifiers roll back account creation', async () => {
      const beforeUsers = (await pool.query('SELECT * FROM users')).rowCount;
      const beforeLogs = (await pool.query('SELECT * FROM audit_logs')).rowCount;
      for (const duplicate of [
        {
          ...input,
          email: 'MARIA@EXAMPLE.TEST',
          phoneNumber: '081299999991',
          bidukNumber: 'BD-OTHER1',
        },
        {
          ...input,
          email: 'duplicate-phone@example.test',
          phoneNumber: '+62 812 3456 7890',
          bidukNumber: 'BD-OTHER2',
        },
        {
          ...input,
          email: 'duplicate-biduk@example.test',
          phoneNumber: '081299999992',
          bidukNumber: 'bd-0001',
        },
        {
          ...input,
          email: 'cross-field@example.test',
          phoneNumber: '081299999993',
          bidukNumber: '081234567890',
        },
      ])
        assert.equal((await register(duplicate)).status, 409);
      assert.equal((await pool.query('SELECT * FROM users')).rowCount, beforeUsers);
      assert.equal((await pool.query('SELECT * FROM audit_logs')).rowCount, beforeLogs);

      assert.equal(
        (
          await register({
            ...input,
            email: 'numeric-biduk@example.test',
            phoneNumber: '081299999994',
            bidukNumber: '081355555555',
          })
        ).status,
        201,
      );
      assert.equal(
        (
          await register({
            ...input,
            email: 'reverse-cross@example.test',
            phoneNumber: '081355555555',
            bidukNumber: 'BD-REVERSE',
          })
        ).status,
        409,
      );
      const sameAccount = await register({
        ...input,
        email: 'same-identity@example.test',
        phoneNumber: '081288888881',
        bidukNumber: '+6281288888881',
      });
      assert.equal(sameAccount.status, 201, sameAccount.text);
      assert.equal(
        (
          await pool.query('SELECT * FROM user_login_identifiers WHERE user_id=$1', [
            sameAccount.body.id,
          ])
        ).rowCount,
        2,
      );
    });

    await t.test(
      'concurrent duplicate registrations create one account and one audit event',
      async () => {
        const results = await Promise.all([
          register({
            ...input,
            email: 'race@example.test',
            phoneNumber: '081277777771',
            bidukNumber: 'BD-RACE1',
          }),
          register({
            ...input,
            email: 'race@example.test',
            phoneNumber: '081277777772',
            bidukNumber: 'BD-RACE2',
          }),
        ]);
        assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
        const winner = results.find((result) => result.status === 201).body;
        assert.equal(
          (await pool.query("SELECT * FROM users WHERE email='race@example.test'")).rowCount,
          1,
        );
        assert.equal(
          (await pool.query('SELECT * FROM user_login_identifiers WHERE user_id=$1', [winner.id]))
            .rowCount,
          3,
        );
        assert.equal(
          (await pool.query('SELECT * FROM audit_logs WHERE entity_id=$1', [winner.id])).rowCount,
          1,
        );
      },
    );

    await t.test(
      'admin provisioning uses the same identifiers and deactivation blocks all login methods',
      async () => {
        const managed = await request(app)
          .post('/users')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            name: 'Managed Staff',
            email: 'staff-new@example.test',
            password,
            role: 'SECRETARIAT',
            phoneNumber: '081266666661',
            bidukNumber: 'STAFF-0001',
          });
        assert.equal(managed.status, 201, managed.text);
        const staffLogin = await login('STAFF-0001');
        assert.equal(staffLogin.status, 200, staffLogin.text);
        assert.equal(
          (await request(app).get('/users').set('Authorization', `Bearer ${memberToken}`)).status,
          403,
        );
        assert.equal(
          (
            await request(app)
              .patch(`/users/${member.id}/active`)
              .set('Authorization', `Bearer ${adminToken}`)
              .send({ active: false })
          ).status,
          200,
        );
        assert.equal(
          (await request(app).get('/auth/me').set('Authorization', `Bearer ${memberToken}`)).status,
          401,
        );
        assert.equal((await login(input.phoneNumber)).status, 401);
      },
    );
  } finally {
    await pool.end();
  }
});
