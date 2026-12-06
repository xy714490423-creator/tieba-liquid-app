import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { Animated, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

interface TabBarContextValue {
  tabBarVisible: boolean;
  tabBarAnim: Animated.Value;
  setTabBarShown: (visible: boolean) => void;
  recommendRefreshTick: number;
  triggerRecommendRefresh: () => void;
}

const TabBarContext = createContext<TabBarContextValue | null>(null);

export function TabBarProvider({ children }: { children: React.ReactNode }) {
  const [tabBarVisible, setTabBarVisible] = useState(true);
  const [recommendRefreshTick, setRecommendRefreshTick] = useState(0);
  const visibleRef = useRef(true);
  const tabBarAnim = useRef(new Animated.Value(1)).current;

  const setTabBarShown = useCallback(
    (visible: boolean) => {
      if (visibleRef.current === visible) return;
      visibleRef.current = visible;
      setTabBarVisible(visible);
      Animated.timing(tabBarAnim, {
        toValue: visible ? 1 : 0,
        duration: 185,
        useNativeDriver: true,
      }).start();
    },
    [tabBarAnim]
  );

  const triggerRecommendRefresh = useCallback(() => {
    setTabBarShown(true);
    setRecommendRefreshTick((t) => t + 1);
  }, [setTabBarShown]);

  return (
    <TabBarContext.Provider
      value={{
        tabBarVisible,
        tabBarAnim,
        setTabBarShown,
        recommendRefreshTick,
        triggerRecommendRefresh,
      }}
    >
      {children}
    </TabBarContext.Provider>
  );
}

export function useTabBar() {
  const ctx = useContext(TabBarContext);
  if (!ctx) {
    throw new Error('useTabBar must be used inside TabBarProvider');
  }
  return ctx;
}

/**
 * Scroll handler shared across all 5 main tabs:
 * - If content fits on screen (cannot scroll meaningfully), NEVER hides.
 * - When scrolling down past threshold, smoothly hides the floating bottom dock.
 * - When scrolling up, near top, or reaching bottom, smoothly reveals it.
 */
export function useTabBarScroll() {
  const ctx = useContext(TabBarContext);
  const lastYRef = useRef(0);

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!ctx) return;
      const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
      const y = Math.max(0, contentOffset.y);
      const layoutH = layoutMeasurement.height;
      const contentH = contentSize.height;
      const dy = y - lastYRef.current;
      lastYRef.current = y;

      // Non-scrollable or barely scrollable screens (e.g. collapsed Profile) stay visible
      if (contentH <= layoutH + 28) {
        ctx.setTabBarShown(true);
        return;
      }

      if (y <= 28 || y + layoutH >= contentH - 48) {
        ctx.setTabBarShown(true);
        return;
      }

      if (dy >= 14 && y > 48) {
        ctx.setTabBarShown(false);
      } else if (dy <= -10) {
        ctx.setTabBarShown(true);
      }
    },
    [ctx]
  );

  const resetScroll = useCallback(() => {
    lastYRef.current = 0;
    ctx?.setTabBarShown(true);
  }, [ctx]);

  return { onScroll, resetScroll };
}
