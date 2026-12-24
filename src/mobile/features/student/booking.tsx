import { useState } from 'react';
import { Text } from 'react-native';
import { dayAfter, interval, open } from './calendar';
import { Failure } from './errors';
import { validText } from './recovery';
import { Frame, Panel, Button, ErrorBox, Loading, Note, Pager, type Host } from './shared';
import { useBooking } from './use-booking';
import type { Context } from './wire';

function Dates({ context, choose }: { context: Context; choose: (day: string) => void }) {
  const [week, set] = useState(0);
  const start = dayAfter(context.min_booking_date, week * 7);
  const days = Array.from({ length: 7 }, (_, i) => dayAfter(start, i)).filter(
    (day) => day <= context.max_booking_date,
  );
  return (
    <Panel>
      <Text>Ngày tư vấn • {context.timezone}</Text>
      {!context.service_weekdays.length && <Text>Chưa có ngày phục vụ.</Text>}
      {days.map((day) => (
        <Button
          key={day}
          label={day.split('-').reverse().join('/') + (open(context, day) ? '' : ' • Đóng')}
          disabled={!open(context, day)}
          onPress={() => choose(day)}
        />
      ))}
      {week > 0 && <Button label="7 ngày trước" onPress={() => set(week - 1)} />}
      {dayAfter(start, 7) <= context.max_booking_date && (
        <Button label="7 ngày sau" onPress={() => set(week + 1)} />
      )}
    </Panel>
  );
}

export function Booking({ host, epoch }: { host: Host; epoch: number }) {
  const {
    result,
    p,
    s,
    day,
    key,
    state,
    data,
    slot,
    description,
    confirm,
    notice,
    busy,
    reset,
    submit,
    retry,
    turn,
    select,
    review,
    edit,
  } = useBooking({ host, epoch });
  const support = (
    <>
      <Button
        label="Không tìm thấy nhu cầu phù hợp • Gửi đề nghị hỗ trợ"
        disabled={!host.support}
        onPress={() => host.support?.({ name: 'support-new' })}
      />
      {!host.support && <Text>Chức năng hỗ trợ chưa được kết nối.</Text>}
    </>
  );
  const purposes = data?.purposes?.items.filter((item) => item.code !== 'OTHER');
  return (
    <Frame title="Đặt lịch" refresh={!busy ? retry : undefined}>
      {notice != null && !busy && <ErrorBox error={notice} retry={retry} />}
      {!result || busy ? (
        <Loading />
      ) : result.phase === 'unknown' ? (
        <Panel>
          <ErrorBox error={new Failure('UNKNOWN')} />
          {result.error && <ErrorBox error={result.error} />}
          <Button label="Khôi phục giao dịch đã gửi" onPress={() => void submit(true)} />
        </Panel>
      ) : result.phase === 'conflict' || result.phase === 'blocked' ? (
        <ErrorBox
          error={new Failure(result.phase === 'conflict' ? 'IDEMPOTENCY_CONFLICT' : 'STORAGE')}
          retry={retry}
        />
      ) : result.phase === 'confirmed' ? (
        <Button
          label="Xem lịch đã đặt"
          onPress={() => host.navigate({ name: 'detail', id: result.receipt.id })}
        />
      ) : (
        <>
          {p && <Button label={'Đổi nhu cầu • ' + p.name} onPress={() => reset()} />}
          {s && <Button label={'Đổi người tư vấn • ' + s.name} onPress={() => reset(p)} />}
          {day && <Button label={'Đổi ngày • ' + day} onPress={() => reset(p, s)} />}
          {!state ? (
            <Loading />
          ) : !data ? (
            <ErrorBox error={state.error} retry={retry} />
          ) : (
            <>
              {data.purposes && (
                <>
                  <Text>1 • Chọn nhu cầu</Text>
                  {!purposes?.length && <Text>Không có nhu cầu phù hợp trên trang này.</Text>}
                  {purposes?.map((item) => (
                    <Button
                      key={item.id}
                      label={
                        item.name +
                        ' • ' +
                        item.duration_minutes +
                        ' phút' +
                        (item.requires_free_text ? ' • Cần nội dung' : '')
                      }
                      onPress={() => reset(item)}
                    />
                  ))}
                  <Pager data={data.purposes} change={turn} />
                </>
              )}
              {data.people && (
                <>
                  <Text>2 • Chọn người tư vấn</Text>
                  {!data.people.items.length && <Text>Không có người tư vấn phù hợp.</Text>}
                  {data.people.items.map((item) => (
                    <Button
                      key={item.id}
                      label={[item.name, item.faculty_name, item.major_name].join(' • ')}
                      onPress={() => reset(p, item)}
                    />
                  ))}
                  <Pager data={data.people} change={turn} />
                </>
              )}
              {data.calendar && (
                <>
                  {day && <Text>Ngày đã đóng. Vui lòng chọn lại.</Text>}
                  <Dates key={key} context={data.calendar} choose={(d) => reset(p, s, d)} />
                </>
              )}
              {data.context && p && s && (
                <>
                  <Text>3 • {data.context.timezone} • Giờ trống chưa được giữ chỗ</Text>
                  {data.stale && <Text>Lịch phục vụ đã thay đổi. Hãy chọn lại giờ.</Text>}
                  {!slot ? (
                    <>
                      {!data.slots.length && <Text>Không còn giờ trống. Hãy chọn ngày khác.</Text>}
                      {data.slots.map((item) => (
                        <Button
                          key={item.starts_at}
                          label={interval(item, data.context.timezone)}
                          onPress={() => {
                            select({ key, slot: item });
                            review(false);
                          }}
                        />
                      ))}
                    </>
                  ) : (
                    <>
                      <Panel>
                        <Text>
                          {p.name} • {p.duration_minutes} phút
                        </Text>
                        <Text>{s.name}</Text>
                        <Text>{interval(slot, data.context.timezone)}</Text>
                        {confirm ? (
                          <>
                            <Text>Nội dung • {description ?? 'Không có'}</Text>
                            <Button label="Sửa nội dung" onPress={() => review(false)} />
                            <Button label="Xác nhận đặt lịch" onPress={() => void submit()} />
                          </>
                        ) : (
                          <>
                            <Note
                              label={p.requires_free_text ? 'Nội dung bắt buộc' : 'Nội dung tư vấn'}
                              value={description}
                              onChange={edit}
                            />
                            <Button
                              label="Xem lại"
                              disabled={!validText(description, p.requires_free_text)}
                              onPress={() => review(true)}
                            />
                          </>
                        )}
                      </Panel>
                      <Button label="Chọn giờ khác" onPress={retry} />
                    </>
                  )}
                </>
              )}
            </>
          )}
          {(!p || !s || !data) && support}
          <Button label="Tải lại" onPress={retry} />
        </>
      )}
    </Frame>
  );
}
