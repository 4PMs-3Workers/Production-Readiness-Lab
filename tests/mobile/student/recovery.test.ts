import { Failure } from '../../../src/mobile/features/student/errors';
import { validText } from '../../../src/mobile/features/student/recovery';
import { body, id, mockSession, ok, receipt, scope, vault } from './fixtures';
const submit = { kind: 'submit', body } as const;
const inspect = { kind: 'inspect' } as const;
const recover = { kind: 'recover' } as const;
const failure = (status: number, code: string) => ({
  status,
  data: { error: { code, message: 'private', request_id: 'abc' } },
});
describe('protected booking lifecycle', () => {
  it('persists before dispatch, coalesces taps and freezes the precise payload', async () => {
    const v = vault();
    const input = { ...body };
    const post = jest.fn(
      async (path: string, payload: object, dispatch: () => void, headers?: object) => {
        expect(v.records.size).toBe(1);
        expect(Object.isFrozen(payload)).toBe(true);
        expect([path, payload, headers]).toEqual([
          '/appointments',
          body,
          { 'Idempotency-Key': 'immutable-key' },
        ]);
        dispatch();
        return { status: 201, data: receipt };
      },
    );
    const flow = v.connect(mockSession({ verifiedPost: post }));
    const first = flow.run({ kind: 'submit', body: input });
    input.description = 'changed';
    expect(flow.run(submit)).toBe(first);
    expect(await first).toEqual({ phase: 'confirmed', receipt });
    expect(post).toHaveBeenCalledTimes(1);
    expect(await flow.run(inspect)).toEqual({ phase: 'empty' });
  });
  it.each([
    failure(503, 'SERVICE_UNAVAILABLE'),
    failure(401, 'INVALID_SESSION'),
    failure(429, 'RATE_LIMITED'),
    ok({ ...receipt, id: 'bad' }),
    ok(null),
  ])('restores after an ambiguous response %#', async (response) => {
    const v = vault();
    const original = v.connect(
      mockSession({
        verifiedPost: async (_p, _b, dispatch) => {
          dispatch();
          return response;
        },
      }),
    );
    expect((await original.run(submit)).phase).toBe('unknown');
    for (const other of [{ userId: id }, { environment: 'https://second.invalid' }]) {
      const isolated = v.connect(mockSession({ scope: { ...scope, ...other } }));
      expect((await isolated.run(inspect)).phase).toBe('empty');
    }
    const post = jest.fn(async (_path: string, _body: object, dispatch: () => void) => {
      dispatch();
      return ok(receipt);
    });
    const fresh = v.connect(
      mockSession({ scope: { ...scope, generation: 'new' }, verifiedPost: post }),
    );
    expect((await fresh.run(inspect)).phase).toBe('unknown');
    expect((await fresh.run(submit)).phase).toBe('unknown');
    expect(post).not.toHaveBeenCalled();
    expect(await fresh.run(recover)).toEqual({ phase: 'confirmed', receipt });
    expect(post).toHaveBeenCalledWith('/appointments', body, expect.any(Function), {
      'Idempotency-Key': 'immutable-key',
    });
    expect(v.newKey).toHaveBeenCalledTimes(1);
  });
  it('suspends a dispatched write across logout', async () => {
    let current = true;
    const v = vault();
    const flow = v.connect(
      mockSession({
        current: () => current,
        verifiedPost: async (_p, _b, dispatch) => {
          dispatch();
          current = false;
          return ok(receipt);
        },
      }),
    );
    await expect(flow.run(submit)).rejects.toThrow('INVALID_SESSION');
    expect((await v.connect(mockSession()).run(inspect)).phase).toBe('unknown');
  });
  it('blocks lost or unreadable material and a failed write before dispatch', async () => {
    const v = vault();
    const post = jest.fn();
    const flow = v.connect(mockSession({ verifiedPost: post }));
    v.store.exclusive = async (workOwner) => {
      throw new Error(workOwner.role);
    };
    expect((await flow.run(submit)).phase).toBe('blocked');
    v.store.exclusive = async (_, work) =>
      work({
        read: async () => null,
        replace: async () => {
          throw new Error();
        },
      });
    expect((await flow.run(submit)).phase).toBe('blocked');
    v.store.exclusive = async (_, work) =>
      work({ read: async () => ({ key: 'x' }), replace: jest.fn() });
    expect((await flow.run(inspect)).phase).toBe('blocked');
    expect(post).not.toHaveBeenCalled();
  });
  it('never retries a conflicting intent', async () => {
    const v = vault();
    const post = jest.fn(async (_p: string, _b: object, dispatch: () => void) => {
      dispatch();
      return failure(409, 'IDEMPOTENCY_CONFLICT');
    });
    const flow = v.connect(mockSession({ verifiedPost: post }));
    for (const cmd of [submit, recover, inspect])
      expect((await flow.run(cmd)).phase).toBe('conflict');
    expect(post).toHaveBeenCalledTimes(1);
  });
  it.each([
    'BOOKING_CONFLICT',
    'BOOKING_QUOTA_EXCEEDED',
    'STAFF_NOT_ELIGIBLE',
    'STUDENT_ROUTING_PROFILE_REQUIRED',
    'OTHER_INTAKE_REQUIRED',
  ])('clears definitive %s', async (code) => {
    const flow = vault().connect(
      mockSession({
        verifiedPost: async (_p, _b, dispatch) => {
          dispatch();
          return failure(409, code);
        },
      }),
    );
    expect((await flow.run(submit)).phase).toBe('rejected');
    expect((await flow.run(inspect)).phase).toBe('empty');
  });
  it('distinguishes preflight failure from ambiguous replay', async () => {
    const v = vault();
    const unsent = v.connect(
      mockSession({
        verifiedPost: async () => {
          throw new Failure('INVALID_SESSION');
        },
      }),
    );
    expect((await unsent.run(submit)).phase).toBe('unsent');
    const lost = v.connect(
      mockSession({
        verifiedPost: async (_p, _b, dispatch) => {
          dispatch();
          throw new Error();
        },
      }),
    );
    expect((await lost.run(submit)).phase).toBe('unknown');
    expect((await unsent.run(inspect)).phase).toBe('unknown');
    expect((await unsent.run(recover)).phase).toBe('unknown');
  });
  it('fails closed if a write resolves but the record cannot be read back', async () => {
    const v = vault();
    const post = jest.fn();
    v.store.exclusive = async (_, work) =>
      work({ read: async () => null, replace: async () => {} });
    expect((await v.connect(mockSession({ verifiedPost: post })).run(submit)).phase).toBe(
      'blocked',
    );
    expect(post).not.toHaveBeenCalled();
  });
  it('does not redirect recovery to another intent in the same account', async () => {
    const v = vault();
    const post = jest.fn(async (_p: string, _b: object, dispatch: () => void) => {
      dispatch();
      throw new Error();
    });
    const flow = v.connect(mockSession({ verifiedPost: post }));
    await flow.run(submit);
    await flow.run(inspect);
    for (const [owner, record] of v.records)
      v.records.set(owner, { ...Object(record), key: 'different' });
    expect((await flow.run(recover)).phase).toBe('blocked');
    expect(post).toHaveBeenCalledTimes(1);
  });
  it.each([null, '', '   ', '😀'])(
    'round trips optional description %# without normalization',
    async (description) => {
      const v = vault();
      const post = jest.fn(async (_p: string, _b: object, dispatch: () => void) => {
        dispatch();
        return ok(receipt);
      });
      const original = v.connect(
        mockSession({
          verifiedPost: async (_p, _b, dispatch) => {
            dispatch();
            throw new Error();
          },
        }),
      );
      const exact = { ...body, description };
      await original.run({ kind: 'submit', body: exact });
      const fresh = v.connect(mockSession({ verifiedPost: post }));
      await fresh.run(inspect);
      expect((await fresh.run(recover)).phase).toBe('confirmed');
      expect(post).toHaveBeenCalledWith('/appointments', exact, expect.any(Function), {
        'Idempotency-Key': 'immutable-key',
      });
    },
  );
  it('validates code points and required text', () => {
    expect(validText('  ', true)).toBe(false);
    expect(validText(null, false)).toBe(true);
    expect(validText('😀'.repeat(2000), true)).toBe(true);
    expect(validText('a'.repeat(2001), false)).toBe(false);
  });
});

it('returns the confirmed receipt even if durable cleanup fails after success', async () => {
  const v = vault();
  const exclusive = v.store.exclusive;
  v.store.exclusive = (owner, work) =>
    exclusive(owner, (slot) =>
      work({
        read: () => slot.read(),
        replace: async (value) => {
          if (value === null) throw new Error('cleanup unavailable');
          await slot.replace(value);
        },
      }),
    );
  const flow = v.connect(mockSession());
  expect(await flow.run(submit)).toEqual({ phase: 'confirmed', receipt });
  expect(flow.created(receipt.id)).toBe(true);
  expect((await v.connect(mockSession()).run(inspect)).phase).toBe('unknown');
});

it('releases an uncertain intent after the booking endpoint definitively rejects replay with 404', async () => {
  const v = vault();
  const post = jest.fn(async (_path: string, _body: object, dispatch: () => void) => {
    dispatch();
    throw new Error('lost response');
  });
  const first = v.connect(mockSession({ verifiedPost: post }));
  expect((await first.run(submit)).phase).toBe('unknown');
  const recoverPost = jest.fn(async (_path: string, _body: object, dispatch: () => void) => {
    dispatch();
    return failure(404, 'NOT_FOUND');
  });
  const fresh = v.connect(mockSession({ verifiedPost: recoverPost }));
  await fresh.run(inspect);
  expect(await fresh.run(recover)).toMatchObject({
    phase: 'rejected',
    error: { code: 'NOT_FOUND' },
  });
  expect((await v.connect(mockSession()).run(inspect)).phase).toBe('empty');
  expect((await v.connect(mockSession()).run(submit)).phase).toBe('confirmed');
});
