import { describe, expect, it, vi } from 'vitest';
import { ApiServices } from '@/services/api/client';
import {
  parseRoutingCatalog,
  parseStaffRouting,
  parseStudentRouting,
} from '@/services/api/routing-mapping';
import { ApiError, BookingRejection } from '@/services/api/errors';
import type { SessionUser } from '@/types/api';

const id = '10000000-0000-4000-8000-000000000001';
const other = '20000000-0000-4000-8000-000000000001';
const actor: SessionUser = {
  id,
  displayName: 'Student',
  email: 'self@example.invalid',
  role: 'STUDENT',
  sessionGeneration: 'a'.repeat(43),
};
const incomplete = {
  revision: 3,
  user_id: id,
  faculty_id: null,
  faculty_name: null,
  major_id: null,
  major_name: null,
  is_complete: false,
};

describe('routing contracts', () => {
  it('retains incomplete profiles and never invents a faculty or major', () => {
    expect(parseStudentRouting(incomplete)).toEqual(incomplete);
    expect(() => parseStudentRouting({ ...incomplete, is_complete: true })).toThrow(ApiError);
    expect(() => parseStudentRouting({ ...incomplete, faculty_id: other })).toThrow(ApiError);
  });
  it('rejects invalid revisions and strips fields outside managed staff DTOs', () => {
    expect(() =>
      parseRoutingCatalog({ revision: -1, items: [], page: 1, page_size: 20, total: 0 }),
    ).toThrow(ApiError);
    expect(
      parseStaffRouting({
        revision: 0,
        user_id: id,
        memberships: [],
        scopes: [],
        email: 'hidden@example.invalid',
      }),
    ).toEqual({ revision: 0, user_id: id, memberships: [], scopes: [] });
  });
  it('rejects another account response on a managed self resource', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({ ...incomplete, user_id: other }),
    );
    await expect(new ApiServices(fetcher).myStudentRouting(actor)).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
  });
  it.each(['STAFF_NOT_ELIGIBLE', 'STUDENT_ROUTING_PROFILE_REQUIRED'])(
    'classifies complete booking denial %s without an uncertain retry',
    async (code) => {
      const fetcher = vi.fn<typeof fetch>(async (path) => {
        if (String(path).endsWith('/auth/csrf'))
          return Response.json({ csrf_token: 'signed', user_id: id });
        if (String(path).endsWith('/auth/me'))
          return Response.json({
            id,
            name: 'Student',
            email: actor.email,
            role: 'STUDENT',
            session_generation: actor.sessionGeneration,
          });
        return Response.json({ error: { code } }, { status: 409 });
      });
      await expect(
        new ApiServices(fetcher).create(
          { purpose_id: other, staff_id: other, starts_at: '2026-12-12T01:00:00Z' },
          'same-key',
          id,
        ),
      ).rejects.toBeInstanceOf(BookingRejection);
    },
  );
});
