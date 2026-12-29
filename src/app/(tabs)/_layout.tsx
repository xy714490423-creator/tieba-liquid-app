import { Ionicons } from '@expo/vector-icons';
import { BlurTargetView, BlurView } from 'expo-blur';
import { Tabs } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlacierBackdrop } from '@/components/GlacierBackdrop';
import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import { TabBarProvider, useTabBar } from '@/context/TabBarContext';

type CustomTabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>>[0];

const TAB_ICONS: Record<
  string,
  { active: keyof typeof Ionicons.glyphMap; inactive: keyof typeof Ionicons.glyphMap; label: string }
> = {
  index: { active: 'sparkles', inactive: 'sparkles-outline', label: '推荐' },
  bars: { active: 'grid', inactive: 'grid-outline', label: '进吧' },
  history: { active: 'time', inactive: 'time-outline', label: '历史' },
  messages: { active: 'notifications', inactive: 'notifications-outline', label: '消息' },
  profile: { active: 'person-circle', inactive: 'person-circle-outline', label: '我的' },
};

const DOCK_ROW_PAD = 6;

function buildBarPropsSignature(p: CustomTabBarProps): string {
  const routesKey = p.state.routes
    .map((r) => `${r.key}:${r.name}:${String(p.descriptors[r.key]?.options?.title ?? '')}`)
    .join('|');
  return `${p.state.index}::${p.insets.bottom}::${routesKey}`;
}

function GlacierGlassTabBar({
  state,
  descriptors,
  navigateToTab,
  navigateRef,
  insets: tabInsets,
  blurTargetRef,
}: CustomTabBarProps & {
  navigateRef: React.MutableRefObject<CustomTabBarProps['navigateToTab'] | null>;
  blurTargetRef: React.RefObject<React.ComponentRef<typeof View> | null>;
}) {
  const { palette, isDark, unreadMsgCount } = useApp();
  const { tabBarVisible, tabBarAnim, setTabBarShown, triggerRecommendRefresh } = useTabBar();
  const lastRecommendTapRef = useRef(0);
  const safeInsets = useSafeAreaInsets();
  const bottomOffset = Math.max(10, Math.max(tabInsets.bottom, safeInsets.bottom) + 6);
  const [rowWidth, setRowWidth] = useState(0);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const count = Math.max(1, state.routes.length);
  const innerWidth = Math.max(0, rowWidth - DOCK_ROW_PAD * 2);
  const itemWidth = innerWidth / count;

  const pillX = useRef(new Animated.Value(0)).current;
  const pillReadyRef = useRef(false);
  const scaleAnimsRef = useRef<Animated.Value[]>(
    Array.from({ length: 6 }, (_, i) => new Animated.Value(i === state.index ? 1.08 : 1))
  );

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const showSub = Keyboard.addListener('keyboardDidShow', () => {
      setKeyboardOpen(true);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardOpen(false);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (itemWidth <= 0) return;
    const targetX = state.index * itemWidth;
    if (!pillReadyRef.current) {
      pillReadyRef.current = true;
      pillX.setValue(targetX);
    } else {
      Animated.spring(pillX, {
        toValue: targetX,
        stiffness: 280,
        damping: 24,
        mass: 0.72,
        useNativeDriver: true,
      }).start();
    }

    scaleAnimsRef.current.forEach((anim, idx) => {
      Animated.spring(anim, {
        toValue: idx === state.index ? 1.08 : 1,
        stiffness: 320,
        damping: 20,
        useNativeDriver: true,
      }).start();
    });
  }, [state.index, itemWidth, pillX]);

  useEffect(() => {
    setTabBarShown(true);
  }, [state.index, setTabBarShown]);

  const badgeLabel = unreadMsgCount > 99 ? '99+' : String(unreadMsgCount);
  const interactive = tabBarVisible && !keyboardOpen;

  return (
    <View
      pointerEvents={interactive ? 'box-none' : 'none'}
      style={[
        styles.dockFloatingWrap,
        { bottom: bottomOffset },
        keyboardOpen && styles.dockKeyboardHidden,
      ]}
    >
      <Animated.View
        pointerEvents={interactive ? 'box-none' : 'none'}
        style={{
          opacity: tabBarAnim,
          transform: [
            {
              translateY: tabBarAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [110, 0],
              }),
            },
          ],
        }}
      >
        <View
          style={[
            styles.dockGlassShell,
            getCardShadow(palette, 'glass'),
            { borderColor: palette.isDark ? palette.glassBorder : palette.glassRim },
          ]}
        >
          <BlurView
            blurTarget={blurTargetRef}
            blurMethod="dimezisBlurView"
            intensity={isDark ? 52 : 64}
            blurReductionFactor={4}
            tint={isDark ? 'dark' : 'light'}
            style={[styles.blurFill, { borderRadius: 30 }]}
          />

          <View
            pointerEvents="none"
            style={[
              styles.blurTint,
              {
                backgroundColor: palette.dockBlurTint,
              },
            ]}
          />
          <View
            pointerEvents="none"
            style={[styles.dockSheen, { backgroundColor: palette.glassSheen }]}
          />
          <View
            pointerEvents="none"
            style={[styles.dockTopSpecular, { backgroundColor: palette.glassTopHighlight }]}
          />

          <View
            style={styles.dockRow}
            onLayout={(e) => {
              const w = e.nativeEvent.layout.width;
              if (w > 0 && Math.abs(w - rowWidth) > 1) setRowWidth(w);
            }}
          >
            {itemWidth > 0 ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.slidingPill,
                  {
                    width: itemWidth,
                    backgroundColor: palette.dockActivePill,
                    borderColor: palette.glassRim,
                    transform: [{ translateX: pillX }],
                  },
                ]}
              />
            ) : null}

            {state.routes.map((route, index) => {
              const focused = state.index === index;
              const { options } = descriptors[route.key];
              const meta = TAB_ICONS[route.name] || {
                active: 'ellipse',
                inactive: 'ellipse-outline',
                label: options.title || route.name,
              };
              const scaleAnim = scaleAnimsRef.current[index] || scaleAnimsRef.current[0];
              const showBadge = route.name === 'messages' && unreadMsgCount > 0;

              return (
                <Pressable
                  key={route.key}
                  accessibilityRole="button"
                  accessibilityState={focused ? { selected: true } : {}}
                  onPress={() => {
                    if (!focused) {
                      lastRecommendTapRef.current = 0;
                      const navFn = navigateRef.current ?? navigateToTab;
                      navFn(route.key);
                    } else if (route.name === 'index') {
                      const now = Date.now();
                      if (now - lastRecommendTapRef.current <= 380) {
                        lastRecommendTapRef.current = 0;
                        triggerRecommendRefresh();
                      } else {
                        lastRecommendTapRef.current = now;
                      }
                    }
                  }}
                  style={({ pressed }) => [styles.dockItem, { opacity: pressed ? 0.78 : 1 }]}
                >
                  <Animated.View
                    style={[styles.dockItemInner, { transform: [{ scale: scaleAnim }] }]}
                  >
                    <View style={styles.iconWrap}>
                      <Ionicons
                        name={focused ? meta.active : meta.inactive}
                        size={21}
                        color={focused ? palette.accent : palette.textSecondary}
                      />
                      {showBadge ? (
                        <View
                          style={[
                            styles.unreadBadge,
                            {
                              backgroundColor: palette.danger,
                              borderColor: palette.surface,
                            },
                          ]}
                        >
                          <Text
                            style={[styles.unreadBadgeText, { color: palette.accentText }]}
                            numberOfLines={1}
                          >
                            {badgeLabel}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      style={[
                        styles.dockLabel,
                        {
                          color: focused ? palette.accent : palette.textSecondary,
                          fontWeight: focused ? '700' : '500',
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {meta.label}
                    </Text>
                  </Animated.View>
                </Pressable>
              );
            })}
          </View>
        </View>
      </Animated.View>
    </View>
  );
}

function TabBarBridge({
  barProps,
  navigateRef,
  onSync,
}: {
  barProps: CustomTabBarProps;
  navigateRef: React.MutableRefObject<CustomTabBarProps['navigateToTab'] | null>;
  onSync: (p: CustomTabBarProps) => void;
}) {
  navigateRef.current = barProps.navigateToTab;
  const latestPropsRef = useRef(barProps);
  latestPropsRef.current = barProps;
  const lastSigRef = useRef<string>('');
  const sig = buildBarPropsSignature(barProps);

  useEffect(() => {
    if (lastSigRef.current === sig) return;
    lastSigRef.current = sig;
    onSync(latestPropsRef.current);
  }, [sig, onSync]);

  return null;
}

export default function TabsLayout() {
  const { palette } = useApp();
  const blurTargetRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const navigateRef = useRef<CustomTabBarProps['navigateToTab'] | null>(null);
  const [barProps, setBarProps] = useState<CustomTabBarProps | null>(null);

  const syncBarProps = useCallback((next: CustomTabBarProps) => {
    setBarProps((prev) => {
      if (prev && buildBarPropsSignature(prev) === buildBarPropsSignature(next)) {
        return prev;
      }
      return next;
    });
  }, []);

  const renderTabBar = useCallback(
    (props: CustomTabBarProps) => (
      <TabBarBridge barProps={props} navigateRef={navigateRef} onSync={syncBarProps} />
    ),
    [syncBarProps]
  );

  return (
    <TabBarProvider>
      <View style={{ flex: 1 }}>
        <BlurTargetView ref={blurTargetRef} style={{ flex: 1 }}>
          <GlacierBackdrop />
          <Tabs
            tabBar={renderTabBar}
            screenOptions={{
              animation: 'none',
              sceneStyle: { backgroundColor: 'transparent' },
              headerStyle: { backgroundColor: palette.surface },
              headerTintColor: palette.text,
              headerTitleStyle: { fontWeight: '700', fontSize: 18 },
              headerShadowVisible: false,
            }}
          >
            <Tabs.Screen name="index" options={{ title: '推荐', headerShown: false }} />
            <Tabs.Screen name="bars" options={{ title: '进吧', headerShown: false }} />
            <Tabs.Screen name="history" options={{ title: '历史', headerTitle: '历史浏览' }} />
            <Tabs.Screen name="messages" options={{ title: '消息', headerTitle: '回复与提醒' }} />
            <Tabs.Screen name="profile" options={{ title: '我的', headerTitle: '账号与主题' }} />
          </Tabs>
        </BlurTargetView>

        {barProps ? (
          <GlacierGlassTabBar
            {...barProps}
            navigateRef={navigateRef}
            blurTargetRef={blurTargetRef}
          />
        ) : null}
      </View>
    </TabBarProvider>
  );
}

const styles = StyleSheet.create({
  dockFloatingWrap: {
    position: 'absolute',
    left: 14,
    right: 14,
    zIndex: 30,
  },
  dockKeyboardHidden: {
    opacity: 0,
    transform: [{ translateY: 200 }],
  },
  dockGlassShell: {
    width: '100%',
    borderRadius: 30,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  blurFill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  blurTint: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  dockSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '44%',
  },
  dockTopSpecular: {
    position: 'absolute',
    top: 0,
    left: 20,
    right: 20,
    height: 1,
  },
  dockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: DOCK_ROW_PAD,
    paddingVertical: 5,
    position: 'relative',
  },
  slidingPill: {
    position: 'absolute',
    top: 5,
    bottom: 5,
    left: DOCK_ROW_PAD,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
  },
  dockItem: {
    flex: 1,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  dockItemInner: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  iconWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    width: 30,
    height: 24,
  },
  unreadBadge: {
    position: 'absolute',
    top: -5,
    right: -10,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: 8.5,
    borderWidth: 1.4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadBadgeText: {
    fontSize: 9.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    lineHeight: 11,
  },
  dockLabel: {
    width: '100%',
    textAlign: 'center',
    fontSize: 10.5,
  },
});
