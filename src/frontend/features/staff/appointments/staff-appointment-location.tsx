'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useApi } from '@/features/api/api-provider';
import { errorMessage } from '@/services/api/errors';
import { editableAppointmentLocation } from '@/lib/appointment-location';
import type { StaffAppointmentDetail, StaffLocationBody } from '@/services/staff-contracts';
import booking from '@/features/booking/booking.module.css';
import styles from './staff-appointments.module.css';

export function StaffAppointmentLocation({
  appointment,
  onReload,
  onSaved,
}: {
  appointment: StaffAppointmentDetail;
  onReload: (signal?: AbortSignal) => Promise<StaffAppointmentDetail>;
  onSaved: () => void;
}) {
  const { session } = useApi();
  if (session.status !== 'authenticated' || session.user.role !== 'STAFF') return null;
  return (
    <LocationForm
      key={`${session.user.id}:${session.user.sessionGeneration}:${appointment.id}`}
      appointment={appointment}
      onReload={onReload}
      onSaved={onSaved}
      userId={session.user.id}
    />
  );
}

function LocationForm({
  appointment,
  onReload,
  onSaved,
  userId,
}: {
  appointment: StaffAppointmentDetail;
  onReload: (signal?: AbortSignal) => Promise<StaffAppointmentDetail>;
  onSaved: () => void;
  userId: string;
}) {
  const { services, session, staffChanges, proposalIntents } = useApi();
  const otherChange = useSyncExternalStore(
    staffChanges.subscribe,
    () => staffChanges.get(userId, appointment.id),
    () => null,
  );
  const proposalChange = useSyncExternalStore(
    proposalIntents.subscribe,
    () => proposalIntents.get(userId, 'STAFF', appointment.id),
    () => null,
  );
  const [base, setBase] = useState<{ location: string | null; version: number } | null>(null);
  const [rooms, setRooms] = useState<string[]>([]);
  const roomList = useId();
  const [location, setLocation] = useState('');
  const [busy, setBusy] = useState(false);
  const [checkRequired, setCheckRequired] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (base) input.current?.focus();
  }, [base]);
  const locked =
    busy ||
    Boolean(otherChange) ||
    Boolean(proposalChange) ||
    session.status !== 'authenticated' ||
    session.verifying;
  const editable = ['UPCOMING', 'CHANGE_PENDING'].includes(appointment.status);

  async function open() {
    if (locked) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const latest = await onReload(controller.signal);
      controller.signal.throwIfAborted();
      const history = await services.proposalHistory(appointment.id, 1, {
        expectedUserId: userId,
        expectedRole: 'STAFF',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const catalog = await services.listStaffRooms({
        expectedUserId: userId,
        expectedRole: 'STAFF',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setRooms(catalog.map((room) => room.name));
      setLocation(editableAppointmentLocation(latest.location) ?? '');
      setBase({ location: latest.location, version: history.context.proposalVersion });
      setCheckRequired(false);
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (locked || !base || !location.trim()) return;
    const controller = new AbortController();
    active.current = controller;
    const body: StaffLocationBody = Object.freeze({
      location,
      expected_location: base.location,
      expected_proposal_version: base.version,
    });
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await services.updateStaffLocation(appointment.id, body, {
        expectedUserId: userId,
        signal: controller.signal,
      });
      controller.signal.throwIfAborted();
      await onReload(controller.signal);
      if (controller.signal.aborted) return;
      setBase(null);
      setCheckRequired(false);
      setMessage(
        location === base.location
          ? 'Phòng tư vấn không thay đổi.'
          : 'Đã lưu phòng và thông báo cho sinh viên.',
      );
      onSaved();
    } catch (cause) {
      if (controller.signal.aborted) return;
      setBase(null);
      setCheckRequired(true);
      setError(errorMessage(cause));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  if (!editable && !checkRequired && !message) return null;
  return (
    <section className={styles.location} aria-label="Cập nhật phòng tư vấn">
      {message && <p role="status">{message}</p>}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {checkRequired && <p>Hãy kiểm tra phòng hiện tại trước khi gửi thay đổi tiếp theo.</p>}
      {base ? (
        <form onSubmit={save} aria-label="Lưu phòng tư vấn" aria-busy={busy}>
          <label>
            Phòng tư vấn
            <input
              ref={input}
              list={roomList}
              placeholder="Chọn phòng hoặc nhập tên phòng khác"
              required
              maxLength={500}
              value={location}
              disabled={locked}
              onChange={(event) => setLocation(event.target.value)}
            />
          </label>
          <datalist id={roomList}>
            {rooms.map((room) => (
              <option key={room} value={room} />
            ))}
          </datalist>
          <div className={styles.actions}>
            <button
              type="submit"
              className={booking.primaryButton}
              disabled={locked || !location.trim()}
            >
              {busy ? 'Đang lưu phòng…' : 'Lưu phòng và thông báo'}
            </button>
            <button
              type="button"
              className={booking.secondaryButton}
              disabled={busy}
              onClick={() => setBase(null)}
            >
              Đóng
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          className={booking.secondaryButton}
          disabled={locked}
          onClick={() => void open()}
        >
          {busy ? 'Đang tải phòng…' : checkRequired ? 'Kiểm tra lại phòng' : 'Cập nhật phòng'}
        </button>
      )}
    </section>
  );
}
