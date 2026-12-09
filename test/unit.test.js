import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import YAML from 'yaml';
import { buildApp } from '../src/app.js';
import { hashPassword, verifyPassword } from '../src/domain.js';
import { loginKey, normalizePhoneNumber } from '../src/identity.js';

test('passwords are salted and verified securely', async () => {
  const password = 'Demo-test-password!';
  const hash = await hashPassword(password);
  assert.notEqual(hash, await hashPassword(password));
  assert.equal(await verifyPassword(password, hash), true);
  assert.equal(await verifyPassword('wrong-password', hash), false);
});

test('rejects a missing or weak JWT secret', async () => {
  await assert.rejects(buildApp({ jwtSecret: 'short' }), /JWT_SECRET/);
});

test('Swagger documents authentication, user management and organization lookup', async () => {
  const app = await buildApp({
    jwtSecret: 'unit-test-secret-at-least-32-characters',
    pool: {},
    logger: false,
  });
  const json = (await request(app).get('/docs/json')).body;
  assert.deepEqual(Object.keys(json.paths).sort(), [
    '/auth/login',
    '/auth/me',
    '/auth/register',
    '/health',
    '/organizations',
    '/users',
    '/users/{id}/active',
  ]);
  assert.deepEqual(
    json.tags.map((tag) => tag.name),
    ['Health', 'Auth', 'Users', 'Organizations'],
  );
  assert.equal(json.paths['/auth/me'].get.security[0].bearerAuth.length, 0);
  assert.ok(json.paths['/users'].get.security);
  assert.ok(json.paths['/users'].post.responses['201']);
  assert.ok(json.paths['/auth/register'].post.responses['201']);
  assert.equal(json.paths['/auth/register'].post.security, undefined);
  assert.ok(json.paths['/users/{id}/active'].patch.security);
  assert.equal((await request(app).get('/docs/')).status, 200);
  const yaml = YAML.parse((await request(app).get('/docs/yaml')).text);
  assert.deepEqual(yaml, json);
  for (const path of ['/rooms', '/bookings']) {
    assert.equal((await request(app).get(path)).status, 404);
  }
});

test('phone and Biduk login identities normalize consistently', () => {
  assert.equal(normalizePhoneNumber('0812-3456-7890'), '+6281234567890');
  assert.equal(normalizePhoneNumber('+62 812 3456 7890'), '+6281234567890');
  assert.equal(normalizePhoneNumber('0062 812 3456 7890'), '+6281234567890');
  assert.equal(normalizePhoneNumber('+1 202 555 0123'), '+12025550123');
  assert.equal(normalizePhoneNumber('invalid'), null);
  assert.equal(loginKey(' USER@EXAMPLE.COM '), 'email:user@example.com');
  assert.equal(loginKey(' bd-0001 '), 'biduk:BD-0001');
  assert.equal(loginKey('0001'), 'biduk:0001');
  assert.equal(loginKey('081234567890'), loginKey('+6281234567890'));
});

test('validation and token failures return JSON errors', async () => {
  const app = await buildApp({
    jwtSecret: 'unit-test-secret-at-least-32-characters',
    pool: {
      query: () => {
        throw new Error('Invalid requests must not query the database');
      },
    },
    logger: false,
  });
  assert.equal(
    (await request(app).post('/auth/login').send({ email: 'invalid', password: 'a' })).status,
    400,
  );
  assert.equal(
    (await request(app).post('/auth/login').send({ email: 'admin@example.com' })).status,
    400,
  );
  assert.equal(
    (await request(app).post('/auth/login').set('Content-Type', 'application/json').send('{bad'))
      .status,
    400,
  );
  assert.equal((await request(app).get('/auth/me')).status, 401);
  assert.equal((await request(app).get('/users')).status, 401);
  assert.equal((await request(app).post('/users').send({})).status, 400);
  assert.equal(
    (await request(app).get('/auth/me').set('Authorization', 'Bearer invalid-token')).status,
    401,
  );
});
