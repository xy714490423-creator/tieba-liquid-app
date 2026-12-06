export type WallpaperPresetId =
  | 'wall-glacier'
  | 'wall-starlight'
  | 'wall-cyber'
  | 'wall-cozy'
  | 'solid-glacier'
  | 'solid-mist'
  | 'solid-ivory'
  | 'solid-midnight';

export type BackgroundPreference =
  | { kind: 'preset'; id: WallpaperPresetId }
  | { kind: 'custom'; uri: string };

export const DEFAULT_BACKGROUND_PREF: BackgroundPreference = {
  kind: 'preset',
  id: 'wall-glacier',
};

export const DEFAULT_CARD_OPACITY = 0.74;
export const MIN_CARD_OPACITY = 0.25;
export const MAX_CARD_OPACITY = 1.0;

export function clampCardOpacity(raw: number): number {
  if (!Number.isFinite(raw)) return DEFAULT_CARD_OPACITY;
  return Math.round(Math.max(MIN_CARD_OPACITY, Math.min(MAX_CARD_OPACITY, raw)) * 100) / 100;
}

export interface SolidWallpaperPreset {
  id: WallpaperPresetId;
  label: string;
  lightColor: string;
  darkColor: string;
}

export const SOLID_WALLPAPER_PRESETS: SolidWallpaperPreset[] = [
  { id: 'solid-glacier', label: '冰川晴蓝', lightColor: '#E6F1FC', darkColor: '#0C1524' },
  { id: 'solid-mist', label: '雪雾极简', lightColor: '#EFF4F9', darkColor: '#0E1117' },
  { id: 'solid-ivory', label: '护眼柔雾', lightColor: '#EDF0EC', darkColor: '#13171B' },
  { id: 'solid-midnight', label: '深空静蓝', lightColor: '#DCE8F8', darkColor: '#080E1A' },
];

export interface TiebaPalette {
  isDark: boolean;
  cardOpacity: number;
  background: string;
  wallpaperOverlay: string;
  surface: string;
  surfaceAlt: string;
  card: string;
  glassBg: string;
  glassStrongBg: string;
  glassDockBg: string;
  glassBorder: string;
  glassRim: string;
  glassSheen: string;
  glassTopHighlight: string;
  dockActivePill: string;
  quoteBg: string;
  border: string;
  divider: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  textOutline: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  cyan: string;
  cyanSoft: string;
  gold: string;
  goldSoft: string;
  badgeTop: string;
  badgeTopSoft: string;
  badgeGood: string;
  badgeGoodSoft: string;
  danger: string;
  dangerSoft: string;
  success: string;
  successSoft: string;
  link: string;
  shadowColor: string;
}

function clampAlpha(v: number): number {
  return Number(Math.max(0.2, Math.min(0.98, v)).toFixed(2));
}

export function buildTiebaPalette(isDark: boolean, rawCardOpacity = DEFAULT_CARD_OPACITY): TiebaPalette {
  const op = clampCardOpacity(rawCardOpacity);
  const surfaceAlpha = clampAlpha(op + 0.12);
  const strongAlpha = clampAlpha(op + 0.10);
  const dockAlpha = clampAlpha(op + 0.08);
  const softAlpha = clampAlpha(op - 0.06);

  if (isDark) {
    return {
      isDark: true,
      cardOpacity: op,
      background: 'transparent',
      wallpaperOverlay: 'rgba(6, 12, 24, 0.56)',
      surface: `rgba(14, 22, 36, ${surfaceAlpha})`,
      surfaceAlt: `rgba(26, 38, 58, ${softAlpha})`,
      card: `rgba(16, 25, 40, ${op})`,
      glassBg: `rgba(20, 31, 50, ${softAlpha})`,
      glassStrongBg: `rgba(18, 28, 46, ${strongAlpha})`,
      glassDockBg: `rgba(14, 22, 38, ${dockAlpha})`,
      glassBorder: 'rgba(176, 214, 255, 0.24)',
      glassRim: 'rgba(196, 226, 255, 0.22)',
      glassSheen: 'rgba(205, 232, 255, 0.08)',
      glassTopHighlight: 'rgba(210, 236, 255, 0.34)',
      dockActivePill: 'rgba(76, 154, 255, 0.26)',
      quoteBg: `rgba(24, 37, 58, ${softAlpha})`,
      border: 'rgba(160, 206, 255, 0.18)',
      divider: 'rgba(160, 206, 255, 0.13)',
      text: '#F2F7FF',
      textSecondary: '#C4D7F0',
      textMuted: '#8DA6C4',
      textOutline: 'rgba(4, 10, 20, 0.94)',
      accent: '#549BFF',
      accentSoft: 'rgba(84, 155, 255, 0.22)',
      accentText: '#FFFFFF',
      cyan: '#38BDF8',
      cyanSoft: 'rgba(56, 189, 248, 0.20)',
      gold: '#F0B64F',
      goldSoft: 'rgba(240, 182, 79, 0.20)',
      badgeTop: '#F87171',
      badgeTopSoft: 'rgba(248, 113, 113, 0.20)',
      badgeGood: '#34D399',
      badgeGoodSoft: 'rgba(52, 211, 153, 0.20)',
      danger: '#F87171',
      dangerSoft: 'rgba(248, 113, 113, 0.20)',
      success: '#34D399',
      successSoft: 'rgba(52, 211, 153, 0.20)',
      link: '#7CC0FF',
      shadowColor: '#000814',
    };
  }

  // Ice-Blue Glacier Liquid Glass Light Palette
  return {
    isDark: false,
    cardOpacity: op,
    background: 'transparent',
    wallpaperOverlay: 'rgba(220, 238, 255, 0.14)',
    surface: `rgba(235, 244, 253, ${surfaceAlpha})`,
    surfaceAlt: `rgba(216, 232, 248, ${softAlpha})`,
    card: `rgba(244, 249, 255, ${op})`,
    glassBg: `rgba(236, 245, 254, ${softAlpha})`,
    glassStrongBg: `rgba(244, 249, 255, ${strongAlpha})`,
    glassDockBg: `rgba(238, 246, 254, ${dockAlpha})`,
    glassBorder: 'rgba(255, 255, 255, 0.80)',
    glassRim: 'rgba(255, 255, 255, 0.74)',
    glassSheen: 'rgba(255, 255, 255, 0.30)',
    glassTopHighlight: 'rgba(255, 255, 255, 0.90)',
    dockActivePill: 'rgba(43, 109, 246, 0.16)',
    quoteBg: `rgba(224, 238, 252, ${softAlpha})`,
    border: 'rgba(186, 214, 244, 0.56)',
    divider: 'rgba(92, 134, 184, 0.20)',
    text: '#0F1B2D',
    textSecondary: '#314866',
    textMuted: '#5B7494',
    textOutline: 'rgba(248, 252, 255, 0.92)',
    accent: '#2B6DF6',
    accentSoft: 'rgba(43, 109, 246, 0.14)',
    accentText: '#FFFFFF',
    cyan: '#0284C7',
    cyanSoft: 'rgba(2, 132, 199, 0.14)',
    gold: '#C47E12',
    goldSoft: 'rgba(196, 126, 18, 0.15)',
    badgeTop: '#DC2626',
    badgeTopSoft: 'rgba(220, 38, 38, 0.13)',
    badgeGood: '#059669',
    badgeGoodSoft: 'rgba(5, 150, 105, 0.14)',
    danger: '#DC2626',
    dangerSoft: 'rgba(220, 38, 38, 0.14)',
    success: '#059669',
    successSoft: 'rgba(5, 150, 105, 0.14)',
    link: '#1D5FD6',
    shadowColor: '#13315C',
  };
}

export function getTextOutlineStyle(
  palette: TiebaPalette,
  strength: 'subtle' | 'normal' | 'strong' = 'normal'
) {
  const radius =
    strength === 'strong'
      ? palette.isDark
        ? 4.2
        : 3.2
      : strength === 'subtle'
        ? palette.isDark
          ? 2.0
          : 1.6
        : palette.isDark
          ? 3.0
          : 2.4;
  return {
    textShadowColor: palette.textOutline,
    textShadowOffset: { width: 0, height: 0.5 },
    textShadowRadius: radius,
  };
}

export function getCardShadow(palette: TiebaPalette, level: 'sm' | 'md' | 'glass' = 'sm') {
  if (level === 'glass') {
    return {
      elevation: palette.isDark ? 10 : 6,
      shadowColor: palette.shadowColor,
      shadowOpacity: palette.isDark ? 0.45 : 0.14,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 5 },
    };
  }
  if (palette.isDark) {
    return {
      elevation: level === 'md' ? 4 : 1,
      shadowColor: '#000000',
      shadowOpacity: level === 'md' ? 0.35 : 0.2,
      shadowRadius: level === 'md' ? 10 : 4,
      shadowOffset: { width: 0, height: 2 },
    };
  }
  if (level === 'md') {
    return {
      elevation: 3,
      shadowColor: palette.shadowColor,
      shadowOpacity: 0.08,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
    };
  }
  return {
    elevation: 1,
    shadowColor: palette.shadowColor,
    shadowOpacity: 0.05,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  };
}
