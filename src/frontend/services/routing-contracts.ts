export interface RoutingCatalogItem {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly is_active: boolean;
  readonly faculty_id: string | null;
}
export interface RoutingCatalogPage {
  readonly revision: number;
  readonly items: readonly RoutingCatalogItem[];
  readonly page: number;
  readonly page_size: number;
  readonly total: number;
}
export interface MembershipInput {
  readonly faculty_id: string;
  readonly is_active: boolean;
}
export interface ScopeInput extends MembershipInput {
  readonly major_id: string;
  readonly purpose_id: string;
}
export interface ManagedMembership extends MembershipInput {
  readonly faculty_name: string;
  readonly faculty_active: boolean;
}
export interface ManagedScope extends ScopeInput {
  readonly id: string;
  readonly faculty_name: string;
  readonly major_name: string;
  readonly purpose_name: string;
  readonly catalog_active: boolean;
  readonly is_accepting: boolean;
}
export interface StaffRoutingProfile {
  readonly revision: number;
  readonly user_id: string;
  readonly memberships: readonly ManagedMembership[];
  readonly scopes: readonly ManagedScope[];
}
export interface StudentRoutingProfile {
  readonly revision: number;
  readonly user_id: string;
  readonly faculty_id: string | null;
  readonly faculty_name: string | null;
  readonly major_id: string | null;
  readonly major_name: string | null;
  readonly is_complete: boolean;
}
export type RoutingWriteBody =
  | {
      readonly expected_revision: number;
      readonly code: string;
      readonly name: string;
      readonly is_active: boolean;
      readonly faculty_id?: string;
    }
  | {
      readonly expected_revision: number;
      readonly faculty_id: string | null;
      readonly major_id: string | null;
    }
  | {
      readonly expected_revision: number;
      readonly memberships: readonly MembershipInput[];
      readonly scopes: readonly ScopeInput[];
    };
