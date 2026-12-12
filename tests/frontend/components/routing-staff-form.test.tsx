import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StaffRoutingForm } from '@/features/admin/routing/routing-staff-form';
import { useRoutingWorkspace } from '@/features/admin/routing/routing-workspace';
import type { StaffRoutingProfile } from '@/services/routing-contracts';

vi.mock('@/features/admin/routing/routing-workspace', () => ({ useRoutingWorkspace: vi.fn() }));

const faculty = '10000000-0000-4000-8000-000000000001';
const major = '20000000-0000-4000-8000-000000000001';
const purpose = '30000000-0000-4000-8000-000000000001';
const save = vi.fn().mockResolvedValue(undefined);
const identifier = (index: number) =>
  `40000000-0000-4000-8000-${index.toString().padStart(12, '0')}`;

function setup(memberships = 0, scopes = 0) {
  const profile: StaffRoutingProfile = {
    user_id: '50000000-0000-4000-8000-000000000001',
    revision: 17,
    memberships: Array.from({ length: memberships }, (_, i) => ({
      faculty_id: identifier(i),
      faculty_name: `Historical Faculty ${i}`,
      faculty_active: true,
      is_active: false,
    })),
    scopes: Array.from({ length: scopes }, (_, i) => ({
      id: identifier(i),
      faculty_id: faculty,
      major_id: identifier(i),
      purpose_id: purpose,
      faculty_name: 'Working Faculty',
      major_name: `Historical Major ${i}`,
      purpose_name: 'Career',
      catalog_active: true,
      is_accepting: true,
      is_active: false,
    })),
  };
  const workspace = {
    faculties: [
      { id: faculty, name: 'Working Faculty', code: 'CURRENT', is_active: true, faculty_id: null },
      ...profile.memberships.map((m, i) => ({
        id: m.faculty_id,
        name: m.faculty_name,
        code: `F${i}`,
        is_active: true,
        faculty_id: null,
      })),
    ],
    majors: [
      { id: major, name: 'Working Major', code: 'MAJOR', faculty_id: faculty, is_active: true },
      ...profile.scopes.map((s, i) => ({
        id: s.major_id,
        name: s.major_name,
        code: `M${i}`,
        faculty_id: faculty,
        is_active: true,
      })),
    ],
    purposes: [
      {
        id: purpose,
        code: 'CAREER',
        name: 'Career',
        duration_minutes: 30,
        requires_free_text: false,
        is_active: true,
        updated_at: '2026-12-12T00:00:00Z',
      },
    ],
    revision: 17,
    refresh: 0,
    locked: false,
    catalogKind: 'faculties' as const,
    setCatalogKind: vi.fn(),
    assignmentRole: 'STAFF' as const,
    setAssignmentRole: vi.fn(),
    selectedAccount: null,
    setSelectedAccount: vi.fn(),
    options: { expectedUserId: 'admin', expectedSessionGeneration: 'a'.repeat(43) },
    save,
  };
  vi.mocked(useRoutingWorkspace).mockReturnValue(workspace);
  return { profile, workspace };
}

async function selectScope() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('checkbox', { name: 'Working Faculty' }));
  await user.selectOptions(screen.getByLabelText('Khoa chuyên môn'), faculty);
  await user.selectOptions(screen.getByLabelText('Ngành/chuyên môn'), major);
  await user.selectOptions(screen.getByLabelText('Nhu cầu được phân công'), purpose);
  return user;
}

describe('staff routing active configuration', () => {
  beforeEach(() => save.mockClear());

  it.each([49, 50])('saves a new faculty with %i inactive memberships', async (count) => {
    const { profile } = setup(count);
    render(<StaffRoutingForm profile={profile} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: 'Working Faculty' }));
    const submit = screen.getByRole('button', { name: 'Lưu phân công nhân viên' });
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(save).toHaveBeenCalledExactlyOnceWith('staff', profile.user_id, {
      expected_revision: 17,
      memberships: [{ faculty_id: faculty, is_active: true }],
      scopes: [],
    });
    expect(screen.getByRole('checkbox', { name: 'Historical Faculty 0' })).not.toBeChecked();
  });

  it.each([199, 200])('adds and saves a new scope with %i inactive scopes', async (count) => {
    const { profile } = setup(0, count);
    render(<StaffRoutingForm profile={profile} />);
    const user = await selectScope();
    const add = screen.getByRole('button', { name: 'Thêm phạm vi' });
    expect(add).toBeEnabled();
    await user.click(add);
    const rows = screen.getAllByRole('checkbox', { name: 'Phạm vi hoạt động' });
    expect(rows).toHaveLength(count + 1);
    expect(rows.filter((row) => (row as HTMLInputElement).checked)).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Lưu phân công nhân viên' }));
    expect(save).toHaveBeenCalledExactlyOnceWith('staff', profile.user_id, {
      expected_revision: 17,
      memberships: [{ faculty_id: faculty, is_active: true }],
      scopes: [{ faculty_id: faculty, major_id: major, purpose_id: purpose, is_active: true }],
    });
    expect(screen.getByText(/Historical Major 0 · Career/)).toBeVisible();
  });

  it('enforces the active faculty limit and allows replacement without resubmitting removals', async () => {
    const { profile } = setup(50);
    const active = {
      ...profile,
      memberships: profile.memberships.map((m) => ({ ...m, is_active: true })),
    };
    render(<StaffRoutingForm profile={active} />);
    const user = userEvent.setup();
    const submit = screen.getByRole('button', { name: 'Lưu phân công nhân viên' });
    expect(submit).toBeEnabled();
    await user.click(screen.getByRole('checkbox', { name: 'Working Faculty' }));
    expect(submit).toBeDisabled();
    fireEvent.submit(submit.closest('form')!);
    expect(save).not.toHaveBeenCalled();
    await user.click(screen.getByRole('checkbox', { name: 'Historical Faculty 0' }));
    expect(submit).toBeEnabled();
    await user.click(submit);
    const body = save.mock.calls[0][2];
    expect(body.memberships).toHaveLength(50);
    expect(body.memberships).toContainEqual({ faculty_id: faculty, is_active: true });
    expect(body.memberships.every((m: { is_active: boolean }) => m.is_active)).toBe(true);
    expect(
      body.memberships.some((m: { faculty_id: string }) => m.faculty_id === identifier(0)),
    ).toBe(false);
  });

  it('enforces 200 active scopes and frees capacity when one is deactivated', async () => {
    const { profile } = setup(0, 201);
    const active = {
      ...profile,
      memberships: [
        {
          faculty_id: faculty,
          faculty_name: 'Working Faculty',
          faculty_active: true,
          is_active: true,
        },
      ],
      scopes: profile.scopes.map((s, i) => ({ ...s, is_active: i < 200 })),
    };
    render(<StaffRoutingForm profile={active} />);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('Khoa chuyên môn'), faculty);
    await user.selectOptions(screen.getByLabelText('Ngành/chuyên môn'), major);
    await user.selectOptions(screen.getByLabelText('Nhu cầu được phân công'), purpose);
    const add = screen.getByRole('button', { name: 'Thêm phạm vi' });
    const rows = screen.getAllByRole('checkbox', { name: 'Phạm vi hoạt động' });
    expect(add).toBeDisabled();
    expect(rows[200]).toBeDisabled();
    await user.click(rows[0]);
    expect(add).toBeEnabled();
    expect(rows[200]).toBeEnabled();
    await user.click(add);
    await user.click(screen.getByRole('button', { name: 'Lưu phân công nhân viên' }));
    const body = save.mock.calls[0][2];
    expect(body.scopes).toHaveLength(200);
    expect(body.scopes.every((s: { is_active: boolean }) => s.is_active)).toBe(true);
    expect(body.scopes.some((s: { major_id: string }) => s.major_id === identifier(0))).toBe(false);
    expect(screen.getAllByRole('checkbox', { name: 'Phạm vi hoạt động' })).toHaveLength(202);
  });

  it('reactivates an existing historical scope without duplicating its display row', async () => {
    const { profile } = setup(0, 200);
    render(<StaffRoutingForm profile={profile} />);
    const user = await selectScope();
    await user.selectOptions(screen.getByLabelText('Ngành/chuyên môn'), identifier(0));
    await user.click(screen.getByRole('button', { name: 'Thêm phạm vi' }));
    expect(screen.getAllByRole('checkbox', { name: 'Phạm vi hoạt động' })).toHaveLength(200);
    await user.click(screen.getByRole('button', { name: 'Lưu phân công nhân viên' }));
    expect(save.mock.calls[0][2].scopes).toEqual([
      { faculty_id: faculty, major_id: identifier(0), purpose_id: purpose, is_active: true },
    ]);
  });

  it('omits deactivated faculty and scope while retaining the scope for display', async () => {
    const { profile } = setup(0, 1);
    const active = {
      ...profile,
      memberships: [
        {
          faculty_id: faculty,
          faculty_name: 'Working Faculty',
          faculty_active: true,
          is_active: true,
        },
      ],
      scopes: profile.scopes.map((s) => ({ ...s, is_active: true })),
    };
    render(<StaffRoutingForm profile={active} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: 'Working Faculty' }));
    expect(screen.getByRole('checkbox', { name: 'Phạm vi hoạt động' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Phạm vi hoạt động' })).not.toBeChecked();
    expect(screen.getByText(/Historical Major 0 · Career/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Lưu phân công nhân viên' }));
    expect(save).toHaveBeenCalledExactlyOnceWith('staff', profile.user_id, {
      expected_revision: 17,
      memberships: [],
      scopes: [],
    });
  });
});
