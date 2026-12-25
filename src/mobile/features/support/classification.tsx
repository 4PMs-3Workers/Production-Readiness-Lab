import { useState } from 'react';
import { Text } from 'react-native';
import { Block, Button, Field, Picker, Read, catalog, get, type Host } from './ui';
import { clean, page, type Detail, type Choice } from './model';
import type { Send } from './mutation';
type Props = { h: Host; row: Detail; send: Send };
export function Classification(props: Props) {
  const [purpose, set] = useState('');
  return (
    <Block title={props.row.state === 'CLASSIFIED' ? 'Phân loại lại' : 'Phân loại'}>
      <Read load={(s) => catalog(props.h, 'purposes', s)}>
        {(items) =>
          items.length ? (
            <>
              <Text>Nhu cầu đang hoạt động</Text>
              <Picker items={items} selected={purpose} onSelect={set} />
              {items.some((p) => p.id === purpose) && (
                <Candidates key={purpose} {...props} purpose={purpose} />
              )}
            </>
          ) : (
            <Text>Không có nhu cầu phù hợp.</Text>
          )
        }
      </Read>
    </Block>
  );
}
function Candidates({ h, row, send, purpose }: Props & { purpose: string }) {
  const [cursor, set] = useState('');
  const url =
    h.root +
    '/' +
    row.id +
    '/candidates?purpose_id=' +
    encodeURIComponent(purpose) +
    '&limit=20' +
    (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
  return (
    <Block title="Người tư vấn đủ điều kiện">
      {!!cursor && <Button label="Về đầu danh sách" onPress={() => set('')} />}
      <Read key={url} load={async (s) => page<Choice>(await get(h, url, s))}>
        {(p) => (
          <>
            {p.items.length ? (
              <Decision items={p.items} row={row} send={send} purpose={purpose} />
            ) : (
              <Text>
                Không có ứng viên trên trang này. Kiểm tra hồ sơ và phạm vi tư vấn hoặc đóng kèm lý
                do.
              </Text>
            )}
            {p.next_cursor && (
              <Button label="Xem thêm ứng viên" onPress={() => set(p.next_cursor ?? '')} />
            )}
          </>
        )}
      </Read>
    </Block>
  );
}
function Decision({
  items,
  row,
  send,
  purpose,
}: Omit<Props, 'h'> & { items: Choice[]; purpose: string }) {
  const [staff, set] = useState('');
  const [text, edit] = useState('');
  const guidance = clean(text, 500);
  const same = row.staff_id === staff && row.purpose_id === purpose && row.guidance === guidance;
  return (
    <>
      <Picker items={items} selected={staff} onSelect={set} />
      <Field label="Hướng dẫn" value={text} set={edit} />
      {same && <Text>Cần thay đổi phân công hoặc hướng dẫn.</Text>}
      <Button
        label="Xác nhận phân loại"
        disabled={same || !guidance || !items.some((i) => i.id === staff)}
        onPress={() =>
          send({
            action: 'classify',
            body: { expected_version: row.version, purpose_id: purpose, staff_id: staff, guidance },
          })
        }
      />
    </>
  );
}
