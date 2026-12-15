// One tab's page. The iPhone's system tab bar keeps the other tabs alive behind the one on screen, and without this
// VoiceOver (and the test tools) could still reach their buttons: a hidden page is taken out of accessibility.
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useIsFocused } from 'expo-router';

export function TabPage({ children, background }: { children: ReactNode; background?: string }) {
  const focused = useIsFocused();
  return (
    <View style={{ flex: 1, backgroundColor: background }} accessibilityElementsHidden={!focused} importantForAccessibility={focused ? 'auto' : 'no-hide-descendants'}>
      {children}
    </View>
  );
}
