import { Text, TextInput, View } from 'react-native';

export interface FormFieldProps {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  error?: string;
  secureTextEntry?: boolean;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  keyboardType?: 'default' | 'email-address';
  textContentType?: 'emailAddress' | 'password' | 'newPassword';
}

export function FormField({
  label,
  value,
  onChangeText,
  error,
  secureTextEntry = false,
  autoCapitalize = 'sentences',
  keyboardType = 'default',
  textContentType,
}: FormFieldProps) {
  return (
    <View style={{ gap: 8 }}>
      <Text>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={error}
        value={value}
        onChangeText={onChangeText}
        secureTextEntry={secureTextEntry}
        autoCapitalize={autoCapitalize}
        keyboardType={keyboardType}
        textContentType={textContentType}
        autoCorrect={!secureTextEntry}
        style={{
          borderColor: '#667085',
          borderRadius: 8,
          borderWidth: 1,
          minHeight: 48,
          padding: 12,
        }}
      />
      {error ? (
        <Text accessibilityRole="alert" style={{ color: '#b42318' }}>
          {error}
        </Text>
      ) : null}
    </View>
  );
}
