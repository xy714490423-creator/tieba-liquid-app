import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';

export function GlassSurface({
  children,
  style,
  contentStyle,
  borderRadius = 20,
  variant = 'card',
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  borderRadius?: number;
  variant?: 'card' | 'floating';
}) {
  const { palette } = useApp();
  return (
    <View
      style={[
        styles.shell,
        getCardShadow(palette, variant === 'floating' ? 'glass' : 'sm'),
        {
          borderRadius,
          backgroundColor: variant === 'floating' ? palette.glassStrongBg : palette.card,
          borderColor: palette.glassBorder,
        },
        style,
      ]}
    >
      <View
        pointerEvents="none"
        style={[
          styles.sheen,
          {
            backgroundColor: palette.glassSheen,
            borderTopLeftRadius: borderRadius,
            borderTopRightRadius: borderRadius,
          },
        ]}
      />
      <View style={contentStyle}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  sheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '42%',
  },
});
