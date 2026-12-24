import { Text } from 'react-native';
import { Block, Read, get, type Host } from './ui';
import { states, summary } from './model';
export function Staff({ h, id }: { h: Host; id: string }) {
  return (
    <Read load={async (s) => summary(await get(h, '/staff/me/support-requests/' + id, s), id)}>
      {(r) => (
        <Block title={states[r.state]}>
          <Text>Mã đề nghị · {r.id}</Text>
          <Text>Mã nhu cầu · {r.purpose_id}</Text>
        </Block>
      )}
    </Read>
  );
}
