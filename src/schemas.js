// Input validation and Swagger response models for authentication and user management.
export const uuid = { type: 'string', format: 'uuid' };
export const text = (maxLength = 500) => ({
  type: 'string',
  minLength: 1,
  maxLength,
  pattern: '\\S',
});
export const object = (properties, required = Object.keys(properties)) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required,
});

export const idParams = object({ id: uuid });
export const pagination = {
  limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
  offset: { type: 'integer', minimum: 0, default: 0 },
};

const user = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    name: { type: 'string' },
    email: { type: 'string', format: 'email' },
    phone_number: { type: 'string', nullable: true },
    biduk_number: { type: 'string', nullable: true },
    role: { type: 'string', enum: ['ADMIN', 'SECRETARIAT', 'MEMBER'] },
    organization_id: { type: 'string', format: 'uuid', nullable: true },
    active: { type: 'boolean' },
    created_at: { type: 'string', format: 'date-time' },
  },
};

export function responseSchema(method, path) {
  if (path === '/health') return { type: 'object', properties: { status: { type: 'string' } } };
  if (path === '/auth/login')
    return {
      type: 'object',
      properties: {
        accessToken: { type: 'string' },
        tokenType: { type: 'string', example: 'Bearer' },
        expiresIn: { type: 'integer', example: 3600 },
      },
    };
  if (path === '/auth/me') return user;
  if (path === '/auth/register') return user;
  if (path === '/users') return method === 'GET' ? { type: 'array', items: user } : user;
  if (path === '/users/:id/active') return user;
  if (path === '/organizations')
    return {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: uuid, name: { type: 'string' }, active: { type: 'boolean' } },
      },
    };
  throw new Error(`Missing response schema: ${method} ${path}`);
}
