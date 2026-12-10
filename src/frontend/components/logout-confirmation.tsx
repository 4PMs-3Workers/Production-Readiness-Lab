'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, errorMessage } from '@/services/api/errors';
import styles from './logout-confirmation.module.css';

export function LogoutConfirmation({
  onConfirm,
  onClose,
  trigger,
  mode = 'api',
  verifying = false,
}: {
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
  trigger: HTMLButtonElement;
  mode?: 'api' | 'mock';
  verifying?: boolean;
}) {
  const title = useId();
  const description = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const stay = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const restoreRecoveryFocus = useRef(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    stay.current?.focus();
    return () => {
      element.close();
      const target = trigger.isConnected
        ? trigger
        : document.querySelector<HTMLButtonElement>('button[data-logout-trigger]');
      const recovery = restoreRecoveryFocus.current
        ? document.querySelector<HTMLButtonElement>('button[data-session-recovery]')
        : null;
      (recovery ?? target)?.focus();
    };
  }, [trigger]);
  useEffect(() => {
    if (pending) dialog.current?.focus();
    else if (failure) close.current?.focus();
    else if (verifying) stay.current?.focus();
  }, [pending, failure, verifying]);

  async function confirm() {
    // Guard synchronously: a second click can arrive before React rerenders.
    if (submitting.current || verifying) return;
    submitting.current = true;
    setPending(true);
    try {
      await onConfirm();
      onClose();
    } catch (error) {
      const unknown = !(error instanceof ApiError) || error.unknownOutcome;
      setFailure(
        mode === 'mock'
          ? 'Chưa thể đăng xuất demo. Đóng thông báo rồi thử lại.'
          : `${unknown ? 'Chưa xác định được kết quả đăng xuất. Phiên trên máy chủ có thể vẫn còn hiệu lực.' : 'Chưa thể đăng xuất.'} ${errorMessage(error)} Đóng thông báo để kiểm tra lại phiên.`,
      );
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  function dismiss() {
    if (submitting.current) return;
    restoreRecoveryFocus.current = mode === 'api' && failure !== null;
    onClose();
  }

  function handleKey(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      dismiss();
    }
    if (event.key !== 'Tab') return;
    const controls = dialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
    if (!controls?.length) {
      event.preventDefault();
      dialog.current?.focus();
      return;
    }
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (document.activeElement === dialog.current) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return createPortal(
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={title}
      aria-describedby={description}
      aria-busy={pending || verifying}
      tabIndex={-1}
      onKeyDown={handleKey}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <h2 id={title}>Bạn có chắc muốn đăng xuất?</h2>
      <p id={description}>Bạn cần đăng nhập lại để tiếp tục sử dụng tài khoản.</p>
      {failure ? (
        <>
          <p role="alert">{failure}</p>
          <button ref={close} type="button" onClick={dismiss}>
            Đóng
          </button>
        </>
      ) : (
        <>
          {pending && <p role="status">Đang đăng xuất…</p>}
          {!pending && verifying && <p role="status">Đang kiểm tra phiên đăng nhập…</p>}
          <div className={styles.actions}>
            <button ref={stay} type="button" disabled={pending} onClick={onClose}>
              Ở lại
            </button>
            <button
              className={styles.confirm}
              type="button"
              disabled={pending || verifying}
              onClick={() => void confirm()}
            >
              Đăng xuất
            </button>
          </div>
        </>
      )}
    </dialog>,
    document.body,
  );
}
