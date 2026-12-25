import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { Text, View, Pressable } from 'react-native';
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
      <Text>Chọn ngày hẹn · {context.timezone}</Text>
      {!context.service_weekdays.length && <Text>Chưa có ngày phục vụ.</Text>}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {days.map((day) => (
          <Pressable
            key={day}
            accessibilityRole="button"
            accessibilityLabel={
              day.split('-').reverse().join('/') + (open(context, day) ? '' : ' • Đóng')
            }
            disabled={!open(context, day)}
            onPress={() => choose(day)}
            style={{
              minWidth: 61,
              padding: 10,
              borderWidth: 1,
              borderRadius: 10,
              borderColor: '#c4daeb',
              alignItems: 'center',
              backgroundColor: open(context, day) ? '#eaf3fb' : '#eee',
              gap: 5,
            }}
          >
            <Text style={{ fontSize: 12, color: '#526578' }}>
              {['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][new Date(day).getUTCDay()]}
            </Text>
            <Text style={{ fontWeight: '700', color: '#185b8c' }}>
              {day.slice(8)}/{day.slice(5, 7)}
            </Text>
            {!open(context, day) && <Text>Đóng</Text>}
          </Pressable>
        ))}
      </View>
      {week > 0 && <Button variant="outline" label="7 ngày trước" onPress={() => set(week - 1)} />}
      {dayAfter(start, 7) <= context.max_booking_date && (
        <Button variant="outline" label="7 ngày sau" onPress={() => set(week + 1)} />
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
        variant="outline"
        label="Chưa tìm thấy nhu cầu phù hợp? Gửi đề nghị hỗ trợ"
        disabled={!host.support}
        onPress={() => host.support?.({ name: 'support-new' })}
      />
      {!host.support && <Text>Chức năng hỗ trợ chưa được kết nối.</Text>}
    </>
  );
  const purposes = data?.purposes?.items.filter((item) => item.code !== 'OTHER');
  return (
    <Frame title="Đặt lịch tư vấn" refresh={!busy ? retry : undefined}>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {['Nhu cầu', 'Người tư vấn', 'Ngày & giờ', 'Xác nhận'].map((label, i) => {
          const active = i <= (slot ? 3 : s ? 2 : p ? 1 : 0);
          return (
            <View key={label} style={{ flex: 1, gap: 7 }}>
              <View
                style={{
                  height: 4,
                  borderRadius: 2,
                  backgroundColor: active ? '#185b8c' : '#dbe4ec',
                }}
              />
              <Text
                style={{ fontSize: 12, color: active ? '#185b8c' : '#526578', fontWeight: '600' }}
              >
                {label}
              </Text>
            </View>
          );
        })}
      </View>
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
          {p && (
            <Button variant="outline" label={'Đổi nhu cầu • ' + p.name} onPress={() => reset()} />
          )}
          {s && (
            <Button
              variant="outline"
              label={'Đổi người tư vấn • ' + s.name}
              onPress={() => reset(p)}
            />
          )}
          {day && (
            <Button variant="outline" label={'Đổi ngày • ' + day} onPress={() => reset(p, s)} />
          )}
          {!state ? (
            <Loading />
          ) : !data ? (
            <ErrorBox error={state.error} retry={retry} />
          ) : (
            <>
              {data.purposes && (
                <>
                  <Text style={{ fontSize: 18, fontWeight: '700', color: '#152d43' }}>
                    Chọn nhu cầu tư vấn
                  </Text>
                  {!purposes?.length && <Text>Không có nhu cầu phù hợp trên trang này.</Text>}
                  {purposes?.map((item) => (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      accessibilityLabel={
                        item.name +
                        ' · ' +
                        item.duration_minutes +
                        ' phút / buổi' +
                        (item.requires_free_text ? ' · Cần nội dung' : '')
                      }
                      onPress={() => reset(item)}
                      style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 12,
                        padding: 15,
                        borderWidth: 1,
                        borderColor: pressed ? '#185b8c' : '#dbe4ec',
                        backgroundColor: pressed ? '#eaf3fb' : 'white',
                        borderRadius: 12,
                      })}
                    >
                      <View style={{ backgroundColor: '#eaf3fb', padding: 10, borderRadius: 9 }}>
                        <Feather name="file-text" size={20} color="#185b8c" />
                      </View>
                      <View style={{ flex: 1, gap: 4 }}>
                        <Text
                          style={{
                            color: '#152d43',
                            fontWeight: '700',
                            fontSize: 16,
                            lineHeight: 22,
                          }}
                        >
                          {item.name}
                        </Text>
                        <Text style={{ color: '#526578', fontSize: 13 }}>
                          {item.requires_free_text
                            ? 'Chia sẻ điều bạn đang cần hỗ trợ'
                            : 'Trao đổi cùng cố vấn'}
                        </Text>
                        <Text style={{ color: '#185b8c', fontSize: 13, fontWeight: '600' }}>
                          {item.duration_minutes} phút / buổi
                        </Text>
                      </View>
                      <Feather name="chevron-right" color="#526578" size={18} />
                    </Pressable>
                  ))}
                  <Pager data={data.purposes} change={turn} />
                </>
              )}
              {data.people && (
                <>
                  <Text style={{ fontSize: 18, fontWeight: '700', color: '#152d43' }}>
                    Chọn người tư vấn
                  </Text>
                  {!data.people.items.length && <Text>Không có người tư vấn phù hợp.</Text>}
                  {data.people.items.map((item) => (
                    <Button
                      variant="option"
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
                  <Text>
                    {slot ? 'Kiểm tra và xác nhận' : 'Chọn giờ hẹn'} · {data.context.timezone}
                  </Text>
                  {data.stale && <Text>Lịch phục vụ đã thay đổi. Hãy chọn lại giờ.</Text>}
                  {!slot ? (
                    <>
                      {!data.slots.length && <Text>Không còn giờ trống. Hãy chọn ngày khác.</Text>}
                      {data.slots.map((item) => (
                        <Button
                          variant="option"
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
                            <Button
                              variant="outline"
                              label="Sửa nội dung"
                              onPress={() => review(false)}
                            />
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
                      <Button variant="outline" label="Chọn giờ khác" onPress={retry} />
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
