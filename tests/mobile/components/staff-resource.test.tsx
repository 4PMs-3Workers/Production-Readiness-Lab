import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { useStaffResource } from '../../../src/mobile/lib/staff/use-staff-resource';

function Resource({
  owner,
  loader,
}: {
  owner: string;
  loader: (signal: AbortSignal) => Promise<string>;
}) {
  const { state } = useStaffResource(owner, loader);
  return <Text>{state.status === 'ready' ? state.data : state.status}</Text>;
}

it('hides the previous request immediately and ignores its late response', async () => {
  let resolveFirst!: (value: string) => void;
  const first = jest.fn<Promise<string>, [AbortSignal]>(
    () =>
      new Promise<string>((resolve) => {
        resolveFirst = resolve;
      }),
  );
  const second = jest.fn<Promise<string>, [AbortSignal]>(async () => 'second result');
  const view = await render(<Resource owner="staff:session-1" loader={first} />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  await view.rerender(<Resource owner="staff:session-2" loader={second} />);
  expect(first.mock.calls[0][0].aborted).toBe(true);
  await screen.findByText('second result');
  await act(async () => resolveFirst('private old result'));
  expect(screen.queryByText('private old result')).toBeNull();
  expect(screen.getByText('second result')).toBeTruthy();
});
