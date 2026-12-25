// Standalone test probe. Stdout is a private pipe to the pytest fixture, never a log.
const { StudentApi } = require('./api');
const { BookingRecovery } = require('./recovery');
const { strict: assert } = require('node:assert');
const { randomUUID } = require('node:crypto');
const lines = require('node:readline')
  .createInterface({ input: process.stdin })
  [Symbol.asyncIterator]();
async function rpc(command) {
  process.stdout.write(JSON.stringify(command) + '\n');
  const { value } = await lines.next();
  const reply = JSON.parse(value);
  if (reply.lost) throw new Error('lost');
  return reply;
}
async function test() {
  const { userId, decision } = await rpc({ op: 'login' });
  const signal = new AbortController().signal;
  const apiFor = (generation) =>
    new StudentApi({
      scope: { userId, role: 'STUDENT', generation, environment: 'test', epoch: 1 },
      current: () => true,
      read: (path) => rpc({ op: 'get', path }),
      verifiedPost: (path, body, dispatch, headers) => {
        dispatch();
        return rpc({ op: 'post', path, body, headers });
      },
    });
  const api = apiFor('first');
  assert.equal((await api.profile(signal)).id, userId);
  assert.ok((await api.routing(signal)).is_complete);
  const p = (await api.purposes(1, signal)).items.find((item) => item.code === 'SELECTED');
  const s = (await api.staff(p.id, 1, signal)).items.find((item) => item.name === 'Selected Staff');
  const c = await api.context(signal);
  const slots = await api.preview(c, p, s, c.min_booking_date, signal);
  const body = {
    purpose_id: p.id,
    staff_id: s.id,
    starts_at: slots[0].starts_at,
    description: '  A  ',
  };
  let record = null;
  const store = {
    newKey: randomUUID,
    exclusive: async (_, work) =>
      work({
        read: async () => structuredClone(record),
        replace: async (v) => {
          record = structuredClone(v);
        },
      }),
  };
  const original = new BookingRecovery(api, store);
  const first = original.run({ kind: 'submit', body });
  assert.equal(first, original.run({ kind: 'submit', body }));
  assert.equal((await first).phase, 'unknown');
  await rpc({ op: 'reauth' });
  const current = apiFor('second');
  const fresh = new BookingRecovery(current, store);
  assert.equal((await fresh.run({ kind: 'inspect' })).phase, 'unknown');
  const outcome = await fresh.run({ kind: 'recover' });
  assert.equal(outcome.phase, 'confirmed');
  assert.equal(record, null);
  const id = outcome.receipt.id;
  assert.equal((await current.list(1, 'UPCOMING', signal)).total, 1);
  assert.equal((await current.detail(id, signal)).description, body.description);
  await rpc({ op: 'proposal', id, starts_at: slots[0].ends_at });
  const history = await current.history(id, 1, signal);
  const target = history.context.pending_proposal_id;
  assert.ok(target);
  const op =
    decision === 'cancel'
      ? { action: decision, reason: null }
      : {
          action: decision,
          proposalId: target,
          page: 1,
          version: history.context.proposal_version,
        };
  const resolved = await current.resolve(id, op, signal, false, () => {});
  assert.deepEqual(await current.resolve(id, op, signal, true, () => {}), resolved);
  const latest = await current.detail(id, signal);
  assert.equal(latest.status, decision === 'accept' ? 'UPCOMING' : 'CANCELLED');
  assert.equal(latest.location, 'B204');
  assert.equal((await current.history(id, 1, signal)).context.pending_proposal_id, null);
  await rpc({ op: 'done' });
}
test().then(
  () => process.exit(0),
  () => process.exit(1),
);
