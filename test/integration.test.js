import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { buildApp } from '../src/app.js';
import { createPool } from '../src/db.js';
import { migrate } from '../scripts/migrate.js';
import { seed } from '../scripts/seed.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) {
  throw new Error(
    'Set TEST_DATABASE_URL to a dedicated database ending in _test. Tests erase its application data.',
  );
}

test('authentication and user management against real PostgreSQL', async (t) => {
  const pool = createPool(url);
  const secret = 'integration-secret-at-least-32-characters';
  const password = 'Login-integration-password!';
  try {
    await migrate(pool);
    await migrate(pool);
    await pool.query(
      'TRUNCATE audit_logs,bookings,users,rooms,organizations RESTART IDENTITY CASCADE',
    );
    await seed(pool, password);
    await seed(pool, 'Another-password-not-used-to-reset-existing-users');
    const app = await buildApp({ pool, jwtSecret: secret, logger: false });
    let adminToken;
    const tokens = {};

    await t.test('full schema and seed data are preserved', async () => {
      const { rows } = await pool.query(
        "SELECT tablename FROM pg_tables WHERE schemaname='public'",
      );
      for (const table of [
        'users',
        'organizations',
        'rooms',
        'bookings',
        'audit_logs',
        'schema_migrations',
      ]) {
        assert.ok(
          rows.some((row) => row.tablename === table),
          table,
        );
      }
      assert.equal((await pool.query('SELECT * FROM users')).rowCount, 3);
      assert.equal((await pool.query('SELECT * FROM rooms')).rowCount, 2);
      assert.equal((await request(app).get('/health')).status, 200);
    });

    await t.test('all three demo roles can login and get their profile', async () => {
      for (const [email, role] of [
        ['admin@ststefanus.test', 'ADMIN'],
        ['secretariat@ststefanus.test', 'SECRETARIAT'],
        ['member@ststefanus.test', 'MEMBER'],
      ]) {
        const login = await request(app).post('/auth/login').send({ email, password });
        assert.equal(login.status, 200, login.text);
        assert.equal(login.body.expiresIn, 3600);
        const me = await request(app)
          .get('/auth/me')
          .set('Authorization', `Bearer ${login.body.accessToken}`);
        assert.equal(me.status, 200, me.text);
        assert.equal(me.body.email, email);
        assert.equal(me.body.role, role);
        assert.equal(me.text.includes('password_hash'), false);
        tokens[role] = login.body.accessToken;
        if (role === 'ADMIN') adminToken = login.body.accessToken;
      }
    });

    await t.test('wrong password, unknown email and expired token fail', async () => {
      for (const [email, invalidPassword] of [
        ['admin@ststefanus.test', 'wrong-password'],
        ['missing@ststefanus.test', password],
      ]) {
        const login = await request(app)
          .post('/auth/login')
          .send({ email, password: invalidPassword });
        assert.equal(login.status, 401);
        assert.equal(login.body.error, 'Invalid identifier or password');
      }
      const { sub } = jwt.verify(adminToken, secret);
      const expired = jwt.sign({ sub }, secret, {
        expiresIn: -1,
        issuer: 'st-stefanus-api',
        audience: 'st-stefanus',
      });
      assert.equal(
        (await request(app).get('/auth/me').set('Authorization', `Bearer ${expired}`)).status,
        401,
      );
    });

    await t.test('only ADMIN can list, create and change account status', async () => {
      const profile = (
        await request(app).get('/auth/me').set('Authorization', `Bearer ${adminToken}`)
      ).body;
      const input = {
        name: 'New Member',
        email: 'new@ststefanus.test',
        password: 'New-member-password!',
        role: 'MEMBER',
      };
      assert.equal((await request(app).get('/users')).status, 401);
      assert.equal((await request(app).post('/users').send(input)).status, 401);
      for (const token of [tokens.MEMBER, tokens.SECRETARIAT]) {
        assert.equal(
          (await request(app).get('/users').set('Authorization', `Bearer ${token}`)).status,
          403,
        );
        assert.equal(
          (await request(app).post('/users').set('Authorization', `Bearer ${token}`).send(input))
            .status,
          403,
        );
        assert.equal(
          (
            await request(app)
              .patch(`/users/${profile.id}/active`)
              .set('Authorization', `Bearer ${token}`)
              .send({ active: false })
          ).status,
          403,
        );
      }
      const firstPage = await request(app)
        .get('/users?limit=2&offset=0')
        .set('Authorization', `Bearer ${adminToken}`);
      const nextPage = await request(app)
        .get('/users?limit=2&offset=2')
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(firstPage.status, 200, firstPage.text);
      assert.equal(firstPage.body.length, 2);
      assert.equal(nextPage.body.length, 1);
      assert.equal(firstPage.text.includes('password_hash'), false);
      assert.ok(!firstPage.body.some((user) => user.id === nextPage.body[0].id));
      assert.equal(
        (await request(app).get('/users?limit=101').set('Authorization', `Bearer ${adminToken}`))
          .status,
        400,
      );
      const organizations = await request(app)
        .get('/organizations')
        .set('Authorization', `Bearer ${tokens.MEMBER}`);
      assert.equal(organizations.status, 200);
      assert.ok(organizations.body.some((org) => org.id === profile.organization_id));
      assert.equal(
        (
          await request(app)
            .post('/organizations')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ name: 'Unsupported' })
        ).status,
        404,
      );
    });

    await t.test(
      'ADMIN creates a working account with validation and atomic audit records',
      async () => {
        const admin = (
          await request(app).get('/auth/me').set('Authorization', `Bearer ${adminToken}`)
        ).body;
        const input = {
          name: 'Managed Member',
          email: 'MANAGED@STSTEFANUS.TEST',
          password: 'Managed-member-password!',
          role: 'MEMBER',
          organizationId: admin.organization_id,
        };
        for (const invalid of [
          { ...input, password: 'short' },
          { ...input, role: 'UNKNOWN' },
          { ...input, email: 'invalid' },
          { ...input, active: false },
          { ...input, organizationId: 'not-a-uuid' },
        ]) {
          assert.equal(
            (
              await request(app)
                .post('/users')
                .set('Authorization', `Bearer ${adminToken}`)
                .send(invalid)
            ).status,
            400,
          );
        }
        const missingOrg = await request(app)
          .post('/users')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ ...input, organizationId: 'ffffffff-ffff-ffff-ffff-ffffffffffff' });
        assert.equal(missingOrg.status, 400);
        assert.equal((await pool.query('SELECT * FROM audit_logs')).rowCount, 0);

        const created = await request(app)
          .post('/users')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(input);
        assert.equal(created.status, 201, created.text);
        assert.equal(created.body.email, input.email.toLowerCase());
        assert.equal(created.body.role, 'MEMBER');
        assert.equal(created.body.active, true);
        assert.equal(created.body.organization_id, admin.organization_id);
        assert.equal(created.text.includes('password'), false);
        const login = await request(app)
          .post('/auth/login')
          .send({ email: created.body.email, password: input.password });
        assert.equal(login.status, 200, login.text);
        assert.equal(
          (
            await request(app)
              .get('/auth/me')
              .set('Authorization', `Bearer ${login.body.accessToken}`)
          ).status,
          200,
        );

        const duplicate = await request(app)
          .post('/users')
          .set('Authorization', `Bearer ${adminToken}`)
          .send(input);
        assert.equal(duplicate.status, 409);
        const { rows: creationLogs } = await pool.query(
          'SELECT * FROM audit_logs WHERE entity_id=$1',
          [created.body.id],
        );
        assert.equal(creationLogs.length, 1);
        assert.equal(creationLogs[0].action, 'USER_CREATED');
        assert.equal(creationLogs[0].actor_id, admin.id);
        assert.equal(JSON.stringify(creationLogs).includes(input.password), false);

        const path = `/users/${created.body.id}/active`;
        assert.equal(
          (
            await request(app)
              .patch(path)
              .set('Authorization', `Bearer ${adminToken}`)
              .send({ active: false })
          ).status,
          200,
        );
        assert.equal(
          (
            await request(app)
              .get('/auth/me')
              .set('Authorization', `Bearer ${login.body.accessToken}`)
          ).status,
          401,
        );
        assert.equal(
          (
            await request(app)
              .post('/auth/login')
              .send({ email: created.body.email, password: input.password })
          ).status,
          401,
        );
        assert.equal(
          (
            await request(app)
              .patch(path)
              .set('Authorization', `Bearer ${adminToken}`)
              .send({ active: true })
          ).status,
          200,
        );
        const newLogin = await request(app)
          .post('/auth/login')
          .send({ email: created.body.email, password: input.password });
        assert.equal(newLogin.status, 200);
        const { rows: logs } = await pool.query(
          'SELECT * FROM audit_logs WHERE entity_id=$1 ORDER BY id',
          [created.body.id],
        );
        assert.deepEqual(
          logs.map((log) => log.action),
          ['USER_CREATED', 'USER_ACTIVE_CHANGED', 'USER_ACTIVE_CHANGED'],
        );
        assert.deepEqual(
          logs.slice(1).map((log) => log.details.active),
          [false, true],
        );

        const withoutOrganization = await request(app)
          .post('/users')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            name: 'Unassigned User',
            email: 'unassigned@ststefanus.test',
            password: 'Unassigned-password!',
            role: 'SECRETARIAT',
          });
        assert.equal(withoutOrganization.status, 201);
        assert.equal(withoutOrganization.body.organization_id, null);
        assert.equal(
          (
            await request(app)
              .patch(`/users/${admin.id}/active`)
              .set('Authorization', `Bearer ${adminToken}`)
              .send({ active: false })
          ).status,
          400,
        );
        assert.equal(
          (
            await request(app)
              .patch(`/users/${admin.id.toUpperCase()}/active`)
              .set('Authorization', `Bearer ${adminToken}`)
              .send({ active: false })
          ).status,
          400,
        );
        assert.equal(
          (
            await request(app)
              .patch('/users/not-a-uuid/active')
              .set('Authorization', `Bearer ${adminToken}`)
              .send({ active: false })
          ).status,
          400,
        );
        assert.equal(
          (
            await request(app)
              .patch('/users/ffffffff-ffff-ffff-ffff-ffffffffffff/active')
              .set('Authorization', `Bearer ${adminToken}`)
              .send({ active: false })
          ).status,
          404,
        );
        assert.equal(
          (await request(app).patch(path).set('Authorization', `Bearer ${adminToken}`).send({}))
            .status,
          400,
        );
      },
    );

    await t.test('deactivation immediately revokes access', async () => {
      await pool.query("UPDATE users SET active=false WHERE email='admin@ststefanus.test'");
      assert.equal(
        (await request(app).get('/auth/me').set('Authorization', `Bearer ${adminToken}`)).status,
        401,
      );
      assert.equal(
        (await request(app).post('/auth/login').send({ email: 'admin@ststefanus.test', password }))
          .status,
        401,
      );
    });
  } finally {
    await pool.end();
  }
});
