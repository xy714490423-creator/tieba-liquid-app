import { Image as ExpoImage } from 'expo-image';
import React from 'react';
import { StyleSheet, View } from 'react-native';

import {
  SOLID_WALLPAPER_PRESETS,
  type WallpaperPresetId,
} from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';

export const BUILTIN_WALLPAPERS: Array<{
  id: WallpaperPresetId;
  label: string;
  source: number;
  isWarm?: boolean;
}> = [
  { id: 'wall-glacier', label: '海风晴蓝', source: require('../../assets/images/wall-glacier.jpg') },
  { id: 'wall-starlight', label: '星夜窗畔', source: require('../../assets/images/wall-starlight.jpg') },
  { id: 'wall-cyber', label: '赛博霓虹', source: require('../../assets/images/wall-cyber.jpg') },
  { id: 'wall-cozy', label: '星空慵懒', source: require('../../assets/images/wall-cozy.jpg') },
  {
    id: 'wall-warm-sunset',
    label: '落日余晖',
    source: require('../../assets/images/wall-warm-sunset.jpg'),
    isWarm: true,
  },
  {
    id: 'wall-warm-amber',
    label: '暖灯夜读',
    source: require('../../assets/images/wall-warm-amber.jpg'),
    isWarm: true,
  },
];

export function GlacierBackdrop() {
  const { palette, isDark, backgroundPref } = useApp();

  if (backgroundPref.kind === 'custom' && backgroundPref.uri) {
    return (
      <View pointerEvents="none" style={styles.fill}>
        <ExpoImage
          source={{ uri: backgroundPref.uri }}
          style={styles.fill}
          contentFit="cover"
          cachePolicy="memory-disk"
        />
        <View style={[styles.fill, { backgroundColor: palette.wallpaperOverlay }]} />
      </View>
    );
  }

  const presetId = backgroundPref.kind === 'preset' ? backgroundPref.id : 'wall-glacier';
  const solid = SOLID_WALLPAPER_PRESETS.find((s) => s.id === presetId);
  if (solid) {
    return (
      <View
        pointerEvents="none"
        style={[styles.fill, { backgroundColor: isDark ? solid.darkColor : solid.lightColor }]}
      />
    );
  }

  const wall = BUILTIN_WALLPAPERS.find((w) => w.id === presetId) || BUILTIN_WALLPAPERS[0];
  return (
    <View pointerEvents="none" style={styles.fill}>
      <ExpoImage
        source={wall.source}
        style={styles.fill}
        contentFit="cover"
        cachePolicy="memory-disk"
      />
      <View style={[styles.fill, { backgroundColor: palette.wallpaperOverlay }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
});
