import { useState } from 'react';
import { Text } from 'react-native';
import { Block, Button, Field, Read, get, type Host } from './ui';
import {
  check,
  clean,
  history,
  message,
  states,
  validId,
  version,
  type Detail,
  type Decision,
  type Receipt,
} from './model';
import { Mutation, type Send } from './mutation';
import { Classification } from './classification';
import { Booking, Appointment } from './booking';
type Props = { h: Host; id: string };
export function RequestDetail({ h, id }: Props) {
  const [epoch, reload] = useState(0);
  const [review, set] = useState('');
  const [confirmed, save] = useState<Receipt>();
  const admin = h.owner.role === 'ADMIN';
  const refresh = (error?: unknown) => {
    set(error ? message(error) : '');
    reload((v) => v + 1);
  };
  return (
    <Read
      key={epoch}
      load={async (s) => {
        const r = (await get(h, h.root + '/' + id, s)) as Detail;
        check(
          r &&
            r.id === id &&
            version(r.version) &&
            Object.hasOwn(states, r.state) &&
            typeof r.needs_review === 'boolean' &&
            typeof r.description === 'string',
        );
        check(history(r.history, r.version + 1).length > 0);
        if (confirmed)
          check(
            r.version >= confirmed.version &&
              (!confirmed.appointment || confirmed.appointment.id === r.appointment_id),
          );
        if (!admin && r.state === 'BOOKED') check(validId(r.appointment_id));
        return r;
      }}
    >
      {(row) => {
        const open = row.state !== 'CLOSED' && row.state !== 'BOOKED';
        const bookable = !admin && row.state === 'CLASSIFIED' && !row.needs_review;
        return (
          <>
            <Block title={row.title}>
              <Text>
                {states[row.state]} · v{row.version}
              </Text>
              <Text>Mã đề nghị {row.id}</Text>
              {admin && <Text>Sinh viên · {row.owner_name}</Text>}
              <Text>
                Lúc gửi · {row.faculty_name} / {row.major_name}
              </Text>
              {admin && (
                <Text>
                  Hiện tại ·{' '}
                  {row.current_profile
                    ? row.current_profile.faculty_name + ' / ' + row.current_profile.major_name
                    : 'Thiếu hồ sơ hợp lệ'}
                </Text>
              )}
              <Text>{row.description}</Text>
              {row.question && <Text>Câu hỏi · {row.question}</Text>}
              {row.staff_name && (
                <Text>
                  {row.purpose_name} · {row.staff_name}
                </Text>
              )}
              {row.guidance && <Text>Hướng dẫn · {row.guidance}</Text>}
              {row.close_reason && <Text>Lý do đóng · {row.close_reason}</Text>}
              {row.needs_review && (
                <Text accessibilityRole="alert">Phân công cần quản trị viên xem lại.</Text>
              )}
            </Block>
            {!admin && row.state === 'BOOKED' && row.appointment_id && (
              <Appointment h={h} id={row.appointment_id} />
            )}
            <Timeline h={h} id={id} rows={row.history} />
            {!!review && <Text accessibilityRole="alert">{review}</Text>}
            <Mutation
              h={h}
              id={id}
              review={refresh}
              done={(r) => {
                save(r);
                refresh();
              }}
            >
              {(send) =>
                !open ? null : review ? (
                  <Button
                    label={bookable ? 'Đã xem, chọn lại giờ' : 'Đã xem cập nhật'}
                    onPress={() => set('')}
                  />
                ) : (
                  <>
                    {admin && row.state === 'AWAITING_CLASSIFICATION' && (
                      <ActionForm action="request-information" row={row} send={send} />
                    )}
                    {admin && row.state !== 'AWAITING_INFORMATION' && row.current_profile && (
                      <Classification h={h} row={row} send={send} />
                    )}
                    {!admin && row.state === 'AWAITING_INFORMATION' && (
                      <ActionForm action="resubmit" row={row} send={send} />
                    )}
                    {bookable && <Booking h={h} row={row} send={send} stale={refresh} />}
                    <ActionForm action={admin ? 'close' : 'withdraw'} row={row} send={send} />
                  </>
                )
              }
            </Mutation>
          </>
        );
      }}
    </Read>
  );
}
const labels = {
  'request-information': 'Yêu cầu bổ sung',
  resubmit: 'Bổ sung và gửi lại',
  close: 'Đóng đề nghị',
  withdraw: 'Rút đề nghị',
  submit: 'Gửi đề nghị',
  classify: 'Phân loại',
  book: 'Đặt lịch',
};
function ActionForm({
  action,
  row,
  send,
}: {
  action: 'request-information' | 'resubmit' | 'withdraw' | 'close';
  row: Detail;
  send: Send;
}) {
  const [value, set] = useState('');
  const [confirm, ask] = useState(false);
  const max = action === 'resubmit' ? 2000 : 500;
  const field =
    action === 'resubmit' ? 'supplement' : action === 'request-information' ? 'question' : 'reason';
  const text = clean(value, max);
  return (
    <Block title={labels[action]}>
      {confirm ? (
        <>
          <Text>Thao tác này không thể hoàn tác. Lý do · {text}</Text>
          <Button label="Hủy" onPress={() => ask(false)} />
        </>
      ) : (
        <Field
          label={
            field === 'reason' ? 'Lý do' : field === 'question' ? 'Câu hỏi' : 'Nội dung bổ sung'
          }
          max={max}
          value={value}
          set={set}
        />
      )}
      <Button
        disabled={!text}
        label={(confirm ? 'Xác nhận · ' : '') + labels[action]}
        onPress={() =>
          field === 'reason' && !confirm
            ? ask(true)
            : send({ action, body: { expected_version: row.version, [field]: text } })
        }
      />
    </Block>
  );
}
function Timeline({ h, id, rows }: Props & { rows: Decision[] }) {
  const [more, set] = useState(false);
  const before = rows[rows.length - 1].version;
  return (
    <Block title="Lịch sử xử lý">
      {rows.map((r) => (
        <Text key={r.version}>
          v{r.version} · {labels[r.action as keyof typeof labels] ?? states[r.state]} ·{' '}
          {r.created_at}
          {h.owner.role === 'ADMIN' ? ' · ' + r.actor_id : ''}
          {r.message ? '\n' + r.message : ''}
        </Text>
      ))}
      {before > 1 &&
        (more ? (
          <Read
            load={async (s) => {
              const older = history(
                await get(h, h.root + '/' + id + '/history?limit=20&before_version=' + before, s),
                before,
              );
              check(older.length > 0);
              return older;
            }}
          >
            {(older) => <Timeline h={h} id={id} rows={older} />}
          </Read>
        ) : (
          <Button label="Xem lịch sử trước" onPress={() => set(true)} />
        ))}
    </Block>
  );
}
