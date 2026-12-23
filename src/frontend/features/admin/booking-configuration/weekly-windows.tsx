'use client';

import { weekdays } from '../resource-summary';
import { windowKey, type ConfigurationDraft } from './configuration-fields';
import styles from '../admin-configuration.module.css';

export function WeeklyWindows({
  draft,
  onChange,
  errors,
  disabled,
}: {
  draft: ConfigurationDraft;
  onChange: (next: ConfigurationDraft) => void;
  errors: Record<string, string>;
  disabled: boolean;
}) {
  return (
    <div id="configuration-windows">
      <p>
        Múi giờ: <strong>{draft.timezone}</strong>
      </p>
      {weekdays.map((day, index) => (
        <fieldset className={styles.day} key={day} disabled={disabled}>
          <legend>{day}</legend>
          {!draft.windows.some((w) => w.weekday === index + 1) && <p>Đóng cửa</p>}
          {draft.windows
            .filter((w) => w.weekday === index + 1)
            .map((w, row) => (
              <div key={w.key}>
                <div className={styles.window}>
                  <label>
                    Mở cửa
                    <input
                      aria-label={`Mở cửa ${day}, khoảng ${row + 1}`}
                      id={`configuration-${w.key}`}
                      type="time"
                      step="1"
                      value={w.opens_at}
                      aria-invalid={Boolean(errors[w.key])}
                      aria-describedby={errors[w.key] ? `error-${w.key}` : undefined}
                      onChange={(e) =>
                        onChange({
                          ...draft,
                          windows: draft.windows.map((item) =>
                            item.key === w.key ? { ...item, opens_at: e.target.value } : item,
                          ),
                        })
                      }
                    />
                  </label>
                  <label>
                    Đóng cửa
                    <input
                      aria-label={`Đóng cửa ${day}, khoảng ${row + 1}`}
                      type="time"
                      step="1"
                      value={w.closes_at}
                      aria-invalid={Boolean(errors[w.key])}
                      aria-describedby={errors[w.key] ? `error-${w.key}` : undefined}
                      onChange={(e) =>
                        onChange({
                          ...draft,
                          windows: draft.windows.map((item) =>
                            item.key === w.key ? { ...item, closes_at: e.target.value } : item,
                          ),
                        })
                      }
                    />
                  </label>
                  <button
                    aria-label={`Xóa ${day}, khoảng ${row + 1}`}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...draft,
                        windows: draft.windows.filter((item) => item.key !== w.key),
                      })
                    }
                  >
                    Xóa
                  </button>
                </div>
                {errors[w.key] && (
                  <p className={styles.error} id={`error-${w.key}`}>
                    {errors[w.key]}
                  </p>
                )}
              </div>
            ))}
          <button
            aria-label={`Thêm khoảng ${day}`}
            type="button"
            onClick={() =>
              onChange({
                ...draft,
                windows: [
                  ...draft.windows,
                  { key: windowKey(), weekday: index + 1, opens_at: '', closes_at: '' },
                ],
              })
            }
          >
            Thêm khoảng
          </button>
        </fieldset>
      ))}
    </div>
  );
}
