import { createUserController } from '../controllers/users.js';
import { uuid, text, object, idParams, pagination } from '../schemas.js';

export function registerUserRoutes({ route, pool, guards }) {
  const controller = createUserController({ pool });
  const { requireAdmin } = guards;

  route({
    method: 'GET',
    path: '/users',
    tag: 'Users',
    summary: 'List users (ADMIN)',
    guard: requireAdmin,
    schema: { querystring: object(pagination, []) },
    handler: controller.listUsers,
  });

  route({
    method: 'POST',
    path: '/users',
    tag: 'Users',
    summary: 'Provision a user with a chosen role (ADMIN)',
    guard: requireAdmin,
    schema: {
      body: object(
        {
          name: text(120),
          email: { type: 'string', format: 'email', maxLength: 254 },
          password: { type: 'string', minLength: 12, maxLength: 128 },
          role: { type: 'string', enum: ['ADMIN', 'SECRETARIAT', 'MEMBER'] },
          organizationId: uuid,
          phoneNumber: text(40),
          bidukNumber: text(64),
        },
        ['name', 'email', 'password', 'role'],
      ),
    },
    handler: controller.createUser,
  });

  route({
    method: 'PATCH',
    path: '/users/:id/active',
    tag: 'Users',
    summary: 'Activate/deactivate a user (ADMIN; cannot deactivate yourself)',
    guard: requireAdmin,
    schema: { params: idParams, body: object({ active: { type: 'boolean' } }) },
    handler: controller.setUserActive,
  });
}
