'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useApi } from '@/features/api/api-provider';
import { ApiFeedback } from '@/features/api/api-feedback';
import { ApiError, errorMessage } from '@/services/api/errors';
import styles from './password-change.module.css';

export function PasswordChange() {
  const { session } = useApi();
  if (
    session.status !== 'authenticated' ||
    session.verifying ||
    !['STUDENT', 'STAFF'].includes(session.user.role)
  )
    return null;
  return <PasswordChangeForm key={`${session.user.id}:${session.user.sessionGeneration}`} />;
}

function PasswordChangeForm() {
  const { changePassword } = useApi();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || uncertain) return;
    if (Array.from(next).length < 12 || Array.from(next).length > 1024 || !next.trim()) {
      setError('Mật khẩu mới cần từ 12 đến 1024 ký tự và không chỉ gồm khoảng trắng.');
      return;
    }
    if (next === current) {
      setError('Mật khẩu mới phải khác mật khẩu hiện tại.');
      return;
    }
    if (next !== confirmation) {
      setError('Xác nhận mật khẩu mới chưa khớp.');
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    const submitted = { current, next };
    setCurrent('');
    setNext('');
    setConfirmation('');
    try {
      await changePassword(submitted.current, submitted.next, { signal: controller.signal });
    } catch (cause) {
      if (controller.signal.aborted) return;
      const unknown = cause instanceof ApiError && cause.unknownOutcome;
      setUncertain(unknown);
      setError(
        unknown
          ? 'Chưa xác nhận được kết quả đổi mật khẩu. Hãy đăng nhập lại bằng mật khẩu mới; nếu chưa được, thử mật khẩu cũ.'
          : errorMessage(cause),
      );
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <section className={styles.card} aria-labelledby="password-change-title">
      <h2 id="password-change-title">Đổi mật khẩu</h2>
      <p>
        Mật khẩu dùng chung cho web và app. Sau khi đổi, bạn cần đăng nhập lại trên các thiết bị.
      </p>
      {error && <ApiFeedback message={error} />}
      {uncertain ? (
        <a href="/login">Đến trang đăng nhập</a>
      ) : (
        <form onSubmit={submit} aria-label="Đổi mật khẩu" aria-busy={busy}>
          <fieldset disabled={busy}>
            <label htmlFor="password-current">Mật khẩu hiện tại</label>
            <input
              id="password-current"
              type="password"
              autoComplete="current-password"
              required
              maxLength={1024}
              value={current}
              onChange={(event) => setCurrent(event.target.value)}
            />
            <label htmlFor="password-new">Mật khẩu mới</label>
            <input
              id="password-new"
              type="password"
              autoComplete="new-password"
              required
              maxLength={1024}
              aria-describedby="password-help"
              value={next}
              onChange={(event) => setNext(event.target.value)}
            />
            <p id="password-help">Ít nhất 12 ký tự, khác mật khẩu hiện tại.</p>
            <label htmlFor="password-confirmation">Xác nhận mật khẩu mới</label>
            <input
              id="password-confirmation"
              type="password"
              autoComplete="new-password"
              required
              maxLength={1024}
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
            <button type="submit">{busy ? 'Đang đổi mật khẩu…' : 'Đổi mật khẩu'}</button>
          </fieldset>
        </form>
      )}
    </section>
  );
}
