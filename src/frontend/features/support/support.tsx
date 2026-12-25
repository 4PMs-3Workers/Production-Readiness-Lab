'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { supportSlot } from './support-storage';
import { useApi } from '@/features/api/api-provider';
import { useApiResource } from '@/features/api/use-api-resource';
import { ApiFeedback } from '@/features/api/api-feedback';
import { parseSupportSlots } from '@/services/support-slots';
import { ApiError, errorMessage } from '@/services/api/errors';
import {
  states,
  type Detail,
  type Slice,
  type Summary,
  type Choice,
  type Decision,
  type Command,
} from '@/services/support-contracts';
import type { SessionUser } from '@/types/api';
import {
  useAppointmentTimezone,
  UTC_TIMEZONE_FALLBACK_MESSAGE,
} from '@/features/api/use-appointment-timezone';
import { formatBusinessTime, formatBusinessDateTime } from '@/lib/business-time';
import css from './support.module.css';

type Props = { user: SessionUser; root: string };
// The API applies NFC and code-point limits. Native maxlength would truncate valid text by UTF-16 units.
const prompt = 'Đề nghị chưa phải lịch hẹn. Giờ chỉ được giữ khi đặt thành công.';
export function Support() {
  const { session, revision } = useApi();
  const { id } = useParams<{ id?: string }>();
  if (session.status !== 'authenticated') return <p role="status">Đang kiểm tra phiên…</p>;
  const user = session.user;
  return (
    <>
      {session.verifying && <p role="status">Đang kiểm tra phiên…</p>}
      <section
        className={css.panel}
        key={[user.id, user.role, user.sessionGeneration, revision, id].join(':')}
        hidden={session.verifying}
        inert={session.verifying}
      >
        <SupportSession initialUser={user} id={id} />
      </section>
    </>
  );
}

function SupportSession({ initialUser, id }: { initialUser: SessionUser; id?: string }) {
  // Retain one identity object while focus verification confirms the same session.
  // Resource callbacks then preserve drafts and uncertain intents until identity changes.
  const [user] = useState(initialUser);
  const root =
    user.role === 'ADMIN'
      ? '/admin/support-requests'
      : user.role === 'STAFF'
        ? '/staff/me/support-requests'
        : '/support-requests';
  return id ? <DetailView user={user} root={root} id={id} /> : <List user={user} root={root} />;
}

function useData<T>(user: SessionUser, path: string) {
  const { services } = useApi();
  return useApiResource(
    path,
    useCallback(
      (signal: AbortSignal) => services.supportRead<T>(user, path, signal),
      [services, user, path],
    ),
  );
}

function Loaded<T>({
  resource,
  children,
}: {
  resource: ReturnType<typeof useApiResource<T>>;
  children: (value: T) => ReactNode;
}) {
  const { state, retry } = resource;
  if (state.status === 'loading') return <p role="status">Đang tải…</p>;
  if (state.status === 'error') return <ApiFeedback message={state.message} retry={retry} />;
  return <>{children(state.data)}</>;
}

function requestGate() {
  let current: AbortController | null = null;
  return {
    start() {
      if (current) return null;
      current = new AbortController();
      return current;
    },
    clear() {
      current = null;
    },
    cancel() {
      current?.abort();
      current = null;
    },
  };
}

type Send = (action: string, fields: Record<string, string>) => void;
function Commands({
  user,
  root,
  row,
  reload,
  children,
}: Props & {
  row?: Detail;
  reload?: () => void;
  children: (send: Send, stale: boolean) => ReactNode;
}) {
  const router = useRouter();
  const { services } = useApi();
  const [active] = useState(requestGate);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState<Command | null>(null);
  // Only a create has no existing resource/version to reconcile after navigation.
  const slot = row ? null : supportSlot(user);
  const [initial] = useState(() => {
    try {
      return { key: slot ? sessionStorage.getItem(slot) : null, error: '' };
    } catch {
      return {
        key: null,
        error:
          'Không thể đọc mã gửi. Hãy kiểm tra quyền lưu trữ, tải lại trang và xem danh sách đề nghị trước khi gửi lại.',
      };
    }
  });
  const [pending, setPending] = useState(initial.key);
  const [error, setError] = useState(initial.error);
  const [stale, setStale] = useState(false);
  useEffect(() => () => active.cancel(), [active]);
  function forget(key: string) {
    if (!slot) return;
    try {
      if (sessionStorage.getItem(slot) === key) sessionStorage.removeItem(slot);
      setPending(null);
    } catch {
      setError('Không thể xóa mã gửi. Hãy kiểm tra danh sách đề nghị và quyền lưu trữ.');
    }
  }
  async function run(command: Command) {
    const controller = active.start();
    if (!controller) return;
    setBusy(true);
    setError('');
    if (slot) {
      try {
        const stored = sessionStorage.getItem(slot);
        if (stored !== null && stored !== command.key) throw new Error();
        sessionStorage.setItem(slot, command.key);
      } catch {
        active.clear();
        setBusy(false);
        setError('Chưa gửi. Hãy kiểm tra quyền lưu trữ của trình duyệt và tải lại trang.');
        return;
      }
    }
    let navigating = false;
    try {
      const receipt = await services.supportWrite(
        user,
        command.path,
        command.body,
        command.key,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      forget(command.key);
      setUncertain(null);
      if (row) reload?.();
      else {
        navigating = true;
        router.push(root + '/' + receipt.id);
        return;
      }
    } catch (e) {
      if (controller.signal.aborted) return;
      if (
        !(e instanceof ApiError) ||
        e.status === 0 ||
        e.status >= 500 ||
        e.status === 408 ||
        (uncertain && e.status === 429)
      ) {
        setUncertain(command);
        setError('Chưa xác nhận kết quả. Thử lại cùng yêu cầu để tránh tạo bản ghi trùng.');
      } else {
        if (!pending && !uncertain) forget(command.key);
        else if (slot) setPending(command.key);
        setUncertain(null);
        setStale(
          ['STALE_VERSION', 'INVALID_STATE', 'STAFF_NOT_ELIGIBLE'].includes(e.code) ||
            (command.path.endsWith('/book') &&
              ['VALIDATION_ERROR', 'BOOKING_CONFLICT'].includes(e.code)),
        );
        setError(errorMessage(e));
      }
    } finally {
      if (!controller.signal.aborted) {
        active.clear();
        if (!navigating) setBusy(false);
      }
    }
  }
  const send: Send = (action, fields) => {
    if (!uncertain && !busy && !stale)
      void run({
        key: pending ?? crypto.randomUUID(),
        path: row ? root + '/' + row.id + '/' + action : root,
        body: row ? { ...fields, expected_version: row.version } : fields,
      });
  };
  return (
    <>
      {error && (
        <ApiFeedback
          message={error}
          retry={stale ? reload : uncertain && !busy ? () => void run(uncertain) : undefined}
          retryLabel={stale ? 'Tải lại và xem xét' : 'Thử lại'}
        />
      )}
      {busy && <p role="status">Đang lưu…</p>}
      {pending && !uncertain && !busy && (
        <div role="status">
          <p>
            Lần gửi trước chưa rõ kết quả. Kiểm tra danh sách đề nghị bên dưới hoặc nhập lại đúng
            nội dung để gửi với cùng mã.
          </p>
          <button
            type="button"
            onClick={() => {
              setError('');
              forget(pending);
            }}
          >
            Đã kiểm tra danh sách, bắt đầu đề nghị mới
          </button>
        </div>
      )}
      <fieldset disabled={busy || !!uncertain || stale}>{children(send, stale)}</fieldset>
    </>
  );
}

function Submit({ user, root }: Props) {
  const { services } = useApi();
  const profile = useApiResource(
    user.id,
    useCallback(
      (signal: AbortSignal) => services.myStudentRouting(user, { signal }),
      [services, user],
    ),
  );
  return (
    <details className={css.box}>
      <summary>Gửi đề nghị hỗ trợ</summary>
      <p>{prompt}</p>
      <Loaded resource={profile}>
        {(p) =>
          p.is_complete ? (
            <Commands root={root} user={user}>
              {(send) => (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const data = new FormData(e.currentTarget);
                    send('submit', {
                      title: String(data.get('title')),
                      description: String(data.get('description')),
                    });
                  }}
                >
                  <p>
                    {user.displayName} · {p.faculty_name} · {p.major_name}
                  </p>
                  <label>
                    Tiêu đề
                    <input name="title" required aria-description="Tối đa 120 ký tự." />
                  </label>
                  <label>
                    Mô tả ngắn
                    <textarea name="description" required aria-description="Tối đa 2000 ký tự." />
                  </label>
                  <button>Gửi đề nghị</button>
                </form>
              )}
            </Commands>
          ) : (
            <p role="alert">
              Vui lòng liên hệ quản trị viên để cập nhật khoa và ngành trước khi gửi đề nghị.
            </p>
          )
        }
      </Loaded>
    </details>
  );
}

function Filters({ user, change }: { user: SessionUser; change: (f: string, m: string) => void }) {
  const { services } = useApi();
  const [faculty, setFaculty] = useState('');
  const resource = useApiResource(
    user.id,
    useCallback(
      async (signal: AbortSignal) => {
        const read = async (kind: 'faculties' | 'majors') => {
          const items = [];
          for (let page = 1; ; page++) {
            const data = await services.listAdminRouting(kind, page, {
              expectedUserId: user.id,
              expectedSessionGeneration: user.sessionGeneration,
              signal,
            });
            items.push(...data.items);
            if (!data.items.length || items.length >= data.total) return items;
          }
        };
        return { faculties: await read('faculties'), majors: await read('majors') };
      },
      [services, user],
    ),
  );
  return (
    <Loaded resource={resource}>
      {(data) => (
        <>
          <label>
            Khoa
            <select
              value={faculty}
              onChange={(e) => {
                setFaculty(e.target.value);
                change(e.target.value, '');
              }}
            >
              <option value="">Tất cả khoa</option>
              {data.faculties.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Ngành
            <select key={faculty} onChange={(e) => change(faculty, e.target.value)}>
              <option value="">Tất cả ngành</option>
              {data.majors
                .filter((m) => !faculty || m.faculty_id === faculty)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </label>
        </>
      )}
    </Loaded>
  );
}

function List({ user, root }: Props) {
  const [filters, setFilters] = useState({ state: '', faculty_id: '', major_id: '' });
  const [pages, setPages] = useState(['']);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, cursor: pages.at(-1) }))
    if (value) params.set(key, value);
  const resource = useData<Slice<Summary>>(user, root + '?' + params);
  return (
    <>
      <h1>{user.role === 'ADMIN' ? 'Tiếp nhận đề nghị' : 'Đề nghị hỗ trợ của tôi'}</h1>
      {user.role === 'STUDENT' && <Submit user={user} root={root} />}
      <div className={css.filters}>
        <label>
          Trạng thái
          <select
            onChange={(e) => {
              setPages(['']);
              setFilters({ ...filters, state: e.target.value });
            }}
          >
            <option value="">Tất cả trạng thái</option>
            {Object.entries(states).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {user.role === 'ADMIN' && (
          <Filters
            user={user}
            change={(faculty_id, major_id) => {
              setPages(['']);
              setFilters({ ...filters, faculty_id, major_id });
            }}
          />
        )}
        <button
          type="button"
          onClick={() => {
            setPages(['']);
            resource.retry();
          }}
        >
          Làm mới
        </button>
      </div>
      <Loaded resource={resource}>
        {(data) => (
          <>
            {!data.items.length && <p role="status">Không có đề nghị phù hợp.</p>}
            {data.items.map((row) => (
              <Link key={row.id} className={css.card} href={root + '/' + row.id}>
                <strong>{row.title}</strong>
                <span>{states[row.state]}</span>
                <small>
                  {row.faculty_name} · {row.major_name}
                </small>
                {row.needs_review && <strong>Phân công cần xem lại</strong>}
              </Link>
            ))}
            <div className={css.filters}>
              {pages.length > 1 && (
                <button onClick={() => setPages(pages.slice(0, -1))}>Trang trước</button>
              )}
              {data.next_cursor && (
                <button onClick={() => setPages([...pages, data.next_cursor!])}>Trang sau</button>
              )}
            </div>
          </>
        )}
      </Loaded>
    </>
  );
}

function TextAction({
  send,
  action,
  label,
  field,
}: {
  send: Send;
  action: string;
  label: string;
  field: string;
}) {
  return (
    <details className={css.box}>
      <summary>{label}</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(action, { [field]: String(new FormData(e.currentTarget).get(field)) });
        }}
      >
        <label>
          {field === 'reason'
            ? 'Lý do'
            : field === 'question'
              ? 'Thông tin cần bổ sung'
              : 'Thông tin bổ sung'}
          <textarea
            name={field}
            aria-description={`Tối đa ${field === 'supplement' ? 2000 : 500} ký tự.`}
            required
          />
        </label>
        <button>{label}</button>
      </form>
    </details>
  );
}

function Candidates({
  user,
  path,
  send,
  purpose,
}: {
  user: SessionUser;
  path: string;
  send: Send;
  purpose: string;
}) {
  const [cursor, setCursor] = useState('');
  const results = useRef<HTMLDivElement>(null);
  function changePage(next: string) {
    // The triggering button can disappear. Keep Tab inside the refreshed results.
    results.current?.focus();
    setCursor(next);
  }
  const resource = useData<Slice<Choice>>(
    user,
    path +
      '/candidates?purpose_id=' +
      purpose +
      (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
  );
  return (
    <div ref={results} role="group" aria-label="Danh sách người tư vấn" tabIndex={-1}>
      <Loaded resource={resource}>
        {(data) =>
          data.items.length ? (
            <form
              key={cursor}
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const staffId = f.get('staff');
                const advisor = data.items.find((item) => item.id === staffId);
                if (!advisor) {
                  results.current?.focus();
                  resource.retry();
                  return;
                }
                send('classify', {
                  purpose_id: purpose,
                  staff_id: advisor.id,
                  guidance: String(f.get('guidance')),
                });
              }}
            >
              <label>
                Người tư vấn
                <select name="staff" required defaultValue="">
                  <option value="">Chọn người tư vấn</option>
                  {data.items.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              {data.next_cursor && (
                <button type="button" onClick={() => changePage(data.next_cursor!)}>
                  Xem thêm người tư vấn
                </button>
              )}
              <label>
                Lý do và hướng dẫn
                <textarea required name="guidance" aria-description="Tối đa 500 ký tự." />
              </label>
              <button>Lưu phân loại</button>
            </form>
          ) : (
            <p role="status">
              {cursor
                ? 'Không còn người tư vấn trên trang này. Hãy quay về đầu danh sách để xem lại.'
                : 'Không có người tư vấn phù hợp. Kiểm tra hồ sơ và phân công trước khi tiếp tục.'}
            </p>
          )
        }
      </Loaded>
      {cursor && (
        <button type="button" onClick={() => changePage('')}>
          Về đầu danh sách
        </button>
      )}
    </div>
  );
}

function Classify({ user, path, send }: { user: SessionUser; path: string; send: Send }) {
  const { services } = useApi();
  const [purpose, setPurpose] = useState('');
  const resource = useApiResource(
    user.id,
    useCallback(
      async (signal: AbortSignal) => {
        const all = [];
        for (let page = 1; ; page++) {
          const data = await services.listAdminPurposes(
            { page, isActive: true },
            { expectedUserId: user.id, expectedSessionGeneration: user.sessionGeneration, signal },
          );
          all.push(...data.items);
          if (!data.items.length || all.length >= data.total)
            return all.filter((p) => p.code !== 'OTHER');
        }
      },
      [user, services],
    ),
  );
  return (
    <section className={css.box}>
      <h2>Phân loại đề nghị</h2>
      <Loaded resource={resource}>
        {(data) => (
          <label>
            Nhu cầu
            <select value={purpose} onChange={(e) => setPurpose(e.target.value)}>
              <option value="">Chọn nhu cầu</option>
              {data.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </Loaded>
      {purpose && (
        <Candidates key={purpose} user={user} path={path} send={send} purpose={purpose} />
      )}
    </section>
  );
}

function Booking({
  row,
  user,
  path,
  send,
  onAssignmentConflict,
}: {
  row: Detail;
  user: SessionUser;
  path: string;
  send: Send;
  onAssignmentConflict: () => void;
}) {
  const [day, setDay] = useState('');
  return (
    <details className={css.box}>
      <summary>Chọn giờ tư vấn</summary>
      <p>{prompt}</p>
      <label>
        Ngày tư vấn
        <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
      </label>
      {day && (
        <ChooseTime
          key={day}
          user={user}
          url={path + '/slots?expected_version=' + row.version + '&date=' + day}
          send={send}
          onAssignmentConflict={onAssignmentConflict}
        />
      )}
    </details>
  );
}
function ChooseTime({
  user,
  url,
  send,
  onAssignmentConflict,
}: {
  user: SessionUser;
  url: string;
  send: Send;
  onAssignmentConflict: () => void;
}) {
  const { services } = useApi();
  const load = useCallback(
    async (signal: AbortSignal) =>
      parseSupportSlots(
        await services.supportRead<unknown>(user, url, signal),
        new URL(url, 'http://local').searchParams.get('date') ?? '',
      ),
    [services, user, url],
  );
  const resource = useApiResource(url, load);
  const conflictHandled = useRef(false);
  const assignmentConflict =
    resource.state.status === 'error' &&
    resource.state.error instanceof ApiError &&
    resource.state.error.status === 409 &&
    ['STALE_VERSION', 'INVALID_STATE'].includes(resource.state.error.code);
  useEffect(() => {
    if (assignmentConflict && !conflictHandled.current) {
      conflictHandled.current = true;
      onAssignmentConflict();
    }
  }, [assignmentConflict, onAssignmentConflict]);
  if (assignmentConflict) return <p role="status">Đang tải phân công hiện tại…</p>;
  return (
    <Loaded resource={resource}>
      {(data) =>
        data.slots.length ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const description = String(f.get('description') ?? '')
                .normalize('NFC')
                .trim();
              const input = e.currentTarget.querySelector<HTMLTextAreaElement>('textarea');
              if (
                data.requires_free_text &&
                (!description || Array.from(description).length > 2000)
              ) {
                input?.setCustomValidity('Nhập nội dung từ 1 đến 2000 ký tự.');
                input?.reportValidity();
                return;
              }
              send('book', {
                starts_at: String(f.get('slot')),
                ...(data.requires_free_text ? { description } : {}),
              });
            }}
          >
            <p>Thời lượng tư vấn: {data.duration_minutes} phút</p>
            <label>
              Giờ trống ({data.timezone})
              <select required name="slot" defaultValue="">
                <option value="">Chọn giờ</option>
                {data.slots.map((slot) => (
                  <option key={slot.starts_at} value={slot.starts_at}>
                    {formatBusinessTime(slot.starts_at, data.timezone)} –{' '}
                    {formatBusinessTime(slot.ends_at, data.timezone)}
                  </option>
                ))}
              </select>
            </label>
            {data.requires_free_text && (
              <label>
                Nội dung gửi người tư vấn
                <textarea
                  required
                  name="description"
                  aria-description="Tối đa 2000 ký tự."
                  onInput={(event) => event.currentTarget.setCustomValidity('')}
                />
              </label>
            )}
            <p>
              Hệ thống sẽ tự phân phòng nếu còn phòng trống. Nếu hết phòng, cán bộ sẽ thông báo sau.
            </p>
            <button>Xác nhận đặt lịch</button>
          </form>
        ) : (
          <p role="status">Không còn giờ trống. Hãy chọn ngày khác.</p>
        )
      }
    </Loaded>
  );
}

function Timeline({
  user,
  path,
  initial,
}: {
  user: SessionUser;
  path: string;
  initial: Decision[];
}) {
  const [older, setOlder] = useState<Decision[]>([]);
  const { state: zone } = useAppointmentTimezone(user.id);
  const rows = [...initial, ...older];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { services } = useApi();
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function more() {
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    try {
      const data = await services.supportRead<Decision[]>(
        user,
        path + '/history?before_version=' + rows.at(-1)?.version,
        abort.signal,
      );
      if (!abort.signal.aborted) setOlder([...older, ...data]);
    } catch (e) {
      if (!abort.signal.aborted) setError(errorMessage(e));
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  return (
    <>
      <h2>Lịch sử xử lý</h2>
      {(zone.status === 'error' || zone.status === 'fallback') && (
        <p role="status">{UTC_TIMEZONE_FALLBACK_MESSAGE}</p>
      )}
      <ol>
        {rows.map((d) => (
          <li key={d.version}>
            <strong>{states[d.state]}</strong> ·{' '}
            {formatBusinessDateTime(d.created_at, zone.timezone)} ({zone.timezone}){' '}
            {d.message && <p>{d.message}</p>}
          </li>
        ))}
      </ol>
      {error && <p role="alert">{error}</p>}
      {(rows.at(-1)?.version ?? 0) > 1 && (
        <button disabled={busy} onClick={more}>
          Xem thêm lịch sử
        </button>
      )}
    </>
  );
}

function DetailView({ user, root, id }: Props & { id: string }) {
  const path = root + '/' + encodeURIComponent(id);
  const resource = useData<Detail>(user, path);
  const [assignmentReviewPending, setAssignmentReviewPending] = useState(false);
  function refreshAssignment() {
    setAssignmentReviewPending(true);
    resource.retry();
  }
  return (
    <>
      {user.role !== 'STAFF' && <Link href={root}>Về danh sách đề nghị</Link>}
      <Loaded resource={resource}>
        {(row) => {
          if (user.role === 'STAFF')
            return (
              <>
                <h1>Đề nghị hỗ trợ</h1>
                <p>Mã đề nghị {row.id}</p>
                <p>
                  {states[row.state]} · Mã nhu cầu {row.purpose_id}
                </p>
              </>
            );
          const admin = user.role === 'ADMIN';
          const waiting = row.state === 'AWAITING_CLASSIFICATION';
          const info = row.state === 'AWAITING_INFORMATION';
          const ready = row.state === 'CLASSIFIED';
          return (
            <article key={row.version}>
              <h1>{row.title}</h1>
              <strong>{states[row.state]}</strong>
              <p>Mã đề nghị {row.id}</p>
              <p>
                {row.owner_name && row.owner_name + ' · '}
                {row.faculty_name} · {row.major_name} (lúc gửi)
              </p>
              {admin && (
                <p>
                  Hồ sơ hiện tại ·{' '}
                  {row.current_profile
                    ? row.current_profile.faculty_name + ' · ' + row.current_profile.major_name
                    : 'Chưa đầy đủ'}
                </p>
              )}
              <p>{row.description}</p>
              {row.question && <p>Yêu cầu bổ sung · {row.question}</p>}
              {row.staff_name && (
                <p>
                  {row.purpose_name} · {row.staff_name}
                  {(admin || !ready || row.needs_review) && <> · {row.duration_minutes} phút</>}
                </p>
              )}
              {row.guidance && <p>{row.guidance}</p>}
              {row.needs_review && (
                <p role="alert">Phân công không còn phù hợp. Quản trị viên cần phân loại lại.</p>
              )}
              {assignmentReviewPending && (
                <p role="status">
                  Phân công đã thay đổi. Hãy xem thông tin mới trước khi tiếp tục.
                </p>
              )}
              {row.close_reason && <p>Lý do đóng · {row.close_reason}</p>}
              {row.appointment_id && (
                <Link href={'/appointments/' + row.appointment_id}>Xem lịch hẹn</Link>
              )}
              {(waiting || info || ready) && (
                <Commands user={user} root={root} row={row} reload={resource.retry}>
                  {(send, stale) => (
                    <>
                      {admin && waiting && (
                        <TextAction
                          action="request-information"
                          field="question"
                          label="Yêu cầu bổ sung"
                          send={send}
                        />
                      )}
                      {admin && !info && !stale && <Classify path={path} user={user} send={send} />}
                      {!admin && info && (
                        <TextAction
                          action="resubmit"
                          field="supplement"
                          label="Bổ sung và gửi lại"
                          send={send}
                        />
                      )}
                      {!admin &&
                        ready &&
                        !row.needs_review &&
                        (assignmentReviewPending ? (
                          <button type="button" onClick={() => setAssignmentReviewPending(false)}>
                            Đã xem, chọn lại giờ
                          </button>
                        ) : (
                          <Booking
                            row={row}
                            user={user}
                            path={path}
                            send={send}
                            onAssignmentConflict={refreshAssignment}
                          />
                        ))}
                      <TextAction
                        action={admin ? 'close' : 'withdraw'}
                        field="reason"
                        label={admin ? 'Đóng đề nghị' : 'Rút đề nghị'}
                        send={send}
                      />
                    </>
                  )}
                </Commands>
              )}
              <Timeline user={user} path={path} initial={row.history} />
            </article>
          );
        }}
      </Loaded>
    </>
  );
}
