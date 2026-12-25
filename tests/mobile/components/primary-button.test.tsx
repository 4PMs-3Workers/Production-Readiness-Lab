import { fireEvent, render, screen } from '@testing-library/react-native';
import { PrimaryButton } from '../../../src/mobile/components/primary-button';

describe('PrimaryButton', () => {
  it('calls its action once when pressed', async () => {
    const onPress = jest.fn();
    await render(<PrimaryButton label="Tiếp tục" onPress={onPress} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Tiếp tục' }));

    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('prevents actions while busy', async () => {
    const onPress = jest.fn();
    await render(<PrimaryButton label="Đang gửi" onPress={onPress} busy />);

    expect(screen.getByRole('button', { name: 'Đang gửi' }).props.accessibilityState).toMatchObject(
      {
        busy: true,
        disabled: true,
      },
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Đang gửi' }));

    expect(onPress).not.toHaveBeenCalled();
  });
});
