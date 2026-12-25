import { homeForRole } from '../../../src/mobile/lib/session/routes';

describe('role workspace routes', () => {
  it.each([
    ['STUDENT', '/student'],
    ['STAFF', '/staff'],
    ['ADMIN', '/admin'],
  ] as const)('maps %s to its own workspace', (role, route) => {
    expect(homeForRole(role)).toBe(route);
  });
});
