import { uuid } from 'expo';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Text } from 'react-native';
import { MobileApiError } from '../../lib/api/errors';
import { Block, Button, Read, Retry, get, type Host } from './ui';
import {
  check,
  page,
  receipt,
  states,
  version,
  type Command,
  type Detail,
  type Receipt,
  type Summary,
  type Page,
} from './model';

export type Send = (cmd: Command) => void;
export function operation(h: Host, id: string) {
  return (
    'support.' + uuid.v5(JSON.stringify([h.api.supportEnvironment, h.root, id]), uuid.namespace.url)
  );
}
export async function dispatch(h: Host, id: string, signal: AbortSignal, cmd?: Command) {
  const { owner, intents, api } = h;
  const op = operation(h, id);
  const existing = intents.get<Command>(op, owner);
  if (cmd && existing)
    throw new MobileApiError(
      'INTENT_RECOVERY_REQUIRED',
      409,
      undefined,
      undefined,
      'not-dispatched',
    );
  if (cmd && id)
    check(typeof cmd.body.expected_version === 'number' && version(cmd.body.expected_version));
  const original = cmd ? await intents.prepare(op, owner, uuid.v4(), cmd) : existing;
  check(original?.payload && !signal.aborted);
  const { key, payload } = original;
  if (original.phase === 'unknown') check(intents.authorizeRetry(op, owner, key));
  check(intents.markDispatched(op, owner, key));
  try {
    const path = id ? h.root + '/' + id + '/' + payload.action : h.root;
    const result = receipt(
      await api.supportRequest(owner, path, signal, { key, body: payload.body }),
      id,
      payload,
    );
    check(!signal.aborted);
    await intents.resolve(op, owner, key);
    return result;
  } catch (e) {
    if (
      e instanceof MobileApiError &&
      e.outcome === 'rejected' &&
      e.status !== 401 &&
      e.status !== 403 &&
      e.code !== 'ACCOUNT_CHANGED' &&
      e.code !== 'COMMIT_UNKNOWN' &&
      (!original.postDispatched ||
        ([409, 422].includes(e.status ?? 0) && e.code !== 'IDEMPOTENCY_CONFLICT'))
    ) {
      try {
        await intents.resolve(op, owner, key);
      } catch (storage) {
        intents.markUnknown(op, owner, key);
        throw storage;
      }
    } else intents.markUnknown(op, owner, key);
    throw e;
  }
}
async function reconcile(h: Host, id: string, signal: AbortSignal) {
  if (id) {
    const row = (await get(h, h.root + '/' + id, signal)) as Detail;
    check(row.id === id && version(row.version) && Object.hasOwn(states, row.state));
    return [row];
  }
  const rows: Summary[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const result: Page<Summary> = page<Summary>(
      await get(
        h,
        h.root + '?limit=50' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
        signal,
      ),
    );
    rows.push(...result.items);
    cursor = result.next_cursor;
    if (cursor) {
      check(!seen.has(cursor));
      seen.add(cursor);
    }
  } while (cursor);
  return rows;
}
type Props = {
  h: Host;
  id: string;
  done: (r: Receipt) => void;
  review: (e?: unknown) => void;
  children: (send: Send) => ReactNode;
};
export function Mutation({ h, id, done, review, children }: Props) {
  const op = operation(h, id);
  const { intents, owner } = h;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const [verify, setVerify] = useState(false);
  const flight = useRef(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function run(cmd?: Command, release = false) {
    if (flight.current) return;
    flight.current = true;
    const c = new AbortController();
    controller.current = c;
    setBusy(true);
    setFailure(undefined);
    try {
      if (release) {
        const current = intents.get(op, owner);
        check(current && current.phase !== 'submitting');
        await intents.resolve(op, owner, current.key);
        if (!c.signal.aborted) review();
      } else {
        const result = await dispatch(h, id, c.signal, cmd);
        if (!c.signal.aborted) done(result);
      }
    } catch (e) {
      if (c.signal.aborted) return;
      if (!intents.get(op, owner) && e instanceof MobileApiError && e.status !== 429) review(e);
      else setFailure(e);
    } finally {
      flight.current = false;
      setBusy(false);
      setVerify(false);
    }
  }
  if (busy) return <Text>Đang xác minh thao tác…</Text>;
  if (failure)
    return (
      <Retry
        error={failure}
        retry={() => {
          setFailure(undefined);
          if (!intents.get(op, owner)) review(failure);
        }}
        label="Kiểm tra trạng thái"
      />
    );
  return (
    <Read load={() => intents.restore(op, owner)}>
      {(intent) => {
        if (!intent) return children((cmd) => void run(cmd));
        return (
          <Block title="Chưa xác định kết quả">
            <Text>Không tự gửi lại. Kiểm tra dữ liệu máy chủ trước khi tiếp tục.</Text>
            {!verify ? (
              <Button label="Đối soát với máy chủ" onPress={() => setVerify(true)} />
            ) : (
              <Read load={(signal) => reconcile(h, id, signal)}>
                {(rows) => (
                  <>
                    {!rows.length && (
                      <Text>
                        Chưa thấy đề nghị. Chưa thể xác nhận kết quả. Liên hệ quản trị viên để đối
                        soát trước khi gửi mới.
                      </Text>
                    )}
                    {rows.map((r) => (
                      <Text key={r.id}>
                        {r.id} · {r.title} · {states[r.state]} · v{r.version}
                      </Text>
                    ))}
                    {intent.payload && !intent.suspended && intent.phase !== 'submitting' && (
                      <Button label="Thử lại đúng thao tác cũ" onPress={() => void run()} />
                    )}
                    {rows.length > 0 && intent.phase !== 'submitting' && (
                      <Button
                        label="Đã đối soát, tôi muốn thực hiện thao tác khác"
                        onPress={() => void run(undefined, true)}
                      />
                    )}
                  </>
                )}
              </Read>
            )}
          </Block>
        );
      }}
    </Read>
  );
}
