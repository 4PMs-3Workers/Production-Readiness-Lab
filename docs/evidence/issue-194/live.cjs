// Run only as a child of test_live.py. Private fixture traffic stays in the pipe.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const input = require('node:readline')
  .createInterface({ input: process.stdin })
  [Symbol.asyncIterator]();
const { MobileApiClient } = require('./lib/api/client.js');
const { slots, context, receipt, summary, history } = require('./features/support/model.js');
async function wire(data) {
  process.stdout.write(JSON.stringify(data) + '\n');
  return JSON.parse((await input.next()).value);
}
async function main() {
  const { origin, purpose, staff } = await wire({ setup: true });
  async function connect(index) {
    const api = new MobileApiClient(
      { apiBaseUrl: origin, applicationOrigin: origin },
      {
        async request(url, init) {
          const { status, data } = await wire({
            index,
            path: new URL(url).pathname + new URL(url).search,
            method: init.method,
            headers: Object.fromEntries(init.headers),
            body: init.body,
          });
          return Response.json(data, { status });
        },
      },
    );
    const u = await api.me();
    const owner = { userId: u.id, role: u.role, sessionGeneration: u.sessionGeneration };
    return (path, write) => api.supportRequest(owner, path, new AbortController().signal, write);
  }
  const s = await connect(0),
    a = await connect(1),
    t = await connect(4);
  const base = '/support-requests';
  assert.equal((await s('/students/me')).role, 'STUDENT');
  assert.equal((await s('/students/me/routing')).is_complete, true);
  for (const endpoint of [
    '/admin/routing?kind=faculties',
    '/admin/routing?kind=majors',
    '/admin/purposes?is_active=true',
  ]) {
    const result = await a(endpoint + '&page_size=100&page=1');
    assert.equal(result.page, 1);
    assert(result.items.length > 0);
  }
  const body = { title: 'Lab', description: 'Synthetic' };
  const create = { body, key: randomUUID() };
  const first = receipt(await s(base, create), '', { action: 'submit', body });
  const id = first.id,
    path = base + '/' + id,
    admin = '/admin' + path;
  async function step(call, url, action, expected_version, fields) {
    const body = { expected_version, ...fields },
      write = { key: randomUUID(), body };
    const result = receipt(await call(url + '/' + action, write), id, { action, body });
    assert.deepEqual(await call(url + '/' + action, write), result);
    return result;
  }
  await step(a, admin, 'request-information', 1, { question: 'Test?' });
  await step(s, path, 'resubmit', 2, { supplement: 'Test' });
  const candidates = await a(admin + '/candidates?purpose_id=' + purpose + '&limit=20');
  assert(candidates.items.some((i) => i.id === staff));
  await step(a, admin, 'classify', 3, { guidance: 'Test', purpose_id: purpose, staff_id: staff });
  const c = context(await s('/booking-context'));
  const day = c.min_booking_date;
  const available = slots(await s(path + '/slots?expected_version=4&date=' + day), day, c);
  const starts_at = available.slots[0].starts_at;
  const booked = await step(s, path, 'book', 4, {
    starts_at,
    ...(available.requires_free_text ? { description: 'Separate' } : {}),
  });
  const detail = await s(path);
  assert.equal(detail.appointment_id, booked.appointment.id);
  assert.equal(history(detail.history, 6).length, 5);
  assert.equal(
    (await s('/appointments/' + detail.appointment_id)).duration_minutes,
    available.duration_minutes,
  );
  assert.equal((await t('/staff/me/appointments/' + detail.appointment_id)).support_request_id, id);
  assert.equal(summary(await t('/staff/me' + path), id).state, 'BOOKED');
  assert.equal((await a(admin)).appointment_id, undefined);
  assert.deepEqual(await s(base, create), first);
  await wire({ done: true });
}
main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e.code || e.name, e.status || '');
    process.exit(1);
  });
