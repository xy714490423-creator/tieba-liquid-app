export type WallpaperPresetId =
  | 'wall-glacier'
  | 'wall-starlight'
  | 'wall-cyber'
  | 'wall-cozy'
  | 'wall-warm-sunset'
  | 'wall-warm-amber'
  | 'solid-glacier'
  | 'solid-mist'
  | 'solid-ivory'
  | 'solid-midnight'
  | 'solid-warm-apricot'
  | 'solid-warm-cocoa';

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
  isWarm?: boolean;
}

export const SOLID_WALLPAPER_PRESETS: SolidWallpaperPreset[] = [
  { id: 'solid-glacier', label: '冰川晴蓝', lightColor: '#E6F1FC', darkColor: '#0C1524' },
  { id: 'solid-mist', label: '雪雾极简', lightColor: '#EFF4F9', darkColor: '#0E1117' },
  { id: 'solid-ivory', label: '护眼柔雾', lightColor: '#EDF0EC', darkColor: '#13171B' },
  { id: 'solid-midnight', label: '深空静蓝', lightColor: '#DCE8F8', darkColor: '#080E1A' },
  {
    id: 'solid-warm-apricot',
    label: '暖杏纸色',
    lightColor: '#F5E9D6',
    darkColor: '#1E1610',
    isWarm: true,
  },
  {
    id: 'solid-warm-cocoa',
    label: '深焙可可',
    lightColor: '#EDDFCA',
    darkColor: '#140F0B',
    isWarm: true,
  },
];

export type ResolvedThemeTone = 'light' | 'dark' | 'warm-light' | 'warm-dark';

export interface TiebaPalette {
  tone: ResolvedThemeTone;
  isDark: boolean;
  isWarm: boolean;
  cardOpacity: number;
  background: string;
  wallpaperOverlay: string;
  surface: string;
  surfaceAlt: string;
  card: string;
  modalBg: string;
  glassBg: string;
  glassStrongBg: string;
  glassDockBg: string;
  dockBlurTint: string;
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

export function buildTiebaPalette(
  toneOrIsDark: boolean | ResolvedThemeTone,
  rawCardOpacity = DEFAULT_CARD_OPACITY
): TiebaPalette {
  const tone: ResolvedThemeTone =
    typeof toneOrIsDark === 'boolean' ? (toneOrIsDark ? 'dark' : 'light') : toneOrIsDark;
  const op = clampCardOpacity(rawCardOpacity);
  const surfaceAlpha = clampAlpha(op + 0.12);
  const strongAlpha = clampAlpha(op + 0.12);
  const dockAlpha = clampAlpha(op + 0.08);
  const softAlpha = clampAlpha(op - 0.06);

  if (tone === 'warm-dark') {
    // Low-Blue-Light Warm Amber Night Reading Palette
    return {
      tone: 'warm-dark',
      isDark: true,
      isWarm: true,
      cardOpacity: op,
      background: 'transparent',
      wallpaperOverlay: 'rgba(18, 11, 6, 0.62)',
      surface: `rgba(28, 20, 14, ${surfaceAlpha})`,
      surfaceAlt: `rgba(42, 31, 22, ${softAlpha})`,
      card: `rgba(30, 22, 16, ${op})`,
      modalBg: 'rgba(29, 21, 15, 0.96)',
      glassBg: `rgba(36, 26, 18, ${softAlpha})`,
      glassStrongBg: `rgba(34, 24, 17, ${strongAlpha})`,
      glassDockBg: `rgba(26, 18, 13, ${dockAlpha})`,
      dockBlurTint: 'rgba(28, 19, 13, 0.56)',
      glassBorder: 'rgba(245, 204, 150, 0.24)',
      glassRim: 'rgba(248, 214, 168, 0.22)',
      glassSheen: 'rgba(255, 222, 176, 0.07)',
      glassTopHighlight: 'rgba(255, 226, 182, 0.30)',
      dockActivePill: 'rgba(232, 155, 72, 0.26)',
      quoteBg: `rgba(44, 33, 24, ${softAlpha})`,
      border: 'rgba(236, 192, 138, 0.18)',
      divider: 'rgba(236, 192, 138, 0.13)',
      text: '#F5EAD8',
      textSecondary: '#D4BFA3',
      textMuted: '#9E876C',
      textOutline: 'rgba(14, 8, 4, 0.94)',
      accent: '#E89B48',
      accentSoft: 'rgba(232, 155, 72, 0.22)',
      accentText: '#1F1308',
      cyan: '#D9A05B',
      cyanSoft: 'rgba(217, 160, 91, 0.20)',
      gold: '#F2B950',
      goldSoft: 'rgba(242, 185, 80, 0.22)',
      badgeTop: '#F07462',
      badgeTopSoft: 'rgba(240, 116, 98, 0.20)',
      badgeGood: '#72C48A',
      badgeGoodSoft: 'rgba(114, 196, 138, 0.20)',
      danger: '#F07462',
      dangerSoft: 'rgba(240, 116, 98, 0.20)',
      success: '#72C48A',
      successSoft: 'rgba(114, 196, 138, 0.20)',
      link: '#F2B26B',
      shadowColor: '#0A0603',
    };
  }

  if (tone === 'warm-light') {
    // Anti-Blue-Light Warm Apricot Paper Light Palette
    return {
      tone: 'warm-light',
      isDark: false,
      isWarm: true,
      cardOpacity: op,
      background: 'transparent',
      wallpaperOverlay: 'rgba(255, 232, 198, 0.16)',
      surface: `rgba(250, 240, 224, ${surfaceAlpha})`,
      surfaceAlt: `rgba(242, 227, 204, ${softAlpha})`,
      card: `rgba(255, 248, 237, ${op})`,
      modalBg: 'rgba(255, 249, 240, 0.96)',
      glassBg: `rgba(252, 242, 228, ${softAlpha})`,
      glassStrongBg: `rgba(255, 248, 238, ${strongAlpha})`,
      glassDockBg: `rgba(252, 243, 229, ${dockAlpha})`,
      dockBlurTint: 'rgba(253, 242, 225, 0.56)',
      glassBorder: 'rgba(255, 248, 236, 0.86)',
      glassRim: 'rgba(255, 244, 226, 0.78)',
      glassSheen: 'rgba(255, 250, 240, 0.28)',
      glassTopHighlight: 'rgba(255, 252, 246, 0.90)',
      dockActivePill: 'rgba(196, 102, 28, 0.16)',
      quoteBg: `rgba(244, 230, 208, ${softAlpha})`,
      border: 'rgba(218, 186, 148, 0.52)',
      divider: 'rgba(164, 122, 78, 0.18)',
      text: '#2C1D11',
      textSecondary: '#5D4430',
      textMuted: '#8A6D53',
      textOutline: 'rgba(255, 249, 240, 0.92)',
      accent: '#C4661C',
      accentSoft: 'rgba(196, 102, 28, 0.14)',
      accentText: '#FFFFFF',
      cyan: '#B4691E',
      cyanSoft: 'rgba(180, 105, 30, 0.14)',
      gold: '#B8750D',
      goldSoft: 'rgba(184, 117, 13, 0.16)',
      badgeTop: '#C94432',
      badgeTopSoft: 'rgba(201, 68, 50, 0.13)',
      badgeGood: '#2F855A',
      badgeGoodSoft: 'rgba(47, 133, 90, 0.14)',
      danger: '#C94432',
      dangerSoft: 'rgba(201, 68, 50, 0.14)',
      success: '#2F855A',
      successSoft: 'rgba(47, 133, 90, 0.14)',
      link: '#B65812',
      shadowColor: '#4A2C12',
    };
  }

  if (tone === 'dark') {
    return {
      tone: 'dark',
      isDark: true,
      isWarm: false,
      cardOpacity: op,
      background: 'transparent',
      wallpaperOverlay: 'rgba(6, 12, 24, 0.56)',
      surface: `rgba(14, 22, 36, ${surfaceAlpha})`,
      surfaceAlt: `rgba(26, 38, 58, ${softAlpha})`,
      card: `rgba(16, 25, 40, ${op})`,
      modalBg: 'rgba(16, 25, 40, 0.96)',
      glassBg: `rgba(20, 31, 50, ${softAlpha})`,
      glassStrongBg: `rgba(18, 28, 46, ${strongAlpha})`,
      glassDockBg: `rgba(14, 22, 38, ${dockAlpha})`,
      dockBlurTint: 'rgba(14, 24, 42, 0.44)',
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
    tone: 'light',
    isDark: false,
    isWarm: false,
    cardOpacity: op,
    background: 'transparent',
    wallpaperOverlay: 'rgba(220, 238, 255, 0.14)',
    surface: `rgba(235, 244, 253, ${surfaceAlpha})`,
    surfaceAlt: `rgba(216, 232, 248, ${softAlpha})`,
    card: `rgba(244, 249, 255, ${op})`,
    modalBg: 'rgba(245, 250, 255, 0.96)',
    glassBg: `rgba(236, 245, 254, ${softAlpha})`,
    glassStrongBg: `rgba(244, 249, 255, ${strongAlpha})`,
    glassDockBg: `rgba(238, 246, 254, ${dockAlpha})`,
    dockBlurTint: 'rgba(238, 247, 255, 0.48)',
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

/**
 * Android renders a grey/white shadow fill behind translucent views whenever elevation > 0.
 * Keeping elevation = 0 for translucent cards eliminates the "inner white box bleed" artifact.
 */
export function getCardShadow(palette: TiebaPalette, level: 'sm' | 'md' | 'glass' = 'sm') {
  const isTranslucent = palette.cardOpacity < 0.96;

  if (level === 'glass') {
    return {
      elevation: isTranslucent ? 0 : palette.isDark ? 10 : 6,
      shadowColor: palette.shadowColor,
      shadowOpacity: palette.isDark ? 0.42 : 0.12,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 4 },
    };
  }
  if (palette.isDark) {
    return {
      elevation: isTranslucent ? 0 : level === 'md' ? 4 : 1,
      shadowColor: '#000000',
      shadowOpacity: level === 'md' ? 0.32 : 0.18,
      shadowRadius: level === 'md' ? 8 : 4,
      shadowOffset: { width: 0, height: 2 },
    };
  }
  if (level === 'md') {
    return {
      elevation: isTranslucent ? 0 : 3,
      shadowColor: palette.shadowColor,
      shadowOpacity: 0.08,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
    };
  }
  return {
    elevation: isTranslucent ? 0 : 1,
    shadowColor: palette.shadowColor,
    shadowOpacity: 0.05,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  };
}
