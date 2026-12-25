import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '@/features/api/api-provider';
import { ApiDateStep, ApiStaffStep } from '@/features/api/api-booking-fields';
import { ApiStudentProfile } from '@/features/api/api-student-profile';
import { ApiServices } from '@/services/api/client';
import type { Purpose } from '@/types/booking';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));

const purpose: Purpose = {
  id: 'a',
  code: 'SERVER_DEFINED',
  name: 'Purpose A',
  durationMinutes: 45,
  requiresFreeText: false,
};
const user = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'Fictional Student',
  email: 'student@example.invalid',
  session_generation: 'a'.repeat(43),
  role: 'STUDENT',
};

describe('API-dependent resources', () => {
  it('shows missing profile fields without inventing student data', async () => {
    const services = new ApiServices(
      vi.fn<typeof fetch>(async (path) =>
        Response.json(
          String(path).endsWith('/auth/me')
            ? user
            : {
                ...user,
                student_code: null,
                faculty: null,
                major: null,
                gender: null,
              },
        ),
      ),
    );
    vi.spyOn(services, 'myStudentRouting').mockResolvedValue({
      revision: 1,
      user_id: user.id,
      faculty_id: null,
      faculty_name: null,
      major_id: null,
      major_name: null,
      is_complete: false,
    });
    render(
      <ApiProvider services={services}>
        <ApiStudentProfile />
      </ApiProvider>,
    );
    expect(
      await screen.findByRole('heading', { name: 'Thông tin sinh viên', level: 1 }),
    ).toBeVisible();
    await waitFor(() =>
      expect(screen.getAllByText('Chưa cập nhật', { exact: true })).toHaveLength(4),
    );
    expect(screen.getByText('student@example.invalid', { exact: true })).toBeVisible();
  });

  it.each([true, false])(
    'uses verified academic fields with completeness %s in one card',
    async (isComplete) => {
      const services = new ApiServices(
        vi.fn<typeof fetch>(async (path) =>
          Response.json(
            String(path).endsWith('/auth/me')
              ? user
              : {
                  ...user,
                  student_code: 'TEST-STUDENT',
                  faculty: 'Legacy faculty',
                  major: 'Legacy major',
                  gender: null,
                },
          ),
        ),
      );
      vi.spyOn(services, 'myStudentRouting').mockResolvedValue({
        revision: 2,
        user_id: user.id,
        faculty_id: user.id,
        faculty_name: 'Verified faculty',
        major_id: user.id,
        major_name: 'Verified major',
        is_complete: isComplete,
      });
      render(
        <ApiProvider services={services}>
          <ApiStudentProfile />
        </ApiProvider>,
      );
      expect(await screen.findByText('Verified faculty')).toBeVisible();
      expect(screen.getByText('Verified major')).toBeVisible();
      expect(screen.queryByText('Legacy faculty')).not.toBeInTheDocument();
      expect(screen.queryByText('Legacy major')).not.toBeInTheDocument();
      expect(screen.getAllByRole('region')).toHaveLength(2);
      expect(screen.getByRole('region', { name: /Đổi mật khẩu/i })).toBeVisible();
      const warning = screen.queryByText(/Hồ sơ khoa\/ngành chưa đầy đủ/);
      if (isComplete) expect(warning).not.toBeInTheDocument();
      else expect(warning).toBeVisible();
    },
  );

  it('shows routing failures and retries without falling back to legacy academic fields', async () => {
    const services = new ApiServices(
      vi.fn<typeof fetch>(async (path) =>
        Response.json(
          String(path).endsWith('/auth/me')
            ? user
            : {
                ...user,
                student_code: null,
                faculty: 'Legacy faculty',
                major: 'Legacy major',
                gender: null,
              },
        ),
      ),
    );
    const routing = vi
      .spyOn(services, 'myStudentRouting')
      .mockRejectedValueOnce(new Error('Routing unavailable'))
      .mockResolvedValue({
        revision: 1,
        user_id: user.id,
        faculty_id: null,
        faculty_name: null,
        major_id: null,
        major_name: null,
        is_complete: false,
      });
    render(
      <ApiProvider services={services}>
        <ApiStudentProfile />
      </ApiProvider>,
    );
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByText('Legacy faculty')).not.toBeInTheDocument();
    expect(screen.queryByText('Legacy major')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText(/Hồ sơ khoa\/ngành chưa đầy đủ/)).toBeVisible();
    expect(routing).toHaveBeenCalledTimes(2);
  });

  it('rejects stale staff results through A → B → A, even when transport ignores abort', async () => {
    const requests: { resolve: (value: Response) => void; signal: AbortSignal }[] = [];
    const services = new ApiServices(
      vi.fn<typeof fetch>((path, init) =>
        String(path).endsWith('/me')
          ? Promise.resolve(Response.json(user))
          : new Promise((resolve) =>
              requests.push({ resolve, signal: init!.signal as AbortSignal }),
            ),
      ),
    );
    const view = (value: Purpose) => (
      <ApiProvider services={services}>
        <ApiStaffStep purpose={value} selected={null} onSelect={() => {}} />
      </ApiProvider>
    );
    const { rerender } = render(view(purpose));
    rerender(view({ ...purpose, id: 'b' }));
    rerender(view(purpose));
    expect(requests).toHaveLength(3);
    expect(requests[0].signal.aborted).toBe(true);
    expect(requests[1].signal.aborted).toBe(true);
    const page = (name: string) =>
      Response.json({
        items: [
          {
            id: name,
            name,
            faculty_id: 'faculty',
            faculty_name: 'Science',
            major_id: 'major',
            major_name: 'CS',
          },
        ],
        page: 1,
        page_size: 20,
        total: 1,
      });
    await act(async () => {
      requests[0].resolve(page('Old A'));
      requests[1].resolve(page('Old B'));
    });
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    await act(async () => requests[2].resolve(page('Current A')));
    expect(await screen.findByRole('radio', { name: /Current A/ })).toBeVisible();
    expect(screen.queryByText('Old A')).not.toBeInTheDocument();
    expect(screen.queryByText('Old B')).not.toBeInTheDocument();
  });

  it('shows only D+1 through D+7 for the standard seven-day server window', async () => {
    const services = new ApiServices(vi.fn<typeof fetch>(async () => Response.json(user)));
    render(
      <ApiProvider services={services}>
        <ApiDateStep
          selection={{
            purpose,
            staff: { id: 's', displayName: 'Advisor' },
            date: '2026-10-24',
            slot: null,
            description: '',
          }}
          context={{
            timezone: 'Asia/Ho_Chi_Minh',
            businessDate: '2026-10-17',
            minBookingDate: '2026-10-18',
            maxBookingDate: '2026-10-24',
            serviceWeekdays: [1, 2, 3, 4, 5, 6, 7],
            configurationRevision: '2026-10-17T08:07:06.123456Z',
          }}
          refresh={0}
          onDate={() => {}}
          onSlot={() => {}}
          onContextRefresh={() => {}}
        />
      </ApiProvider>,
    );
    expect(screen.getAllByRole('radio')).toHaveLength(7);
    expect(screen.getByRole('radio', { name: '18/10/2026' })).toBeVisible();
    expect(screen.getByRole('radio', { name: '24/10/2026' })).toBeChecked();
    expect(screen.queryByRole('radio', { name: '25/10/2026' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tuần sau' })).not.toBeInTheDocument();
  });

  it('supports a non-default server window without exposing dates beyond its bounds', async () => {
    const services = new ApiServices(vi.fn<typeof fetch>(async () => Response.json(user)));
    const onDate = vi.fn();
    render(
      <ApiProvider services={services}>
        <ApiDateStep
          selection={{
            purpose,
            staff: { id: 's', displayName: 'Advisor' },
            date: '',
            slot: null,
            description: '',
          }}
          context={{
            timezone: 'Pacific/Auckland',
            businessDate: '2026-10-17',
            minBookingDate: '2026-10-18',
            maxBookingDate: '2026-11-16',
            serviceWeekdays: [1, 2, 3, 4, 5, 6, 7],
            configurationRevision: '2026-10-17T08:07:06.123456Z',
          }}
          refresh={0}
          onDate={onDate}
          onSlot={() => {}}
          onContextRefresh={() => {}}
        />
      </ApiProvider>,
    );
    expect(screen.getByRole('radio', { name: '18/10/2026' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Tuần trước' })).toBeDisabled();
    const controls = userEvent.setup();
    for (let index = 0; index < 4; index++)
      await controls.click(screen.getByRole('button', { name: 'Tuần sau' }));
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Tuần sau' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Tuần trước' })).toBeEnabled();
    await controls.click(screen.getByRole('radio', { name: '16/11/2026' }));
    expect(onDate).toHaveBeenCalledWith('2026-11-16');
    await controls.click(screen.getByRole('button', { name: 'Tuần trước' }));
    expect(screen.getByRole('radio', { name: '08/11/2026' })).toBeVisible();
  });

  it('moves the visible date week when refreshed bounds no longer include the selected date', async () => {
    const services = new ApiServices(vi.fn<typeof fetch>(async () => Response.json(user)));
    const firstProps = {
      selection: {
        purpose,
        staff: { id: 's', displayName: 'Advisor' },
        date: '2026-11-10',
        slot: null,
        description: '',
      },
      context: {
        timezone: 'Asia/Ho_Chi_Minh',
        businessDate: '2026-10-17',
        minBookingDate: '2026-10-18',
        maxBookingDate: '2026-11-16',
        serviceWeekdays: [1, 2, 3, 4, 5, 6, 7],
        configurationRevision: '2026-10-17T08:07:06.123456Z',
      },
      refresh: 0,
      onDate: () => {},
      onSlot: () => {},
      onContextRefresh: () => {},
    };
    const view = render(
      <ApiProvider services={services}>
        <ApiDateStep {...firstProps} />
      </ApiProvider>,
    );
    expect(screen.getByRole('radio', { name: '10/11/2026' })).toBeVisible();

    view.rerender(
      <ApiProvider services={services}>
        <ApiDateStep
          {...firstProps}
          selection={{ ...firstProps.selection, date: '' }}
          context={{
            ...firstProps.context,
            minBookingDate: '2026-10-20',
            maxBookingDate: '2026-10-28',
            serviceWeekdays: [1, 2, 3, 4, 5, 6, 7],
            configurationRevision: '2026-10-19T08:07:06.123456Z',
            timezone: 'America/Los_Angeles',
          }}
        />
      </ApiProvider>,
    );
    expect(await screen.findByRole('radio', { name: '20/10/2026' })).toBeVisible();
    expect(screen.queryByRole('radio', { name: '10/11/2026' })).not.toBeInTheDocument();
  });

  it('disables closed weekdays and chooses the first configured service date', async () => {
    const services = new ApiServices(vi.fn<typeof fetch>(async () => Response.json(user)));
    const onDate = vi.fn();
    render(
      <ApiProvider services={services}>
        <ApiDateStep
          selection={{
            purpose,
            staff: { id: 's', displayName: 'Advisor' },
            date: '',
            slot: null,
            description: '',
          }}
          context={{
            timezone: 'Asia/Ho_Chi_Minh',
            businessDate: '2026-10-17',
            minBookingDate: '2026-10-18',
            maxBookingDate: '2026-10-24',
            serviceWeekdays: [2],
            configurationRevision: '2026-10-17T08:07:06.123456Z',
          }}
          refresh={0}
          onDate={onDate}
          onSlot={() => {}}
          onContextRefresh={() => {}}
        />
      </ApiProvider>,
    );

    expect(screen.getByRole('radio', { name: /18\/10\/2026.*Không phục vụ/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: '20/10/2026' })).toBeEnabled();
    expect(screen.getAllByText('Không phục vụ', { exact: true })).toHaveLength(6);
    expect(onDate).toHaveBeenCalledWith('2026-10-20');
  });

  it('does not request availability when no configured service date is in the horizon', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json(user));
    const services = new ApiServices(fetcher);
    const onContextRefresh = vi.fn();
    const controls = userEvent.setup();
    render(
      <ApiProvider services={services}>
        <ApiDateStep
          selection={{
            purpose,
            staff: { id: 's', displayName: 'Advisor' },
            date: '',
            slot: null,
            description: '',
          }}
          context={{
            timezone: 'Asia/Ho_Chi_Minh',
            businessDate: '2026-10-17',
            minBookingDate: '2026-10-18',
            maxBookingDate: '2026-10-24',
            serviceWeekdays: [],
            configurationRevision: '2026-10-17T08:07:06.123456Z',
          }}
          refresh={0}
          onDate={() => {}}
          onSlot={() => {}}
          onContextRefresh={onContextRefresh}
        />
      </ApiProvider>,
    );

    expect(
      await screen.findByText(
        'Hiện không có ngày phục vụ trong khoảng được phép đặt. Hãy cập nhật lịch phục vụ để kiểm tra thông tin mới nhất.',
      ),
    ).toBeInTheDocument();
    await controls.click(screen.getByRole('button', { name: 'Cập nhật lịch phục vụ' }));
    expect(onContextRefresh).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls.some(([path]) => String(path).includes('/availability?'))).toBe(
      false,
    );
  });

  it('asks for a context refresh when the availability snapshot revision is stale', async () => {
    const fetcher = vi.fn<typeof fetch>(async (path) => {
      if (String(path).includes('/availability?'))
        return Response.json({
          date: '2026-10-20',
          timezone: 'Asia/Ho_Chi_Minh',
          configuration_revision: '2026-10-17T08:07:06.123455Z',
          slots: [{ starts_at: '2026-10-20T01:00:00Z', ends_at: '2026-10-20T01:45:00Z' }],
        });
      return Response.json(user);
    });
    const services = new ApiServices(fetcher);
    const onContextRefresh = vi.fn();
    render(
      <ApiProvider services={services}>
        <ApiDateStep
          selection={{
            purpose,
            staff: { id: 's', displayName: 'Advisor' },
            date: '2026-10-20',
            slot: null,
            description: '',
          }}
          context={{
            timezone: 'Asia/Ho_Chi_Minh',
            businessDate: '2026-10-17',
            minBookingDate: '2026-10-18',
            maxBookingDate: '2026-10-24',
            serviceWeekdays: [2],
            configurationRevision: '2026-10-17T08:07:06.123456Z',
          }}
          refresh={0}
          onDate={() => {}}
          onSlot={() => {}}
          onContextRefresh={onContextRefresh}
        />
      </ApiProvider>,
    );

    expect(
      await screen.findByText(
        'Lịch phục vụ đã thay đổi. Hãy cập nhật lịch phục vụ để xem giờ mới nhất.',
      ),
    ).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Cập nhật lịch phục vụ' }));
    expect(onContextRefresh).toHaveBeenCalledOnce();
  });
});
