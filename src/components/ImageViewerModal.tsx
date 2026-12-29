import { Ionicons } from '@expo/vector-icons';
import { Paths } from 'expo-file-system';
import { Image as ExpoImage } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  type LayoutChangeEvent,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  useExclusiveGestures,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { useApp } from '@/context/AppContext';
import { isSafeHttpUrl } from '@/services/tiebaHelpers';
import { saveImageToGalleryNative } from '../../modules/tieba-cookie-bridge';

const MIN_SCALE = 1;
const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.6;
const IMAGE_BOX_HEIGHT_RATIO = 0.88;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function normalizeDirUri(uri: string): string {
  return `${uri.replace(/\/+$/, '')}/`;
}

function isAllowedImageSource(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return false;
  if (isSafeHttpUrl(trimmed)) return true;
  if (/^file:\/\//i.test(trimmed)) {
    if (trimmed.includes('..') || /%2e/i.test(trimmed)) return false;
    try {
      const cacheUri = normalizeDirUri(Paths.cache.uri);
      const docUri = normalizeDirUri(Paths.document.uri);
      const apkUpdatesUri = `${cacheUri}apk-updates/`;
      if (trimmed.startsWith(apkUpdatesUri)) return false;
      return trimmed.startsWith(cacheUri) || trimmed.startsWith(docUri);
    } catch {
      return false;
    }
  }
  return false;
}

async function ensureLegacyGalleryWritePermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const apiLevel =
    typeof Platform.Version === 'number' ? Platform.Version : Number(Platform.Version);
  if (!Number.isFinite(apiLevel) || apiLevel >= 29) return true;
  try {
    const already = await PermissionsAndroid.check(
      PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE
    );
    if (already) return true;
    const res = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE,
      {
        title: '需要存储权限',
        message: 'Android 9 及以下设备保存图片到相册需要写入存储权限。',
        buttonPositive: '允许',
        buttonNegative: '拒绝',
      }
    );
    return res === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

export function ImageViewerModal({
  url,
  onClose,
}: {
  url: string | null;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const { addFavoriteSticker } = useApp();

  const [saving, setSaving] = useState<'gallery' | 'sticker' | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isZoomed, setIsZoomed] = useState(false);
  const [imgLoading, setImgLoading] = useState(false);
  const [imgError, setImgError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const stageSizeRef = useRef({ width: win.width, height: win.height });
  stageSizeRef.current = {
    width: stageSizeRef.current.width > 0 ? stageSizeRef.current.width : win.width,
    height: stageSizeRef.current.height > 0 ? stageSizeRef.current.height : win.height,
  };
  const imgNaturalSizeRef = useRef<{ width: number; height: number } | null>(null);

  const mountedRef = useRef(true);
  const urlEpochRef = useRef(0);
  const savingRef = useRef(false);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scaleAnim = useRef(new Animated.Value(1)).current;
  const txAnim = useRef(new Animated.Value(0)).current;
  const tyAnim = useRef(new Animated.Value(0)).current;

  const zoomRef = useRef({
    scale: 1,
    tx: 0,
    ty: 0,
    pinchStartScale: 1,
    pinchStartTx: 0,
    pinchStartTy: 0,
    pinchStartFx: 0,
    pinchStartFy: 0,
    pinchBaseEventScale: 1,
    pinchInitialized: false,
    pinchNeedsReanchor: false,
    panStartTx: 0,
    panStartTy: 0,
    panStartEx: 0,
    panStartEy: 0,
    panInitialized: false,
    isPinching: false,
  });

  const clearFeedbackTimer = useCallback(() => {
    if (feedbackTimerRef.current !== null) {
      clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearFeedbackTimer();
    };
  }, [clearFeedbackTimer]);

  const getPanBounds = useCallback((scale: number): { maxTx: number; maxTy: number } => {
    const { width: stageW, height: stageH } = stageSizeRef.current;
    if (scale <= 1.01 || stageW <= 0 || stageH <= 0) {
      return { maxTx: 0, maxTy: 0 };
    }
    const boxW = stageW;
    const boxH = stageH * IMAGE_BOX_HEIGHT_RATIO;
    const nat = imgNaturalSizeRef.current;
    let renderedW = boxW;
    let renderedH = boxH;
    if (nat && nat.width > 0 && nat.height > 0) {
      const fit = Math.min(boxW / nat.width, boxH / nat.height);
      renderedW = nat.width * fit;
      renderedH = nat.height * fit;
    }
    const maxTx = Math.max(0, (renderedW * scale - stageW) / 2);
    const maxTy = Math.max(0, (renderedH * scale - stageH) / 2);
    return { maxTx, maxTy };
  }, []);

  const syncZoomIndicator = useCallback((nextScale: number) => {
    const zoomed = nextScale > 1.05;
    setIsZoomed((prev) => (prev === zoomed ? prev : zoomed));
  }, []);

  const applyTransformImmediate = useCallback(
    (scale: number, tx: number, ty: number) => {
      zoomRef.current.scale = scale;
      zoomRef.current.tx = tx;
      zoomRef.current.ty = ty;
      scaleAnim.setValue(scale);
      txAnim.setValue(tx);
      tyAnim.setValue(ty);
      syncZoomIndicator(scale);
    },
    [scaleAnim, syncZoomIndicator, txAnim, tyAnim]
  );

  const animateToTransform = useCallback(
    (scale: number, tx: number, ty: number) => {
      zoomRef.current.scale = scale;
      zoomRef.current.tx = tx;
      zoomRef.current.ty = ty;
      syncZoomIndicator(scale);
      Animated.parallel([
        Animated.spring(scaleAnim, {
          toValue: scale,
          useNativeDriver: true,
          friction: 8,
          tension: 75,
        }),
        Animated.spring(txAnim, {
          toValue: tx,
          useNativeDriver: true,
          friction: 8,
          tension: 75,
        }),
        Animated.spring(tyAnim, {
          toValue: ty,
          useNativeDriver: true,
          friction: 8,
          tension: 75,
        }),
      ]).start();
    },
    [scaleAnim, syncZoomIndicator, txAnim, tyAnim]
  );

  const resetZoom = useCallback(
    (animated = true) => {
      zoomRef.current.isPinching = false;
      zoomRef.current.pinchInitialized = false;
      zoomRef.current.pinchNeedsReanchor = false;
      zoomRef.current.pinchBaseEventScale = 1;
      zoomRef.current.panInitialized = false;
      if (animated) {
        animateToTransform(1, 0, 0);
      } else {
        applyTransformImmediate(1, 0, 0);
      }
    },
    [animateToTransform, applyTransformImmediate]
  );

  useEffect(() => {
    urlEpochRef.current += 1;
    clearFeedbackTimer();
    savingRef.current = false;
    setSaving(null);
    setFeedback(null);
    setImgError(null);
    setRetryNonce(0);
    imgNaturalSizeRef.current = null;
    setImgLoading(Boolean(url));
    resetZoom(false);
  }, [url, resetZoom, clearFeedbackTimer]);

  const onStageLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0) {
      stageSizeRef.current = { width, height };
    }
  }, []);

  const pinchConfig = useMemo(
    () => ({
      disableReanimated: true as const,
      runOnJS: true,
      onBegin: () => {
        const z = zoomRef.current;
        z.isPinching = true;
        z.pinchInitialized = false;
        z.pinchNeedsReanchor = false;
        z.pinchBaseEventScale = 1;
        z.panInitialized = false;
        z.pinchStartScale = z.scale;
        z.pinchStartTx = z.tx;
        z.pinchStartTy = z.ty;
      },
      onUpdate: (e: {
        scale: number;
        focalX: number;
        focalY: number;
        numberOfPointers: number;
      }) => {
        const z = zoomRef.current;
        if (e.numberOfPointers < 2) {
          z.pinchNeedsReanchor = true;
          return;
        }
        if (
          !Number.isFinite(e.scale) ||
          e.scale <= 0.001 ||
          !Number.isFinite(e.focalX) ||
          !Number.isFinite(e.focalY)
        ) {
          return;
        }

        const { width, height } = stageSizeRef.current;
        const cx = width / 2;
        const cy = height / 2;
        const fx = e.focalX - cx;
        const fy = e.focalY - cy;

        if (!z.pinchInitialized || z.pinchNeedsReanchor) {
          z.pinchInitialized = true;
          z.pinchNeedsReanchor = false;
          z.pinchStartScale = z.scale;
          z.pinchStartTx = z.tx;
          z.pinchStartTy = z.ty;
          z.pinchStartFx = fx;
          z.pinchStartFy = fy;
          z.pinchBaseEventScale = e.scale;
          return;
        }

        const baseScale = Math.max(0.001, z.pinchBaseEventScale);
        const relativeScale = e.scale / baseScale;
        const nextScale = clamp(z.pinchStartScale * relativeScale, 0.72, MAX_SCALE * 1.12);
        const ratio = nextScale / Math.max(0.1, z.pinchStartScale);
        const nextTx = fx - ratio * (z.pinchStartFx - z.pinchStartTx);
        const nextTy = fy - ratio * (z.pinchStartFy - z.pinchStartTy);
        applyTransformImmediate(nextScale, nextTx, nextTy);
      },
      onFinalize: () => {
        const z = zoomRef.current;
        z.isPinching = false;
        z.pinchInitialized = false;
        z.pinchNeedsReanchor = false;
        z.pinchBaseEventScale = 1;
        z.panInitialized = false;
        if (z.scale <= 1.03) {
          animateToTransform(1, 0, 0);
        } else {
          const clampedScale = clamp(z.scale, MIN_SCALE, MAX_SCALE);
          const { maxTx, maxTy } = getPanBounds(clampedScale);
          const clampedTx = clamp(z.tx, -maxTx, maxTx);
          const clampedTy = clamp(z.ty, -maxTy, maxTy);
          animateToTransform(clampedScale, clampedTx, clampedTy);
        }
      },
    }),
    [animateToTransform, applyTransformImmediate, getPanBounds]
  );

  const panConfig = useMemo(
    () => ({
      disableReanimated: true as const,
      runOnJS: true,
      maxPointers: 1,
      minDistance: 8,
      onBegin: () => {
        const z = zoomRef.current;
        z.panInitialized = false;
        z.panStartTx = z.tx;
        z.panStartTy = z.ty;
        z.panStartEx = 0;
        z.panStartEy = 0;
      },
      onUpdate: (e: { translationX: number; translationY: number }) => {
        const z = zoomRef.current;
        if (z.isPinching || z.scale <= 1.02) {
          z.panInitialized = false;
          return;
        }
        if (!z.panInitialized) {
          z.panInitialized = true;
          z.panStartTx = z.tx;
          z.panStartTy = z.ty;
          z.panStartEx = e.translationX;
          z.panStartEy = e.translationY;
          return;
        }
        const dx = e.translationX - z.panStartEx;
        const dy = e.translationY - z.panStartEy;
        const { maxTx, maxTy } = getPanBounds(z.scale);
        const nextTx = clamp(z.panStartTx + dx, -maxTx, maxTx);
        const nextTy = clamp(z.panStartTy + dy, -maxTy, maxTy);
        applyTransformImmediate(z.scale, nextTx, nextTy);
      },
      onFinalize: () => {
        const z = zoomRef.current;
        z.panInitialized = false;
        if (z.isPinching) return;
        if (z.scale <= 1.02) {
          if (z.tx !== 0 || z.ty !== 0) {
            animateToTransform(1, 0, 0);
          }
          return;
        }
        const { maxTx, maxTy } = getPanBounds(z.scale);
        const clampedTx = clamp(z.tx, -maxTx, maxTx);
        const clampedTy = clamp(z.ty, -maxTy, maxTy);
        if (clampedTx !== z.tx || clampedTy !== z.ty) {
          animateToTransform(z.scale, clampedTx, clampedTy);
        }
      },
    }),
    [animateToTransform, applyTransformImmediate, getPanBounds]
  );

  const doubleTapConfig = useMemo(
    () => ({
      disableReanimated: true as const,
      runOnJS: true,
      numberOfTaps: 2,
      maxDelay: 250,
      maxDistance: 28,
      onDeactivate: (e: { canceled: boolean; x: number; y: number }) => {
        if (e.canceled) return;
        const z = zoomRef.current;
        const { width, height } = stageSizeRef.current;
        if (z.scale > 1.08) {
          animateToTransform(1, 0, 0);
        } else {
          const fx = e.x - width / 2;
          const fy = e.y - height / 2;
          const { maxTx, maxTy } = getPanBounds(DOUBLE_TAP_SCALE);
          const targetTx = clamp(-fx * (DOUBLE_TAP_SCALE - 1), -maxTx, maxTx);
          const targetTy = clamp(-fy * (DOUBLE_TAP_SCALE - 1), -maxTy, maxTy);
          animateToTransform(DOUBLE_TAP_SCALE, targetTx, targetTy);
        }
      },
    }),
    [animateToTransform, getPanBounds]
  );

  const singleTapConfig = useMemo(
    () => ({
      disableReanimated: true as const,
      runOnJS: true,
      numberOfTaps: 1,
      maxDuration: 260,
      maxDistance: 16,
      onDeactivate: (e: { canceled: boolean }) => {
        if (e.canceled) return;
        if (zoomRef.current.scale <= 1.05) {
          onClose();
        }
      },
    }),
    [onClose]
  );

  const pinchGesture = usePinchGesture(pinchConfig);
  const panGesture = usePanGesture(panConfig);
  const doubleTapGesture = useTapGesture(doubleTapConfig);
  const singleTapGesture = useTapGesture(singleTapConfig);
  const tapComposed = useExclusiveGestures(doubleTapGesture, singleTapGesture);
  const transformComposed = useSimultaneousGestures(pinchGesture, panGesture);
  const viewerGesture = useSimultaneousGestures(transformComposed, tapComposed);

  const showFeedback = useCallback(
    (msg: string) => {
      if (!mountedRef.current) return;
      clearFeedbackTimer();
      setFeedback(msg);
      feedbackTimerRef.current = setTimeout(() => {
        feedbackTimerRef.current = null;
        if (mountedRef.current) {
          setFeedback((cur) => (cur === msg ? null : cur));
        }
      }, 2200);
    },
    [clearFeedbackTimer]
  );

  if (!url) return null;

  const handleSaveGallery = async () => {
    if (savingRef.current) return;
    const targetUrl = url.trim();
    if (!isAllowedImageSource(targetUrl)) {
      showFeedback('不支持保存该来源的图片地址');
      return;
    }

    const epoch = urlEpochRef.current;
    savingRef.current = true;
    setSaving('gallery');
    try {
      const hasPerm = await ensureLegacyGalleryWritePermission();
      if (!mountedRef.current || urlEpochRef.current !== epoch) return;
      if (!hasPerm) {
        showFeedback('未授予存储权限，无法保存到相册');
        return;
      }
      await saveImageToGalleryNative(targetUrl);
      if (!mountedRef.current || urlEpochRef.current !== epoch) return;
      showFeedback('已保存到系统相册 (TiebaLiquid)');
    } catch (err) {
      if (mountedRef.current && urlEpochRef.current === epoch) {
        showFeedback(err instanceof Error ? err.message : '保存失败');
      }
    } finally {
      if (urlEpochRef.current === epoch) {
        savingRef.current = false;
        if (mountedRef.current) setSaving(null);
      }
    }
  };

  const handleAddSticker = async () => {
    if (savingRef.current) return;
    const targetUrl = url.trim();
    if (!isAllowedImageSource(targetUrl)) {
      showFeedback('不支持收藏该来源的图片地址');
      return;
    }

    const epoch = urlEpochRef.current;
    savingRef.current = true;
    setSaving('sticker');
    try {
      const res = await addFavoriteSticker(targetUrl);
      if (!mountedRef.current || urlEpochRef.current !== epoch) return;
      showFeedback(res.duplicate ? '已在收藏表情库中' : '已添加到 ❤️ 收藏表情库');
    } catch (err) {
      if (mountedRef.current && urlEpochRef.current === epoch) {
        showFeedback(err instanceof Error ? err.message : '添加失败');
      }
    } finally {
      if (urlEpochRef.current === epoch) {
        savingRef.current = false;
        if (mountedRef.current) setSaving(null);
      }
    }
  };

  const handleRetryImage = () => {
    imgNaturalSizeRef.current = null;
    setImgError(null);
    setImgLoading(true);
    setRetryNonce((n) => n + 1);
  };

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <GestureHandlerRootView style={styles.modalRoot}>
        <View style={styles.backdrop}>
          <GestureDetector gesture={viewerGesture}>
            <View style={styles.imgHost} onLayout={onStageLayout} collapsable={false}>
              <Animated.View
                style={[
                  styles.animatedStage,
                  {
                    transform: [
                      { translateX: txAnim },
                      { translateY: tyAnim },
                      { scale: scaleAnim },
                    ],
                  },
                ]}
              >
                <ExpoImage
                  key={`${url}_${retryNonce}`}
                  source={{ uri: url }}
                  style={styles.img}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                  onLoad={(e) => {
                    if (!mountedRef.current) return;
                    setImgLoading(false);
                    setImgError(null);
                    if (e.source?.width > 0 && e.source?.height > 0) {
                      imgNaturalSizeRef.current = {
                        width: e.source.width,
                        height: e.source.height,
                      };
                    }
                  }}
                  onError={() => {
                    if (!mountedRef.current) return;
                    setImgLoading(false);
                    setImgError('图片加载失败，可能网络波动或原图已失效');
                  }}
                />
              </Animated.View>
            </View>
          </GestureDetector>

          {imgLoading && !imgError ? (
            <View pointerEvents="none" style={styles.statusOverlay}>
              <View style={styles.statusCard}>
                <ActivityIndicator size="large" color="#FFFFFF" />
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={styles.statusText}>
                  正在加载原图…
                </Text>
              </View>
            </View>
          ) : null}

          {imgError ? (
            <View style={styles.statusOverlay}>
              <View style={styles.statusCard}>
                <Ionicons name="image-outline" size={32} color="rgba(255,255,255,0.8)" />
                <Text {...ANDROID_SAFE_TEXT_PROPS} style={styles.statusText}>
                  {imgError}
                </Text>
                <Pressable
                  onPress={handleRetryImage}
                  style={({ pressed }) => [
                    styles.retryBtn,
                    { opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <Ionicons name="refresh" size={14} color="#FFFFFF" />
                  <Text style={styles.retryBtnText}>重新加载</Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {isZoomed ? (
            <Pressable
              onPress={() => resetZoom(true)}
              style={[styles.resetZoomBtn, { top: Math.max(18, insets.top + 12) }]}
              hitSlop={10}
            >
              <Ionicons name="contract-outline" size={15} color="#FFFFFF" />
              <Text style={styles.resetZoomText}>还原</Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={onClose}
            style={[styles.closeBtn, { top: Math.max(16, insets.top + 10) }]}
            hitSlop={12}
          >
            <Ionicons name="close" size={24} color="#FFFFFF" />
          </Pressable>

          {feedback ? (
            <View
              pointerEvents="none"
              style={[styles.feedbackPill, { bottom: Math.max(82, insets.bottom + 72) }]}
            >
              <Text style={styles.feedbackText}>{feedback}</Text>
            </View>
          ) : null}

          <View style={[styles.actionBar, { bottom: Math.max(22, insets.bottom + 14) }]}>
            <Pressable
              disabled={Boolean(saving)}
              onPress={handleSaveGallery}
              style={({ pressed }) => [
                styles.actionPill,
                { opacity: pressed || saving ? 0.72 : 1 },
              ]}
            >
              {saving === 'gallery' ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons name="download-outline" size={16} color="#FFFFFF" />
              )}
              <Text style={styles.actionText}>保存到相册</Text>
            </Pressable>

            <Pressable
              disabled={Boolean(saving)}
              onPress={handleAddSticker}
              style={({ pressed }) => [
                styles.actionPill,
                { opacity: pressed || saving ? 0.72 : 1 },
              ]}
            >
              {saving === 'sticker' ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons name="heart" size={16} color="#FB7185" />
              )}
              <Text style={styles.actionText}>添加到表情</Text>
            </Pressable>
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 10, 20, 0.95)',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  statusOverlay: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    zIndex: 8,
  },
  statusCard: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 22,
    paddingVertical: 18,
    borderRadius: 18,
    backgroundColor: 'rgba(15, 23, 42, 0.84)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  statusText: {
    color: 'rgba(255, 255, 255, 0.9)',
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 19,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.32)',
    marginTop: 2,
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  resetZoomBtn: {
    position: 'absolute',
    left: 16,
    zIndex: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 36,
    paddingHorizontal: 13,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.26)',
  },
  resetZoomText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  closeBtn: {
    position: 'absolute',
    right: 16,
    zIndex: 10,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  imgHost: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  animatedStage: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  img: {
    width: '100%',
    height: '88%',
  },
  feedbackPill: {
    position: 'absolute',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.2)',
    zIndex: 10,
  },
  feedbackText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  actionBar: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    zIndex: 10,
  },
  actionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.24)',
  },
  actionText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
});
