import { MobileApiClient, FetchCookieTransport } from '../../../src/mobile/lib/api/client';
import { adminService } from '../../../src/mobile/lib/admin/service';
import { account, policy } from '../../../src/mobile/lib/admin/contracts';
import { policyBody, hoursError } from '../../../src/mobile/lib/admin/policy';

const owner = { userId: 'admin-a', role: 'ADMIN' as const, sessionGeneration: 'first' };
const stamp = '2026-12-24T13:14:15.123456+07:00';
const windowA = { weekday: 1, opens_at: '08:00:07', closes_at: '09:30:22' };
const windowB = { weekday: 1, opens_at: '09:30:22', closes_at: '12:00:11' };
const settings = {
  updated_at: stamp,
  timezone: 'Asia/Ho_Chi_Minh',
  start_step_minutes: 15,
  booking_horizon_days: 7,
  max_active_appointments: 5,
  windows: [windowA, windowB],
};
const item = {
  id: 'target',
  name: 'Test',
  email: 'user@example.invalid',
  role: 'STAFF',
  is_active: true,
  faculty: null,
  major: null,
  student_code: null,
  gender: null,
  updated_at: stamp,
  deleted_at: null,
};
function service(result: unknown, generation = 'first', status = 200) {
  const requests = jest.fn<Promise<Response>, [string, RequestInit?]>(
    async () => new Response(JSON.stringify(result), { status }),
  );
  const transport = new FetchCookieTransport(async (input, init) => {
    const path = String(input);
    if (path.endsWith('/auth/csrf'))
      return new Response(
        JSON.stringify({
          csrf_token: 'signed',
          user_id: owner.userId,
          session_generation: generation,
        }),
      );
    if (path.endsWith('/auth/me'))
      return new Response(
        JSON.stringify({
          id: owner.userId,
          role: owner.role,
          session_generation: generation,
          name: 'Admin',
          email: 'admin@example.invalid',
        }),
      );
    return requests(path, init);
  });
  const client = new MobileApiClient(
    { apiBaseUrl: 'https://api.example.invalid', applicationOrigin: 'https://app.example.invalid' },
    transport,
  );
  return { requests, api: adminService(client, owner), client };
}
test('keeps wall seconds, adjacency, quota and the complete versioned PUT', async () => {
  const { api, requests } = service(settings);
  const { updated_at, ...values } = settings;
  const body = policyBody(policy({ ...settings, windows: [windowB, windowA] }));
  expect(hoursError(body.windows)).toBeUndefined();
  expect(hoursError([windowA, { ...windowB, opens_at: '09:30:21' }])).toBeTruthy();
  expect(hoursError([{ ...windowA, opens_at: '08:00' }])).toBeTruthy();
  expect(() => policy({ ...settings, max_active_appointments: undefined })).toThrow();
  await expect(api.savePolicy(body)).resolves.toEqual(settings);
  const [url, init] = requests.mock.calls[0]!;
  expect(url).toMatch(/admin\/booking-configuration$/);
  expect(init?.method).toBe('PUT');
  expect(new Headers(init?.headers).get('X-CSRF-Token')).toBe('signed');
  expect(JSON.parse(String(init?.body))).toEqual({ ...values, expected_updated_at: updated_at });
});
test('refuses a replaced session before dispatch', async () => {
  const { api, requests } = service(item, 'second');
  await expect(api.saveAccount(item.id, 'password', { password: 'unused' })).rejects.toMatchObject({
    code: 'ACCOUNT_CHANGED',
  });
  expect(requests).not.toHaveBeenCalled();
});
test('rejects mismatched account receipts and strips additional fields', async () => {
  expect(account({ ...item, password: 'hidden' })).toEqual(item);
  const { api, requests } = service(item);
  await expect(api.saveAccount('someone-else', 'edit', {})).rejects.toMatchObject({
    outcome: 'unknown',
  });
  expect(requests).toHaveBeenCalledTimes(1);
});
test('deletes using the original precondition and restores the previous inactive state', async () => {
  const deleted = { ...item, is_active: false, deleted_at: stamp };
  const { api, requests } = service(deleted);
  await api.saveAccount(item.id, 'delete', { expected_updated_at: stamp });
  expect(requests.mock.calls[0]?.[1]).toMatchObject({
    method: 'DELETE',
    body: JSON.stringify({ expected_updated_at: stamp }),
  });
  const restore = service({ ...item, is_active: false });
  await expect(
    restore.api.saveAccount(item.id, 'restore', { expected_updated_at: stamp }),
  ).resolves.toMatchObject({ is_active: false, deleted_at: null });
  expect(restore.requests.mock.calls[0]?.[0]).toMatch(/target\/restore$/);
});
test('rejects invalid pages and a profile for a different person', async () => {
  const { api } = service({ page: 1, page_size: 15, total: 1, items: [] });
  await expect(api.accounts({}, 1)).rejects.toThrow();
  const other = service({ revision: 0, user_id: 'other', memberships: [], scopes: [] });
  await expect(other.api.staff('staff')).rejects.toThrow();
});
test('requires every catalog page to use the same revision', async () => {
  const row = { id: 'f', code: 'C', name: 'Faculty', faculty_id: null, is_active: true };
  const { api, requests } = service({
    page: 2,
    page_size: 100,
    total: 101,
    revision: 4,
    items: [row],
  });
  requests.mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        page: 1,
        page_size: 100,
        total: 101,
        revision: 3,
        items: Array.from({ length: 100 }, (_, i) => ({ ...row, id: String(i) })),
      }),
    ),
  );
  await expect(api.directory('faculties')).rejects.toThrow();
  expect(requests).toHaveBeenCalledTimes(2);
});
test('keeps routing preconditions and surfaces stale writes without retry', async () => {
  const { api, requests } = service({ error: { code: 'ROUTING_VERSION_CONFLICT' } }, 'first', 409);
  const body = { expected_revision: 42, faculty_id: 'a', major_id: 'b' };
  await expect(api.route('students', 'student', body)).rejects.toMatchObject({
    code: 'ROUTING_VERSION_CONFLICT',
  });
  expect(requests).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(requests.mock.calls[0]?.[1]?.body))).toEqual(body);
});

test('does not accept a different purpose code after creation', async () => {
  const create = {
    name: 'Project',
    code: 'PROJECT',
    duration_minutes: 30,
    requires_free_text: false,
    is_active: true,
  };
  const { api, requests } = service(
    { ...create, code: 'OTHER', id: 'purpose', updated_at: stamp },
    'first',
    201,
  );
  await expect(api.savePurpose(undefined, create)).rejects.toMatchObject({ outcome: 'unknown' });
  expect(requests).toHaveBeenCalledTimes(1);
});
test('does not start an admin request for a different role', async () => {
  const { client, requests } = service(settings);
  await expect(adminService(client, { ...owner, role: 'STAFF' }).policy()).rejects.toMatchObject({
    code: 'FORBIDDEN_ROLE',
  });
  expect(requests).not.toHaveBeenCalled();
});
