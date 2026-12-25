import { useState } from 'react';
import { Text } from 'react-native';
import { MobileApiError } from '../../lib/api/errors';
import { Block, Button, Field, Picker, Read, get, type Host } from './ui';
import {
  check,
  clean,
  context,
  formatTime,
  slots,
  validId,
  version,
  type Context,
  type Detail,
} from './model';
import type { Send } from './mutation';
type Props = { h: Host; row: Detail; send: Send; stale: (error: unknown) => void };
export function Booking(props: Props) {
  return (
    <Block title="Chọn giờ tư vấn">
      <Text>Giờ chỉ được giữ khi đặt thành công.</Text>
      <Read load={async (s) => context(await get(props.h, '/booking-context', s))}>
        {(c) => <Calendar {...props} c={c} />}
      </Read>
    </Block>
  );
}
function Calendar({ h, row, send, stale, c }: Props & { c: Context }) {
  const [date, set] = useState('');
  const days = [];
  for (let t = Date.parse(c.min_booking_date); t <= Date.parse(c.max_booking_date); t += 86400000) {
    const d = new Date(t);
    if (c.service_weekdays.includes(d.getUTCDay() || 7)) {
      const id = d.toISOString().slice(0, 10);
      days.push({ id, name: id });
    }
  }
  const path = h.root + '/' + row.id + '/slots?expected_version=' + row.version + '&date=' + date;
  return (
    <>
      <Text>
        Hôm nay {c.business_date} · {c.timezone}
      </Text>
      <Text>
        Từ {c.min_booking_date} đến {c.max_booking_date}
      </Text>
      {!days.length && <Text>Không có ngày phục vụ.</Text>}
      <Picker items={days} selected={date} onSelect={set} />
      {!!date && (
        <Read
          key={path}
          load={async (s) => slots(await get(h, path, s), date, c)}
          onError={(e) => {
            if (
              e instanceof MobileApiError &&
              ['STALE_VERSION', 'INVALID_STATE', 'STAFF_NOT_ELIGIBLE'].includes(e.code)
            )
              stale(e);
          }}
        >
          {(data) => <SelectSlot row={row} send={send} data={data} />}
        </Read>
      )}
    </>
  );
}
function SelectSlot({
  row,
  send,
  data,
}: {
  row: Detail;
  send: Send;
  data: ReturnType<typeof slots>;
}) {
  const [start, set] = useState('');
  const [description, edit] = useState('');
  const [confirm, show] = useState(false);
  const text = clean(description, 2000);
  const required = data.requires_free_text;
  const chosen = data.slots.find((slot) => slot.starts_at === start);
  const allowed = !!chosen && (!required || !!text);
  return (
    <Block
      title={
        data.duration_minutes +
        ' phút · ' +
        (required ? 'Cần nội dung tư vấn' : 'Không cần nội dung tư vấn')
      }
    >
      {!data.slots.length ? (
        <Text>Ngày này không còn giờ trống.</Text>
      ) : confirm && allowed ? (
        <Block title="Xác nhận lịch hẹn">
          <Text>
            {row.purpose_name} · {row.staff_name}
          </Text>
          <Text>
            {formatTime(start, data.timezone)} · {data.timezone} · {data.duration_minutes} phút
          </Text>
          {required && <Text>{text}</Text>}
          <Button
            label="Xác nhận đặt lịch"
            onPress={() =>
              send({
                action: 'book',
                body: {
                  expected_version: row.version,
                  starts_at: start,
                  ...(required ? { description: text } : {}),
                },
              })
            }
          />
          <Button label="Chọn lại" onPress={() => show(false)} />
        </Block>
      ) : (
        <>
          <Picker
            selected={start}
            onSelect={set}
            items={data.slots.map((slot) => ({
              id: slot.starts_at,
              name: formatTime(slot.starts_at, data.timezone),
            }))}
          />
          {required && (
            <Field max={2000} label="Nội dung tư vấn riêng" value={description} set={edit} />
          )}
          <Button label="Kiểm tra lịch" disabled={!allowed} onPress={() => show(true)} />
        </>
      )}
    </Block>
  );
}
const statuses: Record<string, string> = {
  UPCOMING: 'Sắp tới',
  CHANGE_PENDING: 'Đang chờ đổi giờ',
  CANCELLED: 'Đã hủy',
  COMPLETED: 'Đã hoàn thành',
  NO_SHOW: 'Vắng mặt',
};
export function Appointment({ h, id }: { h: Host; id: string }) {
  return (
    <Block title="Lịch hẹn liên kết">
      <Read
        load={async (s) => {
          check(validId(id) && h.owner.role === 'STUDENT');
          const a = (await get(h, '/appointments/' + id, s)) as {
            id: string;
            duration_minutes: number;
            starts_at: string;
            status: string;
          };
          check(a.id === id && version(a.duration_minutes));
          const c = context(await get(h, '/booking-context', s));
          return { a, time: formatTime(a.starts_at, c.timezone) + ' · ' + c.timezone };
        }}
      >
        {({ a, time }) => (
          <>
            <Text>
              {time} · {a.duration_minutes} phút
            </Text>
            <Text>
              {a.id} · {statuses[a.status] ?? 'Trạng thái chưa xác định'}
            </Text>
            {h.appointment && <Button label="Mở lịch hẹn" onPress={() => h.appointment?.(id)} />}
          </>
        )}
      </Read>
    </Block>
  );
}
