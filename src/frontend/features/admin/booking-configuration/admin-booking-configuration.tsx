'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useApi } from '@/features/api/api-provider';
import type { BookingConfigurationReplaceBody } from '@/services/admin-configuration-contracts';
import { policyMatches } from '@/services/api/admin-configuration-mapping';
import { useAdminWorkspace } from '../admin-workspace';
import { ConfigurationSummary } from '../resource-summary';
import { configurationErrors, draftPolicy } from './configuration-fields';
import { WeeklyWindows } from './weekly-windows';
import styles from '../admin-configuration.module.css';

export function AdminBookingConfiguration({ section }: { section: 'settings' | 'hours' }) {
  const { session } = useApi();
  const workspace = useAdminWorkspace();
  const { configuration, load, loadConfiguration, mutation } = workspace;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmation, setConfirmation] = useState<BookingConfigurationReplaceBody | null>(null);
  const [discard, setDiscard] = useState(false);
  const [message, setMessage] = useState('');
  const summary = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (Object.keys(errors).length) summary.current?.focus();
  }, [errors]);
  const focusQuota = useCallback((input: HTMLInputElement | null) => {
    if (window.location.hash === '#configuration-max_active_appointments') input?.focus();
  }, []);
  useEffect(() => {
    if (load === 'idle') void loadConfiguration();
  }, [load, loadConfiguration]);
  const locked =
    load === 'loading' ||
    mutation.busy ||
    mutation.state.phase === 'unknown' ||
    mutation.state.phase === 'conflict' ||
    session.status !== 'authenticated' ||
    Boolean(session.verifying);
  function review(event: FormEvent) {
    event.preventDefault();
    if (locked || !configuration) return;
    const next = configurationErrors(configuration.draft);
    setErrors(next);
    setMessage('');
    if (Object.keys(next).length) return;
    const desired = draftPolicy(configuration.draft);
    if (policyMatches(desired, configuration.base)) {
      setMessage('Không có thay đổi.');
      return;
    }
    setConfirmation({ ...desired, expected_updated_at: configuration.base.updated_at });
  }
  const title = section === 'hours' ? 'Giờ phục vụ' : 'Quy định đặt lịch';
  if (!configuration)
    return (
      <div className={styles.page}>
        <h1>{title}</h1>
        {load === 'error' ? (
          <div role="alert">
            <p>{workspace.loadError}</p>
            <button type="button" onClick={() => void loadConfiguration()}>
              Thử tải lại cấu hình
            </button>
          </div>
        ) : (
          <p role="status">Đang tải cấu hình…</p>
        )}
      </div>
    );
  const { base, draft } = configuration;
  const dirty = !policyMatches(draftPolicy(draft), base);
  return (
    <div className={styles.page}>
      <header>
        <h1>{title}</h1>
      </header>
      {load === 'loading' && <p role="status">Đang tải lại cấu hình…</p>}
      {load === 'error' && <p role="alert">{workspace.loadError}</p>}
      {dirty && <p role="status">Có thay đổi chưa lưu.</p>}
      {mutation.state.phase !== 'idle' &&
        !['unknown', 'conflict'].includes(mutation.state.phase) && (
          <p role={mutation.state.phase === 'rejected' ? 'alert' : 'status'}>
            {mutation.state.message}
          </p>
        )}
      {message && <p role="status">{message}</p>}
      <div
        hidden={!Object.keys(errors).length}
        ref={summary}
        tabIndex={-1}
        role={Object.keys(errors).length ? 'alert' : undefined}
      >
        {Object.entries(errors).map(([key, text]) => (
          <p key={key} id={`configuration-error-${key}`} className={styles.error}>
            {section === 'hours' && key === 'max_active_appointments' ? (
              <Link href="/admin/booking-settings#configuration-max_active_appointments">
                {text}
              </Link>
            ) : (
              <a href={`#configuration-${key}`}>{text}</a>
            )}
          </p>
        ))}
        {Object.keys(errors).length > 0 && (
          <p>Kiểm tra cả giờ phục vụ và quy định đặt lịch trước khi lưu.</p>
        )}
      </div>
      <form className={styles.panel} aria-label="Cấu hình đặt lịch" noValidate onSubmit={review}>
        {section === 'settings' ? (
          <fieldset className={styles.fields} disabled={locked || Boolean(confirmation) || discard}>
            <label>
              Múi giờ nghiệp vụ
              <input
                id="configuration-timezone"
                list="configuration-timezones"
                value={draft.timezone}
                aria-invalid={Boolean(errors.timezone)}
                onChange={(e) => {
                  workspace.setConfiguration({
                    base,
                    draft: { ...draft, timezone: e.target.value },
                  });
                  setErrors({});
                }}
              />
            </label>
            <datalist id="configuration-timezones">
              <option value="Asia/Ho_Chi_Minh" />
              <option value="UTC" />
              <option value="Etc/UTC" />
              <option value="Asia/Bangkok" />
              <option value="America/New_York" />
              <option value="Europe/London" />
            </datalist>
            <label>
              Khoảng cách giữa các giờ bắt đầu (phút)
              <input
                id="configuration-start_step_minutes"
                type="number"
                min="1"
                max="32767"
                step="1"
                value={draft.start_step_minutes}
                aria-invalid={Boolean(errors.start_step_minutes)}
                onChange={(e) => {
                  workspace.setConfiguration({
                    base,
                    draft: { ...draft, start_step_minutes: e.target.value },
                  });
                  setErrors({});
                }}
              />
            </label>
            <label>
              Số ngày được đặt trước
              <input
                id="configuration-booking_horizon_days"
                type="number"
                min="1"
                max="32767"
                step="1"
                value={draft.booking_horizon_days}
                aria-invalid={Boolean(errors.booking_horizon_days)}
                onChange={(e) => {
                  workspace.setConfiguration({
                    base,
                    draft: { ...draft, booking_horizon_days: e.target.value },
                  });
                  setErrors({});
                }}
              />
            </label>
            <label>
              Số lịch hẹn đang hoạt động tối đa mỗi sinh viên
              <input
                id="configuration-max_active_appointments"
                ref={focusQuota}
                type="number"
                min="1"
                max="32767"
                step="1"
                value={draft.max_active_appointments}
                aria-invalid={Boolean(errors.max_active_appointments)}
                aria-describedby={
                  errors.max_active_appointments
                    ? 'configuration-error-max_active_appointments'
                    : undefined
                }
                onChange={(e) => {
                  workspace.setConfiguration({
                    base,
                    draft: { ...draft, max_active_appointments: e.target.value },
                  });
                  setErrors({});
                }}
              />
            </label>
          </fieldset>
        ) : (
          <WeeklyWindows
            draft={draft}
            errors={errors}
            disabled={locked || Boolean(confirmation) || discard}
            onChange={(next) => {
              workspace.setConfiguration({ base, draft: next });
              setErrors({});
            }}
          />
        )}
        <div className={styles.actions}>
          <button
            className={styles.primary}
            type="submit"
            disabled={locked || Boolean(confirmation) || discard}
          >
            Lưu cấu hình
          </button>
          <button
            type="button"
            disabled={locked || Boolean(confirmation) || discard}
            onClick={() => {
              if (dirty) setDiscard(true);
              else void loadConfiguration();
            }}
          >
            Tải lại cấu hình
          </button>
        </div>
      </form>
      {discard && (
        <section
          className={styles.panel}
          aria-label="Bỏ thay đổi cấu hình"
          tabIndex={-1}
          ref={(node) => node?.focus()}
        >
          <h2>Bỏ toàn bộ thay đổi chưa lưu?</h2>
          <p>Giờ phục vụ và quy định đặt lịch sẽ trở về bản đã lưu.</p>
          <div className={styles.actions}>
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                setDiscard(false);
                setErrors({});
                void loadConfiguration();
              }}
            >
              Bỏ thay đổi và tải bản mới
            </button>
            <button type="button" onClick={() => setDiscard(false)}>
              Tiếp tục chỉnh sửa
            </button>
          </div>
        </section>
      )}
      {confirmation && (
        <section
          className={styles.panel}
          aria-label="Xác nhận cấu hình đặt lịch"
          tabIndex={-1}
          ref={(node) => node?.focus()}
        >
          <h2>Xem lại toàn bộ cấu hình</h2>
          <p>Giờ phục vụ và quy định đặt lịch sẽ được lưu cùng nhau.</p>
          {confirmation.max_active_appointments < base.max_active_appointments && (
            <p>Giảm hạn mức không hủy lịch đã đặt.</p>
          )}
          {confirmation.timezone !== base.timezone && (
            <p>
              Giờ phục vụ giữ nguyên theo múi giờ mới. Giờ hiển thị của lịch đã đặt có thể thay đổi.
            </p>
          )}
          {!confirmation.windows.length && (
            <p role="alert">Cả tuần sẽ đóng cửa, không có giờ khả dụng cho lịch mới.</p>
          )}
          <div className={styles.comparison}>
            <section>
              <h3>Bản gốc</h3>
              <ConfigurationSummary value={base} />
            </section>
            <section>
              <h3>Cấu hình sẽ lưu</h3>
              <ConfigurationSummary value={confirmation} />
            </section>
          </div>
          <div className={styles.actions}>
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                const body = confirmation;
                setConfirmation(null);
                void workspace.save({ kind: 'configuration', body });
              }}
            >
              Xác nhận lưu cấu hình
            </button>
            <button type="button" disabled={locked} onClick={() => setConfirmation(null)}>
              Quay lại chỉnh sửa
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
