import { MobileApiClient } from '../../../src/mobile/lib/api/client';
import { previewTransport } from './transport';
import { studentSession, protectedBookings } from '../../../src/mobile/features/student/native';
import { createStudentHost } from '../../../src/mobile/features/student/workspace';
import { body } from './fixtures';

const mockVault = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockVault.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => mockVault.set(key, value),
  deleteItemAsync: async (key: string) => mockVault.delete(key),
}));
jest.mock('expo', () => ({ uuid: { v4: () => 'dddddddd-dddd-dddd-dddd-dddddddddddd' } }));
const env = { apiBaseUrl: 'https://preview.invalid', applicationOrigin: 'https://preview.invalid' };
const links = { navigate: jest.fn(), changed: jest.fn() };
beforeEach(() => mockVault.clear());

it('loads the student workspace and persists the exact booking before authenticated dispatch', async () => {
  const transport = previewTransport();
  const send = transport.request.bind(transport);
  const posts: RequestInit[] = [];
  transport.request = async (url, init) => {
    if (String(url).endsWith('/appointments') && init.method === 'POST') {
      posts.push(init);
      expect(mockVault.size).toBe(2);
      const headers = new Headers(init.headers);
      expect(headers.get('Origin')).toBe(env.applicationOrigin);
      expect(headers.get('X-CSRF-Token')).toBe('preview');
      expect(headers.get('Idempotency-Key')).toBe(JSON.parse([...mockVault.values()][0]!).key);
    }
    return send(url, init);
  };
  const api = new MobileApiClient(env, transport);
  const user = await api.me();
  const host = createStudentHost(studentSession(api, user), protectedBookings, links);
  const signal = new AbortController().signal;
  expect((await host.api.profile(signal)).id).toBe(user.id);
  expect((await host.api.routing(signal)).is_complete).toBe(true);
  const purpose = (await host.api.purposes(1, signal)).items[0]!;
  const staff = (await host.api.staff(purpose.id, 1, signal)).items[0]!;
  const context = await host.api.context(signal);
  const slot = (
    await host.api.preview(context, purpose, staff, context.min_booking_date, signal)
  )[0]!;
  const result = await host.recovery.run({
    kind: 'submit',
    body: { ...body, starts_at: slot.starts_at },
  });
  expect(result.phase).toBe('confirmed');
  expect(posts).toHaveLength(1);
  expect(mockVault.size).toBe(0);
  const list = await host.api.list(1, null, signal);
  expect(list.total).toBe(1);
  expect((await host.api.detail(list.items[0]!.id, signal)).starts_at).toBe(slot.starts_at);
  api.clearSession();
  await expect(host.api.profile(signal)).rejects.toMatchObject({ code: 'INVALID_SESSION' });
});

it('keeps the same key after a lost response until explicit recovery on a new mount', async () => {
  const transport = previewTransport();
  const send = transport.request.bind(transport);
  const keys: string[] = [];
  transport.request = async (url, init) => {
    const reply = await send(url, init);
    if (init.method === 'POST') {
      keys.push(new Headers(init.headers).get('Idempotency-Key')!);
      if (keys.length === 1) throw new Error('lost response');
    }
    return reply;
  };
  const api = new MobileApiClient(env, transport);
  const mount = async () =>
    createStudentHost(studentSession(api, await api.me()), protectedBookings, links);
  const first = await mount();
  expect((await first.recovery.run({ kind: 'submit', body })).phase).toBe('unknown');
  api.clearSession();
  const second = await mount();
  expect((await second.recovery.run({ kind: 'inspect' })).phase).toBe('unknown');
  expect(keys).toHaveLength(1);
  expect((await second.recovery.run({ kind: 'recover' })).phase).toBe('confirmed');
  expect(keys).toEqual([expect.any(String), keys[0]]);
  expect(mockVault.size).toBe(0);
});

it('matches the API demo catalog and advisor assignments for the SCI/CS student', async () => {
  const client = new MobileApiClient(env, previewTransport(true));
  const { api } = createStudentHost(
    studentSession(client, await client.me()),
    protectedBookings,
    links,
  );
  const signal = new AbortController().signal;
  const purposes = await api.purposes(1, signal);
  const context = await api.context(signal);
  const rows = await Promise.all(
    purposes.items.map(async (purpose) => {
      const staff = await api.staff(purpose.id, 1, signal);
      for (const advisor of staff.items) {
        const [slot] = await api.preview(
          context,
          purpose,
          advisor,
          context.min_booking_date,
          signal,
        );
        expect(Date.parse(slot!.ends_at) - Date.parse(slot!.starts_at)).toBe(
          purpose.duration_minutes * 60000,
        );
      }
      return [purpose.name, purpose.duration_minutes, staff.items.map((p) => p.name)];
    }),
  );
  expect(rows).toEqual([
    ['Định hướng nghề nghiệp và thực tập', 45, ['Lê Thu Hà']],
    ['Khóa luận và phương pháp nghiên cứu', 60, ['Võ Ngọc Lan']],
    ['Kế hoạch học tập và tiến độ tốt nghiệp', 30, ['Đặng Hoàng Nam']],
    ['Hỗ trợ đời sống và kỹ năng học đại học', 30, ['Lê Thu Hà', 'Hồ Bích Ngọc']],
  ]);
});

it('blocks replacement when the pending payload is lost but its durable guard remains', async () => {
  const transport = previewTransport();
  const send = transport.request.bind(transport);
  let posts = 0;
  transport.request = async (url, init) => {
    const response = await send(url, init);
    if (init.method === 'POST') {
      posts++;
      throw new Error('lost reply');
    }
    return response;
  };
  const api = new MobileApiClient(env, transport);
  const first = createStudentHost(studentSession(api, await api.me()), protectedBookings, links);
  expect((await first.recovery.run({ kind: 'submit', body })).phase).toBe('unknown');
  for (const key of mockVault.keys()) if (!key.endsWith('.guard')) mockVault.delete(key);
  api.clearSession();
  const fresh = createStudentHost(studentSession(api, await api.me()), protectedBookings, links);
  expect((await fresh.recovery.run({ kind: 'inspect' })).phase).toBe('blocked');
  expect((await fresh.recovery.run({ kind: 'submit', body })).phase).toBe('blocked');
  expect(posts).toBe(1);
});
