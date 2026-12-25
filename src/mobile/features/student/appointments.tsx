import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Text, ScrollView, Pressable } from 'react-native';
import { pending, type Operation } from './api';
import { canCancel, format, interval, room } from './calendar';
import { Failure } from './errors';
import { validText } from './recovery';
import {
  Frame,
  Panel,
  Button,
  Loading,
  ErrorBox,
  Pager,
  Note,
  useRead,
  type Host,
  type Route,
} from './shared';
import type { Appointment, Status } from './wire';

const statuses = {
  UPCOMING: 'Sắp diễn ra',
  CHANGE_PENDING: 'Chờ phản hồi đổi lịch',
  CANCELLED: 'Đã hủy',
  COMPLETED: 'Đã hoàn thành',
  NO_SHOW: 'Vắng mặt',
};
const decisions = {
  PENDING: 'Đang chờ',
  ACCEPTED: 'Đã đồng ý',
  DECLINED: 'Đã từ chối',
  EXPIRED: 'Hết hạn',
  SUPERSEDED: 'Đã thay thế',
  CANCELLED: 'Đã hủy',
};
// Match #197 for presentation only. Never infer an outcome, cutoff or expiry.
export function AppointmentLabel({ status, endsAt }: { status: Status; endsAt: string }) {
  const end = Date.parse(endsAt);
  const eligible = status === 'UPCOMING' && Number.isFinite(end);
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!eligible) return () => {};
      let timer: ReturnType<typeof setTimeout> | undefined;
      const update = () => {
        clearTimeout(timer);
        notify();
        const remaining = end - Date.now();
        if (remaining >= 0) timer = setTimeout(update, Math.min(remaining + 1, 2147483647));
      };
      update();
      const listener = AppState.addEventListener('change', (state) => {
        if (state === 'active') update();
        else clearTimeout(timer);
      });
      return () => {
        clearTimeout(timer);
        listener.remove();
      };
    },
    [eligible, end],
  );
  const elapsed = useSyncExternalStore(
    subscribe,
    () => eligible && Date.now() > end,
    () => false,
  );
  return <>{elapsed ? 'Đã qua giờ · Chờ ghi nhận kết quả' : statuses[status]}</>;
}
function Summary({ item, zone }: { item: Appointment; zone: string }) {
  return (
    <>
      <Text style={{ fontWeight: '700', color: '#185b8c', fontSize: 17 }}>
        {item.purpose_name} • <AppointmentLabel status={item.status} endsAt={item.ends_at} />
      </Text>
      <Text>
        {item.staff_name} • {item.duration_minutes} phút
      </Text>
      <Text>{interval(item, zone)}</Text>
      <Text>{room(item.location)}</Text>
    </>
  );
}
export function Appointments({ host, epoch }: { host: Host; epoch: number }) {
  const [status, filter] = useState<Status | null>(null);
  const [page, turn] = useState(1);
  const [count, set] = useState(0);
  const refresh = () => set((n) => n + 1);
  const { api } = host;
  const key = JSON.stringify([epoch, page, status, count]);
  const state = useRead(
    key,
    useCallback(
      (signal) => Promise.all([api.list(page, status, signal), api.context(signal)]),
      [api, page, status],
    ),
  );
  const [rows, c] = state?.data ?? [];
  return (
    <Frame title="Lịch đã đặt" refresh={refresh} busy={!state}>
      <Text style={{ fontSize: 14, fontWeight: '600', color: '#526578' }}>Trạng thái lịch hẹn</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8 }}
      >
        {([null, ...Object.keys(statuses)] as (Status | null)[]).map((value) => (
          <Pressable
            accessibilityRole="button"
            key={value ?? 'all'}
            accessibilityState={{ selected: status === value }}
            style={{
              borderRadius: 22,
              paddingHorizontal: 16,
              justifyContent: 'center',
              minHeight: 44,
              backgroundColor: status === value ? '#185b8c' : 'white',
              borderColor: '#dbe4ec',
              borderWidth: 1,
            }}
            onPress={() => {
              filter(value);
              turn(1);
            }}
          >
            <Text style={{ color: status === value ? 'white' : '#185b8c', fontWeight: '600' }}>
              {value ? statuses[value] : 'Tất cả'}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
      {!state ? (
        <Loading />
      ) : !rows || !c ? (
        <ErrorBox error={state.error} retry={refresh} />
      ) : (
        <>
          <Text style={{ color: '#526578' }}>
            {rows.total} lịch hẹn · {c.timezone}
          </Text>
          {!rows.total && <Text>Chưa có lịch hẹn phù hợp.</Text>}
          {rows.items.map((item) => (
            <Panel key={item.id}>
              <Summary item={item} zone={c.timezone} />
              <Button
                variant="outline"
                label="Xem chi tiết"
                onPress={() => host.navigate({ name: 'detail', id: item.id })}
              />
            </Panel>
          ))}
          <Pager data={rows} change={turn} />
        </>
      )}
    </Frame>
  );
}
type Target = Extract<Route, { name: 'detail' }>;
const labels = { accept: 'Đồng ý đổi lịch', decline: 'Từ chối và hủy lịch', cancel: 'Hủy lịch' };
export function Detail({ host, route, epoch }: { host: Host; route: Target; epoch: number }) {
  const { api } = host;
  const { id, proposalId } = route;
  const [page, turn] = useState(1);
  const [count, bump] = useState(0);
  const [reason, edit] = useState<string | null>(null);
  const [selected, choose] = useState<{ key: string; op: Operation }>();
  const [uncertain, hold] = useState<Operation>();
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState<unknown>();
  const [success, done] = useState(false);
  const lock = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const key = JSON.stringify([epoch, page, count]);
  useEffect(() => () => controller.current?.abort(), [epoch]);
  function refresh() {
    choose(undefined);
    bump((n) => n + 1);
  }
  const state = useRead(
    key,
    useCallback(
      async (signal) => {
        const [item, history, c] = await Promise.all([
          api.detail(id, signal),
          api.history(id, page, signal),
          api.context(signal),
        ]);
        if (history.context.appointment_status !== item.status) throw new Failure('STALE');
        return { item, history, c };
      },
      [api, id, page],
    ),
  );
  async function send(op: Operation, retry = false) {
    if (lock.current || !api.session.current()) return;
    lock.current = true;
    setBusy(true);
    warn(undefined);
    done(false);
    const request = new AbortController();
    controller.current = request;
    let sent = false;
    try {
      await api.resolve(id, op, request.signal, retry, () => {
        sent = true;
      });
      if (!api.session.current()) return;
      hold(undefined);
      done(true);
      edit(null);
      host.changed();
    } catch (e) {
      if (!api.session.current()) return;
      if ((sent || retry) && !(e instanceof Failure && [404, 409, 422].includes(e.status))) {
        hold(op);
        warn(new Failure('UNKNOWN'));
      } else {
        hold(undefined);
        warn(e);
      }
    } finally {
      lock.current = false;
      setBusy(false);
      refresh();
    }
  }
  const data = state?.data;
  const op = selected?.key === key ? selected.op : undefined;
  const selectedProposal =
    op && op.action !== 'cancel'
      ? data?.history.items.find((item) => item.id === op.proposalId)
      : undefined;
  const actions = !busy && !uncertain && !op;
  return (
    <Frame title="Chi tiết lịch hẹn" refresh={busy ? undefined : refresh} busy={!state}>
      {host.recovery.created(id) && <Text>Máy chủ đã xác nhận tạo lịch.</Text>}
      {success && <Text>Máy chủ đã xác nhận thao tác.</Text>}
      {error != null && <ErrorBox error={error} />}
      {busy && <Loading />}
      {!state ? (
        <Loading />
      ) : !data ? (
        <ErrorBox error={state.error} retry={refresh} />
      ) : (
        <>
          <Panel>
            <Summary item={data.item} zone={data.c.timezone} />
            <Text>
              {data.c.timezone} • {data.item.description ?? 'Không có nội dung'}
            </Text>
            {data.item.cancelled_at && (
              <Text>Đã hủy lúc {format(data.item.cancelled_at, data.c.timezone)}</Text>
            )}
            {data.item.cancel_reason && (
              <Text>
                Lý do •{' '}
                {data.item.cancel_reason === 'CHANGE_PROPOSAL_DECLINED'
                  ? 'Từ chối đề nghị đổi lịch'
                  : data.item.cancel_reason === 'CHANGE_PROPOSAL_EXPIRED'
                    ? 'Đề nghị đổi lịch đã hết hạn phản hồi.'
                    : data.item.cancel_reason}
              </Text>
            )}
          </Panel>
          {uncertain && !busy && (
            <Button
              label={'Thử lại đúng thao tác • ' + labels[uncertain.action]}
              onPress={() => void send(uncertain, true)}
            />
          )}
          <Text accessibilityRole="header">Lịch sử đề nghị</Text>
          {!data.history.total && <Text>Chưa có đề nghị thay đổi.</Text>}
          {proposalId && !data.history.items.some((item) => item.id === proposalId) && (
            <Text>Không tìm thấy đề nghị được liên kết ở trang này.</Text>
          )}
          {data.history.items.map((item) => (
            <Panel key={item.id}>
              <Text>
                {decisions[item.status]}
                {item.id === proposalId ? ' • Từ thông báo' : ''}
              </Text>
              <Text>
                {interval(
                  { starts_at: item.proposed_starts_at, ends_at: item.proposed_ends_at },
                  data.c.timezone,
                )}
              </Text>
              <Text>Phòng trong đề nghị • {room(item.proposed_location)}</Text>
              <Text>Hạn phản hồi • {format(item.expires_at, data.c.timezone)}</Text>
              {item.resolved_at && (
                <Text>Đã xử lý • {format(item.resolved_at, data.c.timezone)}</Text>
              )}
              {actions &&
                (!proposalId || proposalId === item.id) &&
                pending(data.history, item.id) &&
                (['accept', 'decline'] as const).map((action) => (
                  <Button
                    key={action}
                    variant={action === 'accept' ? 'solid' : 'danger'}
                    label={labels[action]}
                    onPress={() =>
                      choose({
                        key,
                        op: {
                          action,
                          proposalId: item.id,
                          version: data.history.context.proposal_version,
                          page,
                        },
                      })
                    }
                  />
                ))}
            </Panel>
          ))}
          {!busy && (
            <Pager
              data={data.history}
              change={(page) => {
                choose(undefined);
                turn(page);
              }}
            />
          )}
          {actions && canCancel(data.item, data.c) && (
            <Panel>
              <Text>Có thể hủy trước 00:00 ngày hẹn theo {data.c.timezone}.</Text>
              <Note label="Lý do hủy (không bắt buộc)" value={reason} onChange={edit} />
              <Button
                variant="danger"
                label="Hủy lịch"
                disabled={!validText(reason, false)}
                onPress={() => choose({ key, op: { action: 'cancel', reason } })}
              />
            </Panel>
          )}
          {op && !busy && (
            <Panel>
              <Text>
                {op.action === 'decline'
                  ? 'Từ chối sẽ hủy cả lịch hẹn. Bạn có chắc chắn?'
                  : op.action === 'cancel'
                    ? 'Bạn chắc chắn muốn hủy lịch và kết thúc đề nghị đang chờ (nếu có)?'
                    : 'Bạn đồng ý chuyển sang giờ được đề nghị?'}
              </Text>
              {op.action === 'accept' && selectedProposal && (
                <Text>
                  Phòng áp dụng khi đồng ý •{' '}
                  {room(
                    data.history.context.proposal_version ===
                      (selectedProposal.created_version ?? 0)
                      ? selectedProposal.proposed_location
                      : data.item.location,
                  )}
                </Text>
              )}
              <Button
                variant={op.action === 'accept' ? 'solid' : 'danger'}
                label={'Xác nhận • ' + labels[op.action]}
                onPress={() => void send(op)}
              />
              <Button variant="outline" label="Quay lại" onPress={() => choose(undefined)} />
            </Panel>
          )}
        </>
      )}
      <Button
        variant="outline"
        label="Xem lịch đã đặt"
        onPress={() => host.navigate({ name: 'appointments' })}
      />
    </Frame>
  );
}
