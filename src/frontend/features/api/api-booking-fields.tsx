'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useApi } from './api-provider';
import { useApiResource } from './use-api-resource';
import { ApiFeedback } from './api-feedback';
import { ApiError } from '@/services/api/errors';
import {
  addCalendarDays,
  formatBusinessDate,
  formatBusinessTime,
  formatTimeZoneLabel,
} from '@/lib/business-time';
import { firstServiceDate, isServiceDate } from '@/lib/service-calendar';
import type { BookingSelection } from '../booking/booking-state';
import type { AvailableSlot, Purpose, Staff } from '@/types/booking';
import type { BookingContext, Page } from '@/types/api';
import styles from '../booking/booking.module.css';

const ignoreAvailabilityValidation = () => {};
const ignoreSlotInvalidation = () => {};

export function Pagination({
  page,
  onPage,
}: {
  page: Page<unknown>;
  onPage: (page: number) => void;
}) {
  return (
    <nav className={styles.pagination} aria-label="Phân trang">
      <button
        type="button"
        className={styles.secondaryButton}
        disabled={page.page <= 1}
        onClick={() => onPage(page.page - 1)}
      >
        Trang trước
      </button>
      <span role="status">
        Trang {page.page} · {page.total} kết quả
      </span>
      <button
        type="button"
        className={styles.secondaryButton}
        disabled={page.page * page.pageSize >= page.total}
        onClick={() => onPage(page.page + 1)}
      >
        Trang sau
      </button>
    </nav>
  );
}

export function ApiPurposeStep({
  selection,
  onSelect,
  onDescription,
}: {
  selection: BookingSelection;
  onSelect: (purpose: Purpose) => void;
  onDescription: (text: string) => void;
}) {
  const { services } = useApi();
  const [page, setPage] = useState(1);
  const load = useCallback(
    (signal: AbortSignal) => services.purposes(page, { signal }),
    [services, page],
  );
  const { state, retry } = useApiResource(`purposes:${page}`, load);
  if (state.status !== 'success')
    return (
      <ApiFeedback
        loading={state.status === 'loading'}
        message={state.status === 'error' ? state.message : undefined}
        retry={state.status === 'error' ? retry : undefined}
      />
    );
  return (
    <>
      {!state.data.items.length && (
        <ApiFeedback
          message="Chưa có nhân viên được phân công phù hợp với khoa, chuyên môn và nhu cầu của bạn. Hãy liên hệ quản trị viên hoặc chọn nhu cầu khác."
          retry={retry}
        />
      )}
      <fieldset className={styles.fieldset}>
        <legend className={styles.srOnly}>Chọn nhu cầu tư vấn</legend>
        <div className={styles.choiceGrid}>
          {state.data.items
            .filter((purpose) => purpose.code !== 'OTHER')
            .map((purpose) => (
              <label
                key={purpose.id}
                className={`${styles.choice} ${selection.purpose?.id === purpose.id ? styles.selected : ''}`}
              >
                <input
                  type="radio"
                  name="purpose"
                  checked={selection.purpose?.id === purpose.id}
                  onChange={() => onSelect(purpose)}
                />
                <span className={styles.purposeIcon} aria-hidden="true">
                  ▤
                </span>
                <span className={styles.choiceContent}>
                  <strong>{purpose.name}</strong>
                  <span>
                    {purpose.requiresFreeText
                      ? 'Chia sẻ điều bạn đang cần hỗ trợ'
                      : 'Trao đổi cùng cố vấn'}
                  </span>
                  <small>{purpose.durationMinutes} phút / buổi</small>
                </span>
                <span className={styles.radioMark} aria-hidden="true" />
              </label>
            ))}
        </div>
      </fieldset>
      <Pagination page={state.data} onPage={setPage} />
      <p>
        <Link href="/support-requests">Chưa tìm thấy nhu cầu phù hợp? Gửi đề nghị hỗ trợ</Link>
      </p>
      {selection.purpose?.requiresFreeText && (
        <div className={styles.descriptionField}>
          <label htmlFor="api-description">Bạn muốn trao đổi về điều gì? *</label>
          <textarea
            id="api-description"
            value={selection.description}
            onChange={(event) => onDescription(event.target.value)}
            required
            maxLength={2000}
            rows={3}
          />
          <p>Vui lòng nhập nội dung trước khi tiếp tục. Tối đa 2.000 ký tự.</p>
        </div>
      )}
    </>
  );
}

export function ApiStaffStep({
  purpose,
  selected,
  onSelect,
}: {
  purpose: Purpose;
  selected: Staff | null;
  onSelect: (staff: Staff) => void;
}) {
  const { services } = useApi();
  const [page, setPage] = useState(1);
  const load = useCallback(
    (signal: AbortSignal) => services.staff(purpose.id, page, { signal }),
    [services, purpose.id, page],
  );
  const { state, retry } = useApiResource(`staff:${purpose.id}:${page}`, load);
  if (state.status !== 'success')
    return (
      <ApiFeedback
        loading={state.status === 'loading'}
        message={state.status === 'error' ? state.message : undefined}
        retry={state.status === 'error' ? retry : undefined}
      />
    );
  return (
    <>
      {!state.data.items.length && (
        <ApiFeedback
          message="Chưa có nhân viên được phân công phù hợp với khoa, chuyên môn và nhu cầu của bạn. Hãy liên hệ quản trị viên hoặc chọn nhu cầu khác."
          retry={retry}
        />
      )}
      <fieldset className={styles.fieldset}>
        <legend className={styles.srOnly}>Chọn người tư vấn</legend>
        <div className={styles.staffGrid}>
          {state.data.items.map((staff) => (
            <label
              key={staff.id}
              className={`${styles.choice} ${styles.staffChoice} ${selected?.id === staff.id ? styles.selected : ''}`}
            >
              <input
                type="radio"
                name="staff"
                checked={selected?.id === staff.id}
                onChange={() => onSelect(staff)}
              />
              <span className={styles.staffAvatar} aria-hidden="true">
                {staff.displayName.slice(-2)}
              </span>
              <span className={styles.choiceContent}>
                <strong>{staff.displayName}</strong>
                <span>{purpose.name}</span>
                <small>
                  {staff.facultyName} · {staff.specialtyName}
                </small>
              </span>
              <span className={styles.radioMark} aria-hidden="true" />
            </label>
          ))}
        </div>
      </fieldset>
      <Pagination page={state.data} onPage={setPage} />
    </>
  );
}

function ApiSlots({
  selection,
  context,
  refresh,
  validationEpoch,
  onSlot,
  onAvailabilityValidation,
  onSlotInvalidated,
  onContextRefresh,
}: {
  selection: BookingSelection & { purpose: Purpose; staff: Staff };
  context: BookingContext;
  refresh: number;
  validationEpoch: number;
  onSlot: (slot: AvailableSlot) => void;
  onAvailabilityValidation: (key: string, isCurrent: boolean) => void;
  onSlotInvalidated: () => void;
  onContextRefresh: () => void;
}) {
  const { services } = useApi();
  const { purpose, staff, date } = selection;
  const load = useCallback(
    (signal: AbortSignal) =>
      services.slots({ purposeId: purpose.id, staffId: staff.id, date }, { signal }),
    [services, purpose.id, staff.id, date],
  );
  const { state, retry } = useApiResource(`slots:${purpose.id}:${staff.id}:${date}`, load);
  const validationKey = JSON.stringify([
    purpose.id,
    staff.id,
    date,
    context.timezone,
    context.configurationRevision,
    validationEpoch,
    refresh,
  ]);
  const snapshot = state.status === 'success' ? state.data : null;
  const snapshotMatchesContext =
    snapshot !== null &&
    snapshot.date === date &&
    snapshot.timezone === context.timezone &&
    snapshot.configurationRevision === context.configurationRevision;
  const selectedSlotIsAvailable =
    snapshot !== null &&
    (!selection.slot || snapshot.slots.some((slot) => slot.id === selection.slot?.id));
  useEffect(() => {
    const isCurrent = snapshot !== null && snapshotMatchesContext && selectedSlotIsAvailable;
    onAvailabilityValidation(validationKey, isCurrent);
    if (snapshot && !isCurrent && selection.slot) onSlotInvalidated();
  }, [
    snapshot,
    state.status,
    snapshotMatchesContext,
    selectedSlotIsAvailable,
    validationKey,
    onAvailabilityValidation,
    onSlotInvalidated,
    selection.slot,
  ]);
  if (state.status !== 'success')
    return (
      <ApiFeedback
        loading={state.status === 'loading'}
        message={state.status === 'error' ? state.message : undefined}
        retry={
          state.status === 'error'
            ? () => {
                retry();
                if (state.error instanceof ApiError && state.error.code === 'VALIDATION_ERROR')
                  onContextRefresh();
              }
            : undefined
        }
      />
    );
  if (!snapshotMatchesContext)
    return (
      <ApiFeedback
        message="Lịch phục vụ đã thay đổi. Hãy cập nhật lịch phục vụ để xem giờ mới nhất."
        retry={onContextRefresh}
        retryLabel="Cập nhật lịch phục vụ"
      />
    );
  if (!snapshot.slots.length)
    return (
      <ApiFeedback message="Ngày này hiện không có giờ trống phù hợp. Hãy thử ngày khác hoặc quay lại đổi người tư vấn/nhu cầu." />
    );
  return (
    <fieldset className={styles.fieldset}>
      <legend className={styles.fieldLabel}>
        Giờ có thể đặt · {purpose.durationMinutes} phút / buổi
      </legend>
      <div className={styles.slotGrid}>
        {snapshot.slots.map((slot) => (
          <label
            key={slot.id}
            className={`${styles.slot} ${selection.slot?.id === slot.id ? styles.selected : ''}`}
          >
            <input
              type="radio"
              name="slot"
              checked={selection.slot?.id === slot.id}
              onChange={() => onSlot(slot)}
            />
            <strong>
              {formatBusinessTime(slot.startsAt, context.timezone)} –{' '}
              {formatBusinessTime(slot.endsAt, context.timezone)}
            </strong>
            <span>Tự phân phòng khi xác nhận nếu còn phòng trống</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ApiDateStep({
  selection,
  context,
  refresh,
  validationEpoch = 0,
  dateSelectionRequired = false,
  onDate,
  onSlot,
  onAvailabilityValidation = ignoreAvailabilityValidation,
  onSlotInvalidated = ignoreSlotInvalidation,
  onContextRefresh,
}: {
  selection: BookingSelection & { purpose: Purpose; staff: Staff };
  context: BookingContext;
  refresh: number;
  validationEpoch?: number;
  dateSelectionRequired?: boolean;
  onDate: (date: string) => void;
  onSlot: (slot: AvailableSlot) => void;
  onAvailabilityValidation?: (key: string, isCurrent: boolean) => void;
  onSlotInvalidated?: () => void;
  onContextRefresh: () => void;
}) {
  const firstDate = firstServiceDate(context);
  useEffect(() => {
    if (!selection.date && !dateSelectionRequired && firstDate) onDate(firstDate);
  }, [selection.date, dateSelectionRequired, firstDate, onDate]);

  const contextKey = `${context.minBookingDate}:${context.maxBookingDate}:${context.timezone}:${context.configurationRevision ?? 'legacy'}:${context.serviceWeekdays?.join(',') ?? 'unknown'}`;
  const [pageState, setPageState] = useState(() => ({
    contextKey,
    page: datePageFor(selection.date, context),
  }));
  const datePage =
    pageState.contextKey === contextKey ? pageState.page : datePageFor(selection.date, context);
  const setDatePage = (page: number) => setPageState({ contextKey, page });
  const firstPageDate = addCalendarDays(context.minBookingDate, datePage * 7);
  const dates = Array.from({ length: 7 }, (_, index) =>
    addCalendarDays(firstPageDate, index),
  ).filter((date) => date <= context.maxBookingDate);
  return (
    <>
      <fieldset className={styles.fieldset}>
        <legend className={styles.fieldLabel}>
          Chọn ngày hẹn <span>· {formatTimeZoneLabel(context.timezone)}</span>
        </legend>
        <div className={styles.dateGrid}>
          {dates.map((date) => (
            <label
              className={`${styles.date} ${selection.date === date ? styles.selected : ''} ${!isServiceDate(date, context) ? styles.closedDate : ''}`}
              key={date}
            >
              <input
                type="radio"
                name="date"
                value={date}
                aria-label={`${formatBusinessDate(date)}${isServiceDate(date, context) ? '' : ' — Không phục vụ'}`}
                disabled={!isServiceDate(date, context)}
                checked={selection.date === date}
                onChange={() => onDate(date)}
              />
              <span>
                {new Intl.DateTimeFormat('vi-VN', { timeZone: 'UTC', weekday: 'short' }).format(
                  new Date(`${date}T12:00:00Z`),
                )}
              </span>
              <strong>{date.slice(-2)}</strong>
              <small>Tháng {Number(date.slice(5, 7))}</small>
              {!isServiceDate(date, context) && <small>Không phục vụ</small>}
            </label>
          ))}
        </div>
        {context.serviceWeekdays === null && (
          <p className={styles.requiredNote} role="status">
            Cấu hình ngày phục vụ chưa được cung cấp bởi phiên bản API hiện tại. Các ngày trong
            khoảng cho phép vẫn có thể chọn; máy chủ sẽ xác nhận giờ còn trống.{' '}
            <button className={styles.secondaryButton} type="button" onClick={onContextRefresh}>
              Cập nhật cấu hình lịch
            </button>
          </p>
        )}
        {addCalendarDays(context.minBookingDate, 6) < context.maxBookingDate && (
          <nav className={styles.pagination} aria-label="Chọn tuần">
            <button
              className={styles.secondaryButton}
              type="button"
              disabled={datePage === 0}
              onClick={() => setDatePage(datePage - 1)}
            >
              Tuần trước
            </button>
            <button
              className={styles.secondaryButton}
              type="button"
              disabled={addCalendarDays(firstPageDate, 7) > context.maxBookingDate}
              onClick={() => setDatePage(datePage + 1)}
            >
              Tuần sau
            </button>
          </nav>
        )}
        <p className={styles.requiredNote}>
          Có thể đặt từ {formatBusinessDate(context.minBookingDate)} đến{' '}
          {formatBusinessDate(context.maxBookingDate)}.
        </p>
      </fieldset>
      <div className={styles.slotSection}>
        {!firstDate ? (
          <ApiFeedback
            message="Hiện không có ngày phục vụ trong khoảng được phép đặt. Hãy cập nhật lịch phục vụ để kiểm tra thông tin mới nhất."
            retry={onContextRefresh}
            retryLabel="Cập nhật lịch phục vụ"
          />
        ) : dateSelectionRequired && !selection.date ? (
          <p className={styles.dateHint}>Lịch phục vụ đã thay đổi. Vui lòng chọn lại ngày hẹn.</p>
        ) : selection.date ? (
          <ApiSlots
            key={`${selection.purpose.id}:${selection.staff.id}:${selection.date}:${context.timezone}:${context.configurationRevision}:${refresh}`}
            selection={selection}
            context={context}
            refresh={refresh}
            validationEpoch={validationEpoch}
            onSlot={onSlot}
            onAvailabilityValidation={onAvailabilityValidation}
            onSlotInvalidated={onSlotInvalidated}
            onContextRefresh={onContextRefresh}
          />
        ) : (
          <p className={styles.dateHint}>Chọn ngày để xem các giờ tư vấn còn trống.</p>
        )}
      </div>
    </>
  );
}

function datePageFor(date: string, context: BookingContext) {
  return date && date >= context.minBookingDate && date <= context.maxBookingDate
    ? Math.max(
        0,
        Math.floor((Date.parse(date) - Date.parse(context.minBookingDate)) / (7 * 86400000)),
      )
    : 0;
}
