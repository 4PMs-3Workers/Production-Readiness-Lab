import type {
  RoutingCatalogPage,
  StaffRoutingProfile,
  StudentRoutingProfile,
} from '../routing-contracts';
import { adminRecord, requireAdminContract } from './admin-configuration-mapping';

const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
function id(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value);
}
function name(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
function revision(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}
export function parseRoutingReceipt(value: unknown) {
  const data = adminRecord(value);
  requireAdminContract(revision(data.revision));
  return { revision: data.revision };
}
export function parseRoutingCatalog(value: unknown): RoutingCatalogPage {
  const d = adminRecord(value);
  requireAdminContract(
    revision(d.revision) &&
      Array.isArray(d.items) &&
      Number.isSafeInteger(d.page) &&
      Number(d.page) >= 1 &&
      Number.isInteger(d.page_size) &&
      Number(d.page_size) >= 1 &&
      Number(d.page_size) <= 100 &&
      Number.isSafeInteger(d.total) &&
      Number(d.total) >= 0,
  );
  requireAdminContract(d.items.length <= Number(d.page_size));
  const items = d.items.map((raw: unknown) => {
    const r = adminRecord(raw);
    requireAdminContract(
      id(r.id) &&
        name(r.code) &&
        name(r.name) &&
        typeof r.is_active === 'boolean' &&
        (r.faculty_id === null || id(r.faculty_id)),
    );
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      is_active: r.is_active,
      faculty_id: r.faculty_id,
    };
  });
  return {
    revision: d.revision,
    items,
    page: Number(d.page),
    page_size: Number(d.page_size),
    total: Number(d.total),
  };
}
export function parseStudentRouting(value: unknown): StudentRoutingProfile {
  const r = adminRecord(value);
  requireAdminContract(
    revision(r.revision) &&
      id(r.user_id) &&
      typeof r.is_complete === 'boolean' &&
      (r.faculty_id === null || id(r.faculty_id)) &&
      (r.major_id === null || id(r.major_id)) &&
      (r.faculty_name === null || name(r.faculty_name)) &&
      (r.major_name === null || name(r.major_name)),
  );
  requireAdminContract(
    (r.faculty_id === null) === (r.major_id === null) &&
      (!r.is_complete ||
        (r.faculty_id !== null && r.faculty_name !== null && r.major_name !== null)),
  );
  return {
    revision: r.revision,
    user_id: r.user_id,
    faculty_id: r.faculty_id,
    faculty_name: r.faculty_name,
    major_id: r.major_id,
    major_name: r.major_name,
    is_complete: r.is_complete,
  };
}
export function parseStaffRouting(value: unknown): StaffRoutingProfile {
  const r = adminRecord(value);
  requireAdminContract(
    revision(r.revision) &&
      id(r.user_id) &&
      Array.isArray(r.memberships) &&
      Array.isArray(r.scopes),
  );
  const memberships = r.memberships.map((raw: unknown) => {
    const m = adminRecord(raw);
    requireAdminContract(
      id(m.faculty_id) &&
        name(m.faculty_name) &&
        typeof m.faculty_active === 'boolean' &&
        typeof m.is_active === 'boolean',
    );
    return {
      faculty_id: m.faculty_id,
      faculty_name: m.faculty_name,
      faculty_active: m.faculty_active,
      is_active: m.is_active,
    };
  });
  const scopes = r.scopes.map((raw: unknown) => {
    const s = adminRecord(raw);
    requireAdminContract(
      id(s.id) &&
        id(s.faculty_id) &&
        id(s.major_id) &&
        id(s.purpose_id) &&
        name(s.faculty_name) &&
        name(s.major_name) &&
        name(s.purpose_name) &&
        typeof s.is_active === 'boolean' &&
        typeof s.catalog_active === 'boolean' &&
        typeof s.is_accepting === 'boolean',
    );
    return {
      id: s.id,
      faculty_id: s.faculty_id,
      major_id: s.major_id,
      purpose_id: s.purpose_id,
      faculty_name: s.faculty_name,
      major_name: s.major_name,
      purpose_name: s.purpose_name,
      is_active: s.is_active,
      catalog_active: s.catalog_active,
      is_accepting: s.is_accepting,
    };
  });
  return { revision: r.revision, user_id: r.user_id, memberships, scopes };
}
