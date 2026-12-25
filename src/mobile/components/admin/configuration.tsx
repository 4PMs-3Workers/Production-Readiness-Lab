import { useState } from 'react';
import { Text, View } from 'react-native';
import type { Policy } from '../../lib/admin/contracts';
import { days, describePolicy, hoursError, policyBody, validNumber } from '../../lib/admin/policy';
import type { AdminService } from '../../lib/admin/service';
import { FormField } from '../form-field';
import { Action, Card, Choices, Load, Submit, Title, row } from './controls';

export function Configuration({ api }: { api: AdminService }) {
  const [notice, show] = useState('');
  return (
    <>
      {notice ? <Text accessibilityRole="alert">{notice}</Text> : null}
      <Load load={api.policy}>
        {(p, reload) => (
          <PolicyEditor
            api={api}
            original={p}
            done={(message) => {
              show(message);
              reload();
            }}
          />
        )}
      </Load>
    </>
  );
}
export function PolicyEditor({
  api,
  original: p,
  done,
}: {
  api: AdminService;
  original: Policy;
  done: (message: string) => void;
}) {
  const [tab, select] = useState('policy');
  const [zone, setZone] = useState(p.timezone);
  const [step, setStep] = useState(String(p.start_step_minutes));
  const [horizon, setHorizon] = useState(String(p.booking_horizon_days));
  const [quota, setQuota] = useState(String(p.max_active_appointments));
  const [windows, set] = useState(p.windows);
  const [day, choose] = useState(1);
  const desired = {
    updated_at: p.updated_at,
    timezone: zone.trim(),
    start_step_minutes: Number(step),
    booking_horizon_days: Number(horizon),
    max_active_appointments: Number(quota),
    windows,
  };
  const invalid =
    !zone.trim() || ![step, horizon, quota].every(validNumber)
      ? 'Nhập múi giờ và các số nguyên từ 1 đến 32767.'
      : hoursError(windows);
  const body = policyBody(desired);
  const changed = JSON.stringify(body) !== JSON.stringify(policyBody(p));
  function edit(index: number, field: 'opens_at' | 'closes_at', value: string) {
    set(windows.map((w, i) => (i === index ? { ...w, [field]: value } : w)));
  }
  return (
    <>
      <Choices
        label="Cấu hình chung"
        options={{ policy: 'Chính sách', hours: 'Giờ phục vụ' }}
        value={tab}
        change={select}
      />
      {tab === 'policy' ? (
        <Card>
          <FormField
            label="Múi giờ IANA"
            value={zone}
            onChangeText={setZone}
            autoCapitalize="none"
          />
          <FormField label="Bước đặt lịch (phút)" value={step} onChangeText={setStep} />
          <FormField label="Thời hạn đặt trước (ngày)" value={horizon} onChangeText={setHorizon} />
          <FormField
            label="Giới hạn lịch đang hoạt động mỗi sinh viên"
            value={quota}
            onChangeText={setQuota}
          />
          <Text>Giảm giới hạn không hủy các lịch đã đặt.</Text>
        </Card>
      ) : (
        <>
          <Text>Giờ địa phương theo {zone}. Chọn một ngày để chỉnh sửa.</Text>
          <View style={row}>
            {days.map((name, i) => (
              <Action
                key={name}
                label={name}
                selected={day === i + 1}
                onPress={() => choose(i + 1)}
              />
            ))}
          </View>
          {!windows.some((w) => w.weekday === day) ? <Text>Đóng cửa</Text> : null}
          {windows.map((w, i) =>
            w.weekday === day ? (
              <Card key={i}>
                <FormField
                  label="Mở cửa (HH:MM:SS)"
                  value={w.opens_at}
                  onChangeText={(v) => edit(i, 'opens_at', v)}
                />
                <FormField
                  label="Đóng cửa (HH:MM:SS)"
                  value={w.closes_at}
                  onChangeText={(v) => edit(i, 'closes_at', v)}
                />
                <Action
                  label="Xóa khung giờ"
                  danger
                  onPress={() => set(windows.filter((_, j) => i !== j))}
                />
              </Card>
            ) : null,
          )}
          <Action
            label="＋ Thêm khung giờ"
            onPress={() =>
              set([...windows, { weekday: day, opens_at: '08:00:00', closes_at: '11:30:00' }])
            }
          />
        </>
      )}
      <Card>
        <Title>Bản nháp · cả hai mục</Title>
        <Text>{describePolicy(desired)}</Text>
        {quota !== String(p.max_active_appointments) ? (
          <Text>
            Giới hạn: {p.max_active_appointments} → {quota}
          </Text>
        ) : null}
      </Card>
      <Submit
        invalid={invalid || (!changed ? 'Chưa có thay đổi.' : undefined)}
        confirm={windows.length ? undefined : 'Xác nhận đóng cửa cả tuần và lưu chính sách?'}
        send={async () => {
          const saved = await api.savePolicy(body);
          const current = await api.policy().catch(() => {
            throw new Error('Missing read-back');
          });
          done(
            describePolicy(current) === describePolicy(saved) &&
              describePolicy(saved) === describePolicy({ ...desired, windows: body.windows })
              ? 'Đã lưu và kiểm tra cấu hình.'
              : 'Dữ liệu đọc lại khác bản gửi. Hãy kiểm tra cấu hình hiện tại.',
          );
        }}
        review={async () => describePolicy(await api.policy())}
        discard={() => done('Đã tải lại cấu hình.')}
      />
    </>
  );
}
