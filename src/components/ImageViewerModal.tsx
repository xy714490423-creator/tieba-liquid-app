import { Ionicons } from '@expo/vector-icons';
import { Image as ExpoImage } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  type LayoutChangeEvent,
  Modal,
  Pressable,
  StyleSheet,
  Text,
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

import { useApp } from '@/context/AppContext';
import { saveImageToGalleryNative } from '../../modules/tieba-cookie-bridge';

const MIN_SCALE = 1;
const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.6;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function clampPan(offset: number, scale: number, viewportSize: number): number {
  if (scale <= 1.01 || viewportSize <= 0) return 0;
  const maxOffset = ((scale - 1) * viewportSize) / 2;
  return clamp(offset, -maxOffset, maxOffset);
}

export function ImageViewerModal({
  url,
  onClose,
}: {
  url: string | null;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { addFavoriteSticker } = useApp();
  const [saving, setSaving] = useState<'gallery' | 'sticker' | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isZoomed, setIsZoomed] = useState(false);

  const win = Dimensions.get('window');
  const stageSizeRef = useRef({ width: win.width, height: win.height });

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
    pinchInitialized: false,
    panStartTx: 0,
    panStartTy: 0,
    isPinching: false,
  });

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
      if (animated) {
        animateToTransform(1, 0, 0);
      } else {
        applyTransformImmediate(1, 0, 0);
      }
    },
    [animateToTransform, applyTransformImmediate]
  );

  useEffect(() => {
    resetZoom(false);
  }, [url, resetZoom]);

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
        z.pinchStartScale = z.scale;
        z.pinchStartTx = z.tx;
        z.pinchStartTy = z.ty;
      },
      onUpdate: (e: { scale: number; focalX: number; focalY: number }) => {
        const z = zoomRef.current;
        const { width, height } = stageSizeRef.current;
        const cx = width / 2;
        const cy = height / 2;
        const fx = e.focalX - cx;
        const fy = e.focalY - cy;

        if (!z.pinchInitialized) {
          z.pinchInitialized = true;
          z.pinchStartFx = fx;
          z.pinchStartFy = fy;
        }

        const nextScale = clamp(z.pinchStartScale * e.scale, 0.72, MAX_SCALE * 1.12);
        const ratio = nextScale / Math.max(0.1, z.pinchStartScale);
        const nextTx = fx - ratio * (z.pinchStartFx - z.pinchStartTx);
        const nextTy = fy - ratio * (z.pinchStartFy - z.pinchStartTy);
        applyTransformImmediate(nextScale, nextTx, nextTy);
      },
      onFinalize: () => {
        const z = zoomRef.current;
        z.isPinching = false;
        z.pinchInitialized = false;
        const { width, height } = stageSizeRef.current;
        if (z.scale <= 1.03) {
          animateToTransform(1, 0, 0);
        } else {
          const clampedScale = clamp(z.scale, MIN_SCALE, MAX_SCALE);
          const clampedTx = clampPan(z.tx, clampedScale, width);
          const clampedTy = clampPan(z.ty, clampedScale, height);
          animateToTransform(clampedScale, clampedTx, clampedTy);
        }
      },
    }),
    [animateToTransform, applyTransformImmediate]
  );

  const panConfig = useMemo(
    () => ({
      disableReanimated: true as const,
      runOnJS: true,
      minDistance: 8,
      onBegin: () => {
        const z = zoomRef.current;
        z.panStartTx = z.tx;
        z.panStartTy = z.ty;
      },
      onUpdate: (e: { translationX: number; translationY: number }) => {
        const z = zoomRef.current;
        if (z.isPinching || z.scale <= 1.02) return;
        const { width, height } = stageSizeRef.current;
        const nextTx = clampPan(z.panStartTx + e.translationX, z.scale, width);
        const nextTy = clampPan(z.panStartTy + e.translationY, z.scale, height);
        applyTransformImmediate(z.scale, nextTx, nextTy);
      },
      onFinalize: () => {
        const z = zoomRef.current;
        if (z.isPinching) return;
        if (z.scale <= 1.02) {
          if (z.tx !== 0 || z.ty !== 0) {
            animateToTransform(1, 0, 0);
          }
          return;
        }
        const { width, height } = stageSizeRef.current;
        const clampedTx = clampPan(z.tx, z.scale, width);
        const clampedTy = clampPan(z.ty, z.scale, height);
        if (clampedTx !== z.tx || clampedTy !== z.ty) {
          animateToTransform(z.scale, clampedTx, clampedTy);
        }
      },
    }),
    [animateToTransform, applyTransformImmediate]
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
          const targetTx = clampPan(-fx * (DOUBLE_TAP_SCALE - 1), DOUBLE_TAP_SCALE, width);
          const targetTy = clampPan(-fy * (DOUBLE_TAP_SCALE - 1), DOUBLE_TAP_SCALE, height);
          animateToTransform(DOUBLE_TAP_SCALE, targetTx, targetTy);
        }
      },
    }),
    [animateToTransform]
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

  if (!url) return null;

  const showFeedback = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => {
      setFeedback((cur) => (cur === msg ? null : cur));
    }, 2200);
  };

  const handleSaveGallery = async () => {
    if (saving) return;
    setSaving('gallery');
    try {
      await saveImageToGalleryNative(url);
      showFeedback('已保存到系统相册 (TiebaLiquid)');
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(null);
    }
  };

  const handleAddSticker = async () => {
    if (saving) return;
    setSaving('sticker');
    try {
      const res = await addFavoriteSticker(url);
      showFeedback(res.duplicate ? '已在收藏表情库中' : '已添加到 ❤️ 收藏表情库');
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : '添加失败');
    } finally {
      setSaving(null);
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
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
                  source={{ uri: url }}
                  style={styles.img}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                />
              </Animated.View>
            </View>
          </GestureDetector>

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
                { opacity: pressed ? 0.72 : 1 },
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
                { opacity: pressed ? 0.72 : 1 },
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
