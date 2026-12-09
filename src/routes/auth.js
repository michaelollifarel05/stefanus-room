import { createAuthController } from '../controllers/auth.js';
import { object, text } from '../schemas.js';

export function registerAuthRoutes({ route, pool, guards, signToken }) {
  const controller = createAuthController({ pool, signToken });
  const { requireAuth } = guards;

  route({
    method: 'POST',
    path: '/auth/login',
    tag: 'Auth',
    summary: 'Login with email, phone number or Biduk number (token expires in one hour)',
    guard: null,
    schema: {
      body: {
        ...object(
          {
            identifier: text(254),
            email: { type: 'string', format: 'email', maxLength: 254 },
            password: { type: 'string', minLength: 1, maxLength: 128 },
          },
          ['password'],
        ),
        oneOf: [{ required: ['identifier'] }, { required: ['email'] }],
      },
    },
    requestExample: {
      identifier: 'admin@ststefanus.test',
      password: 'DemoOnly!Stefanus2026',
    },
    handler: controller.login,
  });

  route({
    method: 'POST',
    path: '/auth/register',
    tag: 'Auth',
    summary: 'Register a MEMBER account, then login using one of the registered identifiers',
    guard: null,
    schema: {
      body: object({
        name: text(120),
        email: { type: 'string', format: 'email', maxLength: 254 },
        phoneNumber: text(40),
        bidukNumber: text(64),
        password: { type: 'string', minLength: 12, maxLength: 128 },
      }),
    },
    handler: controller.register,
  });

  route({
    method: 'GET',
    path: '/auth/me',
    tag: 'Auth',
    summary: 'Get current user',
    guard: requireAuth,
    schema: {},
    handler: controller.getCurrentUser,
  });
}
