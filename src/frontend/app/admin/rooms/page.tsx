'use client';

import { useCallback, useState } from 'react';
import { useApi } from '@/features/api/api-provider';
import { useApiResource } from '@/features/api/use-api-resource';
import { errorMessage } from '@/services/api/errors';
import type { RoomItem } from '@/services/api/client';
import styles from '@/features/admin/admin-configuration.module.css';

export default function AdminRoomsPage() {
  const { services, session } = useApi();
  const user = session.status === 'authenticated' ? session.user : null;
  const expectedUserId = user?.id ?? '';
  const expectedSessionGeneration = user?.sessionGeneration ?? '';
  const load = useCallback(
    (signal: AbortSignal) =>
      services.listAdminRooms({ expectedUserId, expectedSessionGeneration, signal }),
    [services, expectedUserId, expectedSessionGeneration],
  );
  const { state, retry } = useApiResource('rooms', load);
  const [editing, setEditing] = useState<RoomItem | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const locked =
    busy || state.status !== 'success' || session.status !== 'authenticated' || session.verifying;
  function edit(room: RoomItem | null) {
    setEditing(room);
    setName(room?.name ?? '');
    setError('');
    setNotice('');
  }
  async function save(room: RoomItem | null, next: string | null) {
    if (locked) return;
    if (
      next === null &&
      !window.confirm(`Xóa phòng “${room?.name}” khỏi danh sách? Lịch sử hẹn vẫn được giữ nguyên.`)
    )
      return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await services.changeRoom(room, next, {
        expectedUserId,
        expectedSessionGeneration,
      });
      edit(null);
      setNotice(
        next === null
          ? `Đã xóa ${result.name}.`
          : room
            ? `Đã đổi tên thành ${result.name}.`
            : `Đã thêm ${result.name}.`,
      );
      retry();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={styles.page}>
      <header className={styles.heading}>
        <h1>Phòng tư vấn</h1>
        <button
          disabled={busy}
          onClick={() => {
            edit(null);
            retry();
          }}
        >
          Tải lại
        </button>
      </header>
      <p className={styles.notice}>
        Hệ thống tự phân phòng trống khi sinh viên đặt lịch. Cán bộ có thể đổi phòng và hệ thống sẽ
        thông báo cho sinh viên. Để đổi tên hoặc xóa phòng đang có lịch, hãy chuyển lịch sang phòng
        khác trước.
      </p>
      <form
        className={styles.panel}
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) void save(editing, name.trim());
        }}
      >
        <label>
          {editing ? `Đổi tên “${editing.name}”` : 'Tên phòng mới'}
          <input
            id="room-name"
            required
            maxLength={150}
            placeholder="Ví dụ Phòng B204"
            disabled={locked}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className={styles.actions}>
          <button
            className={styles.primary}
            disabled={locked || !name.trim() || name.trim() === editing?.name}
          >
            {busy ? 'Đang lưu…' : editing ? 'Lưu tên phòng' : 'Thêm phòng'}
          </button>
          {editing && (
            <button type="button" disabled={busy} onClick={() => edit(null)}>
              Hủy
            </button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
      </form>
      {state.status === 'loading' ? (
        <p role="status">Đang tải danh sách phòng…</p>
      ) : state.status === 'error' ? (
        <p role="alert">{state.message}</p>
      ) : (
        <>
          <h2>Danh sách phòng ({state.data.length})</h2>
          {!state.data.length && <p>Chưa có phòng. Nhập tên phòng đầu tiên ở trên.</p>}
          <ul className={styles.list}>
            {state.data.map((room) => (
              <li className={styles.panel} key={room.id}>
                <div className={styles.row}>
                  <strong>{room.name}</strong>
                  <div className={styles.actions}>
                    <button
                      disabled={locked}
                      aria-label={`Sửa ${room.name}`}
                      onClick={() => {
                        edit(room);
                        document.getElementById('room-name')?.focus();
                      }}
                    >
                      Sửa
                    </button>
                    <button
                      disabled={locked}
                      aria-label={`Xóa ${room.name}`}
                      onClick={() => void save(room, null)}
                    >
                      Xóa
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
