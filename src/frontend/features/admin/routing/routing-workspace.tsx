'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useApi } from '@/features/api/api-provider';
import { useApiResource } from '@/features/api/use-api-resource';
import { ApiError, errorMessage } from '@/services/api/errors';
import type { AdminAccessOptions } from '@/services/admin-contracts';
import type { AdminPurpose } from '@/services/admin-catalog-contracts';
import type { RoutingCatalogItem, RoutingWriteBody } from '@/services/routing-contracts';
import { RoutingCatalog } from './routing-catalog';
import { RoutingAssignments } from './routing-assignments';
import styles from '../admin-configuration.module.css';

interface Workspace {
  faculties: readonly RoutingCatalogItem[];
  majors: readonly RoutingCatalogItem[];
  purposes: readonly AdminPurpose[];
  revision: number;
  refresh: number;
  locked: boolean;
  catalogKind: 'faculties' | 'majors';
  setCatalogKind: (kind: 'faculties' | 'majors') => void;
  assignmentRole: 'STUDENT' | 'STAFF';
  setAssignmentRole: (role: 'STUDENT' | 'STAFF') => void;
  selectedAccount: { id: string; name: string } | null;
  setSelectedAccount: (account: { id: string; name: string } | null) => void;
  options: AdminAccessOptions;
  save: (
    kind: 'faculties' | 'majors' | 'students' | 'staff',
    id: string,
    body: RoutingWriteBody,
  ) => Promise<void>;
}
const Context = createContext<Workspace | null>(null);
export function useRoutingWorkspace() {
  const value = useContext(Context);
  if (!value) throw new Error('Routing workspace required');
  return value;
}

export function AdminRouting() {
  const { services, session } = useApi();
  const [refresh, setRefresh] = useState(0);
  const [tab, setTab] = useState('catalog');
  const [catalogKind, setCatalogKind] = useState<'faculties' | 'majors'>('faculties');
  const [assignmentRole, setAssignmentRole] = useState<'STUDENT' | 'STAFF'>('STUDENT');
  const [selectedAccount, setSelectedAccount] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [notice, setNotice] = useState('');
  const [failed, setFailed] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const userId = session.status === 'authenticated' ? session.user.id : '';
  const generation = session.status === 'authenticated' ? session.user.sessionGeneration : '';
  const load = useCallback(
    async (signal: AbortSignal) => {
      const options = { expectedUserId: userId, expectedSessionGeneration: generation, signal };
      let revision: number | undefined;
      const collect = async (kind: 'faculties' | 'majors') => {
        const items: RoutingCatalogItem[] = [];
        for (let page = 1; page <= 100; page++) {
          const result = await services.listAdminRouting(kind, page, options);
          if (revision !== undefined && revision !== result.revision)
            throw new ApiError('ROUTING_VERSION_CONFLICT', 409);
          revision = result.revision;
          items.push(...result.items);
          if (page * result.page_size >= result.total) return items;
        }
        throw new ApiError('SERVICE_UNAVAILABLE');
      };
      const faculties = await collect('faculties');
      const majors = await collect('majors');
      const purposes: AdminPurpose[] = [];
      for (let page = 1; page <= 100; page++) {
        const result = await services.listAdminPurposes({ page, pageSize: 100 }, options);
        purposes.push(...result.items);
        if (page * result.pageSize >= result.total)
          return { faculties, majors, purposes, revision: revision! };
      }
      throw new ApiError('SERVICE_UNAVAILABLE');
    },
    [services, userId, generation],
  );
  const { state, retry } = useApiResource(`routing:${refresh}`, load);
  const locked =
    busy || blocked || session.status !== 'authenticated' || Boolean(session.verifying);
  async function save(
    kind: 'faculties' | 'majors' | 'students' | 'staff',
    id: string,
    body: RoutingWriteBody,
  ) {
    if (active.current || locked) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setFailed(false);
    setNotice('Đang lưu phân công…');
    try {
      await services.putAdminRouting(kind, id, body, {
        expectedUserId: userId,
        expectedSessionGeneration: generation,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setNotice('Đã lưu. Các lịch hiện có được giữ nguyên.');
        setRefresh((v) => v + 1);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setFailed(true);
        setNotice(errorMessage(error));
        setBlocked(
          error instanceof ApiError &&
            (error.unknownOutcome || error.code === 'ROUTING_VERSION_CONFLICT'),
        );
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      if (active.current === controller) active.current = null;
    }
  }
  function reload() {
    if (busy) return;
    setBlocked(false);
    setFailed(false);
    setNotice('Đang tải bản hiện tại. Kiểm tra lại thông tin trước khi lưu.');
    setRefresh((v) => v + 1);
    retry();
  }
  return (
    <div className={styles.page}>
      <header className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>QUẢN TRỊ PHÂN CÔNG</p>
          <h1>Khoa và phân công tư vấn</h1>
        </div>
        <button type="button" disabled={busy} onClick={reload}>
          Tải bản hiện tại
        </button>
      </header>
      <p className={styles.notice}>
        Sinh viên cần cùng khoa, đúng ngành/chuyên môn và nhu cầu được phân công. Nhân viên có thể
        thuộc nhiều khoa. Thay đổi ở đây áp dụng cho quyết định tư vấn mới; lịch hiện có được giữ
        nguyên.
      </p>
      {notice && <p role={failed ? 'alert' : 'status'}>{notice}</p>}
      {blocked && (
        <p role="alert">
          Chưa thể tiếp tục lưu. Tải bản hiện tại để đối chiếu kết quả, sau đó xem xét lại thay đổi.
        </p>
      )}
      {state.status === 'loading' ? (
        <p role="status">Đang tải khoa và ngành…</p>
      ) : state.status === 'error' ? (
        <div role="alert">
          <p>{state.message}</p>
          <button type="button" onClick={retry}>
            Thử lại
          </button>
        </div>
      ) : (
        <Context.Provider
          value={{
            ...state.data,
            catalogKind,
            setCatalogKind,
            assignmentRole,
            setAssignmentRole,
            selectedAccount,
            setSelectedAccount,
            refresh,
            options: { expectedUserId: userId, expectedSessionGeneration: generation },
            locked,
            save,
          }}
        >
          <nav className={styles.actions} aria-label="Nội dung phân công">
            <button
              type="button"
              aria-pressed={tab === 'catalog'}
              disabled={busy}
              onClick={() => setTab('catalog')}
            >
              Danh mục khoa/ngành
            </button>
            <button
              type="button"
              aria-pressed={tab === 'assignments'}
              disabled={busy}
              onClick={() => setTab('assignments')}
            >
              Phân công tài khoản
            </button>
          </nav>
          {tab === 'catalog' ? (
            <RoutingCatalog key={state.data.revision} />
          ) : (
            <RoutingAssignments />
          )}
        </Context.Provider>
      )}
    </div>
  );
}
