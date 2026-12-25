import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { AppointmentLabel } from '../../../src/mobile/features/student/appointments';

it('waits through the exact end second and never relabels a recorded outcome', async () => {
  const end = '2026-12-24T23:00:34Z';
  jest.useFakeTimers({ now: Date.parse(end) });
  try {
    const tree = await render(
      <Text>
        <AppointmentLabel status="UPCOMING" endsAt={end} />
      </Text>,
    );
    expect(screen.getByText('Sắp diễn ra')).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(screen.getByText('Đã qua giờ · Chờ ghi nhận kết quả')).toBeTruthy();
    await tree.rerender(
      <Text>
        <AppointmentLabel status="NO_SHOW" endsAt={end} />
      </Text>,
    );
    expect(screen.getByText('Vắng mặt')).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});
