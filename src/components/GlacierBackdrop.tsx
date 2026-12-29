import { Image as ExpoImage } from 'expo-image';
import React, { useEffect, useState } from 'react';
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

function getThemeFallbackColor(isDark: boolean, isWarm: boolean): string {
  if (isWarm) return isDark ? '#140F0B' : '#F5E9D6';
  return isDark ? '#0C1524' : '#E6F1FC';
}

function getFallbackPresetWallpaper(isDark: boolean, isWarm: boolean) {
  const targetId: WallpaperPresetId = isWarm
    ? isDark
      ? 'wall-warm-amber'
      : 'wall-warm-sunset'
    : 'wall-glacier';
  return BUILTIN_WALLPAPERS.find((w) => w.id === targetId) || BUILTIN_WALLPAPERS[0];
}

function GlacierBackdropInner() {
  const { palette, isDark, isWarm, backgroundPref } = useApp();
  const [customLoadFailed, setCustomLoadFailed] = useState(false);
  const [presetLoadFailed, setPresetLoadFailed] = useState(false);

  const customUri = backgroundPref.kind === 'custom' ? backgroundPref.uri : '';
  const presetId: WallpaperPresetId =
    backgroundPref.kind === 'preset' ? backgroundPref.id : 'wall-glacier';

  useEffect(() => {
    setCustomLoadFailed(false);
  }, [customUri]);

  useEffect(() => {
    setPresetLoadFailed(false);
  }, [presetId, isDark, isWarm, customLoadFailed]);

  const fallbackSolidBg = getThemeFallbackColor(isDark, isWarm);

  if (backgroundPref.kind === 'custom' && customUri && !customLoadFailed) {
    return (
      <View pointerEvents="none" style={[styles.fill, { backgroundColor: fallbackSolidBg }]}>
        <ExpoImage
          source={{ uri: customUri }}
          style={styles.fill}
          contentFit="cover"
          cachePolicy="memory-disk"
          onError={() => setCustomLoadFailed(true)}
        />
        <View style={[styles.fill, { backgroundColor: palette.wallpaperOverlay }]} />
      </View>
    );
  }

  if (backgroundPref.kind === 'preset') {
    const solid = SOLID_WALLPAPER_PRESETS.find((s) => s.id === presetId);
    if (solid) {
      return (
        <View
          pointerEvents="none"
          style={[styles.fill, { backgroundColor: isDark ? solid.darkColor : solid.lightColor }]}
        />
      );
    }
  }

  const wall =
    backgroundPref.kind === 'custom'
      ? getFallbackPresetWallpaper(isDark, isWarm)
      : BUILTIN_WALLPAPERS.find((w) => w.id === presetId) || BUILTIN_WALLPAPERS[0];

  return (
    <View pointerEvents="none" style={[styles.fill, { backgroundColor: fallbackSolidBg }]}>
      {!presetLoadFailed ? (
        <ExpoImage
          source={wall.source}
          style={styles.fill}
          contentFit="cover"
          cachePolicy="memory-disk"
          onError={() => setPresetLoadFailed(true)}
        />
      ) : null}
      <View style={[styles.fill, { backgroundColor: palette.wallpaperOverlay }]} />
    </View>
  );
}

export const GlacierBackdrop = React.memo(GlacierBackdropInner);

const styles = StyleSheet.create({
  fill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
});
