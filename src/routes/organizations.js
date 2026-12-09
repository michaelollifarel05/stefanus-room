import { createOrganizationController } from '../controllers/organizations.js';
import { object, pagination } from '../schemas.js';

export function registerOrganizationRoutes({ route, pool, guards }) {
  const controller = createOrganizationController({ pool });

  route({
    method: 'GET',
    path: '/organizations',
    tag: 'Organizations',
    summary: 'List organizations for assigning users',
    guard: guards.requireAuth,
    schema: { querystring: object(pagination, []) },
    handler: controller.listOrganizations,
  });
}
