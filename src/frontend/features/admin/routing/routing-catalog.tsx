'use client';

import { useState, type FormEvent } from 'react';
import type { RoutingCatalogItem } from '@/services/routing-contracts';
import { useRoutingWorkspace } from './routing-workspace';
import styles from '../admin-configuration.module.css';

export function RoutingCatalog() {
  const workspace = useRoutingWorkspace();
  const [kind, setKind] = useState<'faculties' | 'majors'>('faculties');
  const [editor, setEditor] = useState<RoutingCatalogItem | 'new' | null>(null);
  const rows = kind === 'faculties' ? workspace.faculties : workspace.majors;
  return (
    <section aria-label="Danh mục khoa và ngành">
      <div className={styles.actions}>
        <label>
          Loại danh mục
          <select
            value={kind}
            disabled={workspace.locked}
            onChange={(e) => {
              setKind(e.target.value as typeof kind);
              setEditor(null);
            }}
          >
            <option value="faculties">Khoa</option>
            <option value="majors">Ngành/chuyên môn</option>
          </select>
        </label>
        <button type="button" disabled={workspace.locked} onClick={() => setEditor('new')}>
          Tạo {kind === 'faculties' ? 'khoa' : 'ngành'}
        </button>
      </div>
      {editor && (
        <CatalogEditor
          key={editor === 'new' ? `new:${kind}` : editor.id}
          kind={kind}
          original={editor === 'new' ? null : editor}
          onClose={() => setEditor(null)}
        />
      )}
      {!rows.length && (
        <p>
          Chưa có {kind === 'faculties' ? 'khoa' : 'ngành/chuyên môn'}. Tạo danh mục trước khi phân
          công.
        </p>
      )}
      <ul className={styles.list}>
        {rows.map((row) => (
          <li className={styles.panel} key={row.id}>
            <div className={styles.row}>
              <div>
                <h2>{row.name}</h2>
                <p>
                  {row.code} · {row.is_active ? 'Hoạt động' : 'Ngừng hoạt động'}
                  {row.faculty_id
                    ? ` · ${workspace.faculties.find((f) => f.id === row.faculty_id)?.name}`
                    : ''}
                </p>
              </div>
              <button type="button" disabled={workspace.locked} onClick={() => setEditor(row)}>
                Sửa {row.name}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CatalogEditor({
  kind,
  original,
  onClose,
}: {
  kind: 'faculties' | 'majors';
  original: RoutingCatalogItem | null;
  onClose: () => void;
}) {
  const w = useRoutingWorkspace();
  const [id] = useState(() => original?.id ?? crypto.randomUUID());
  const [code, setCode] = useState(original?.code ?? '');
  const [name, setName] = useState(original?.name ?? '');
  const [faculty, setFaculty] = useState(original?.faculty_id ?? '');
  const [active, setActive] = useState(original?.is_active ?? true);
  function submit(event: FormEvent) {
    event.preventDefault();
    void w.save(kind, id, {
      expected_revision: w.revision,
      code,
      name: name.trim(),
      is_active: active,
      ...(kind === 'majors' ? { faculty_id: faculty } : {}),
    });
  }
  return (
    <form
      onSubmit={submit}
      className={styles.panel}
      aria-label={original ? 'Sửa danh mục' : 'Tạo danh mục'}
    >
      <h2>{original ? 'Cập nhật danh mục' : 'Tạo danh mục'}</h2>
      <fieldset className={styles.fields} disabled={w.locked}>
        <label>
          Mã ổn định
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
            pattern="[A-Z][A-Z0-9_-]{0,49}"
            maxLength={50}
            readOnly={Boolean(original)}
          />
        </label>
        <label>
          Tên hiển thị
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={150} />
        </label>
        {kind === 'majors' && (
          <label>
            Khoa chủ quản
            <select
              value={faculty}
              onChange={(e) => setFaculty(e.target.value)}
              required
              disabled={Boolean(original)}
            >
              <option value="">Chọn khoa</option>
              {w.faculties.map((f) => (
                <option key={f.id} value={f.id} disabled={!f.is_active && f.id !== faculty}>
                  {f.name}
                  {!f.is_active && ' (ngừng hoạt động)'}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className={styles.check}>
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Hoạt động
        </label>
      </fieldset>
      <p>Mã và khoa chủ quản được giữ ổn định. Ngừng hoạt động sẽ chặn lựa chọn tư vấn mới.</p>
      <div className={styles.actions}>
        <button type="submit" disabled={w.locked || !name.trim()} className={styles.primary}>
          Lưu danh mục
        </button>
        <button type="button" disabled={w.locked} onClick={onClose}>
          Đóng
        </button>
      </div>
    </form>
  );
}
