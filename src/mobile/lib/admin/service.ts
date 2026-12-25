import type { MobileApiClient } from '../api/client';
import type { SessionIdentity } from '../api/contracts';
import {
  account,
  catalog,
  page,
  policy,
  purpose,
  receipt,
  requireData,
  staff,
  student,
  type Decode,
} from './contracts';

export type Kind = 'faculties' | 'majors';
export function adminService(client: MobileApiClient, owner: SessionIdentity) {
  function read<T>(path: string, parse: Decode<T>, signal?: AbortSignal) {
    return client.adminRequest(owner, path, parse, undefined, { signal });
  }
  function save<T>(
    path: string,
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    body: object,
    parse: Decode<T>,
    created = false,
  ) {
    return client.adminRequest(owner, path, parse, { method, body, created });
  }
  function rows<T>(
    resource: string,
    query: Record<string, string>,
    number: number,
    size: number,
    parse: Decode<T>,
    signal?: AbortSignal,
  ) {
    const params = new URLSearchParams({ ...query, page: String(number), page_size: String(size) });
    return read('/' + resource + '?' + params.toString(), page(parse, number, size), signal);
  }
  async function all<T>(load: (n: number) => Promise<{ items: T[]; total: number }>) {
    const first = await load(1);
    const items = [...first.items];
    for (let n = 2; items.length < first.total; n++) {
      const next = await load(n);
      requireData(next.total === first.total && next.items.length);
      items.push(...next.items);
    }
    return items;
  }
  async function directory(kind: Kind, signal?: AbortSignal) {
    let revision: number | undefined;
    const items = await all((n) =>
      read(
        '/routing?kind=' + kind + '&page_size=100&page=' + n,
        (raw) => {
          const current = receipt(raw).revision;
          requireData(revision === undefined || revision === current);
          revision = current;
          return page(catalog, n, 100)(raw);
        },
        signal,
      ),
    );
    requireData(revision !== undefined);
    return { items, revision };
  }
  function profile<T extends { user_id: string }>(
    kind: string,
    id: string,
    parse: Decode<T>,
    signal?: AbortSignal,
  ) {
    return read(
      '/routing/' + kind + '/' + encodeURIComponent(id),
      (raw) => {
        const data = parse(raw);
        requireData(data.user_id === id);
        return data;
      },
      signal,
    );
  }
  return {
    owner,
    accounts: (query: Record<string, string>, n: number, signal?: AbortSignal) =>
      rows('accounts', query, n, 15, account, signal),
    async findAccount(id: string | undefined, email: string) {
      const items = await all((n) =>
        rows(
          'accounts',
          {
            include_deleted: 'true',
            ...(!id && Array.from(email).length <= 100 ? { search: email } : {}),
          },
          n,
          100,
          account,
        ),
      );
      return items.find((a) => (id ? a.id === id : a.email.toLowerCase() === email.toLowerCase()));
    },
    saveAccount: (
      id: string | undefined,
      action: 'edit' | 'password' | 'delete' | 'restore',
      body: object,
    ) => {
      const suffix = action === 'restore' || action === 'password' ? '/' + action : '';
      return save(
        '/accounts' + (id ? '/' + encodeURIComponent(id) + suffix : ''),
        !id ? 'POST' : action === 'delete' ? 'DELETE' : action === 'edit' ? 'PATCH' : 'POST',
        body,
        (raw) => {
          const result = account(raw);
          requireData(
            (id ? result.id === id : 'email' in body && result.email === body.email) &&
              Boolean(result.deleted_at) === (action === 'delete'),
          );
          return result;
        },
        !id,
      );
    },
    purposes: (query: Record<string, string>, n: number, signal?: AbortSignal) =>
      rows('purposes', query, n, 15, purpose, signal),
    allPurposes: (signal?: AbortSignal) =>
      all((n) => rows('purposes', {}, n, 100, purpose, signal)),
    savePurpose: (id: string | undefined, body: object) =>
      save(
        '/purposes' + (id ? '/' + encodeURIComponent(id) : ''),
        id ? 'PUT' : 'POST',
        body,
        (raw) => {
          const data = purpose(raw);
          requireData(id ? id === data.id : 'code' in body && body.code === data.code);
          return data;
        },
        !id,
      ),
    policy: (signal?: AbortSignal) => read('/booking-configuration', policy, signal),
    savePolicy: (body: object) => save('/booking-configuration', 'PUT', body, policy),
    directory,
    staff: (id: string, signal?: AbortSignal) => profile('staff', id, staff, signal),
    student: (id: string, signal?: AbortSignal) => profile('students', id, student, signal),
    route: (kind: Kind | 'students' | 'staff', id: string, body: { expected_revision: number }) =>
      save('/routing/' + kind + '/' + encodeURIComponent(id), 'PUT', body, (raw) => {
        const result = receipt(raw);
        requireData(result.revision >= body.expected_revision);
        return result;
      }),
  };
}
export type AdminService = ReturnType<typeof adminService>;
