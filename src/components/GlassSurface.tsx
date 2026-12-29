import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';

function GlassSurfaceInner({
  children,
  style,
  contentStyle,
  borderRadius = 20,
  variant = 'card',
  noSheen = false,
  opaque = false,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  borderRadius?: number;
  variant?: 'card' | 'floating';
  noSheen?: boolean;
  opaque?: boolean;
}) {
  const { palette } = useApp();
  const bg = opaque
    ? palette.modalBg
    : variant === 'floating'
      ? palette.glassStrongBg
      : palette.card;
  return (
    <View
      style={[
        styles.shell,
        opaque ? null : getCardShadow(palette, variant === 'floating' ? 'glass' : 'sm'),
        {
          borderRadius,
          backgroundColor: bg,
          borderColor: palette.glassBorder,
        },
        style,
      ]}
    >
      {!noSheen ? (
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
      ) : null}
      <View style={contentStyle}>{children}</View>
    </View>
  );
}

export const GlassSurface = React.memo(GlassSurfaceInner);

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
