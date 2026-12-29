import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { Animated, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

interface TabBarStateContextValue {
  tabBarVisible: boolean;
  tabBarAnim: Animated.Value;
  recommendRefreshTick: number;
}

interface TabBarActionsContextValue {
  setTabBarShown: (visible: boolean) => void;
  setTabBarVisible: (visible: boolean) => void;
  triggerRecommendRefresh: () => void;
  onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
  resetScroll: () => void;
}

interface TabBarContextValue extends TabBarStateContextValue {
  setTabBarShown: (visible: boolean) => void;
  setTabBarVisible: (visible: boolean) => void;
  triggerRecommendRefresh: () => void;
}

const TabBarStateContext = createContext<TabBarStateContextValue | null>(null);
const TabBarActionsContext = createContext<TabBarActionsContextValue | null>(null);

const NOOP_SET_VISIBLE = (_visible: boolean) => undefined;

export function TabBarProvider({ children }: { children: React.ReactNode }) {
  const [tabBarVisible, setTabBarVisibleState] = useState(true);
  const [recommendRefreshTick, setRecommendRefreshTick] = useState(0);
  const visibleRef = useRef(true);
  const tabBarAnim = useRef(new Animated.Value(1)).current;
  const sharedLastYRef = useRef(0);

  const setTabBarShown = useCallback(
    (visible: boolean) => {
      if (visibleRef.current === visible) return;
      visibleRef.current = visible;
      setTabBarVisibleState(visible);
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

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
      const y = Math.max(0, contentOffset.y);
      const layoutH = layoutMeasurement.height;
      const contentH = contentSize.height;
      const dy = y - sharedLastYRef.current;
      sharedLastYRef.current = y;

      if (contentH <= layoutH + 28) {
        setTabBarShown(true);
        return;
      }
      if (y <= 28 || y + layoutH >= contentH - 48) {
        setTabBarShown(true);
        return;
      }
      if (dy >= 14 && y > 48) {
        setTabBarShown(false);
      } else if (dy <= -10) {
        setTabBarShown(true);
      }
    },
    [setTabBarShown]
  );

  const resetScroll = useCallback(() => {
    sharedLastYRef.current = 0;
    setTabBarShown(true);
  }, [setTabBarShown]);

  const stateValue = useMemo<TabBarStateContextValue>(
    () => ({
      tabBarVisible,
      tabBarAnim,
      recommendRefreshTick,
    }),
    [tabBarVisible, tabBarAnim, recommendRefreshTick]
  );

  const actionsValue = useMemo<TabBarActionsContextValue>(
    () => ({
      setTabBarShown,
      setTabBarVisible: setTabBarShown,
      triggerRecommendRefresh,
      onScroll,
      resetScroll,
    }),
    [setTabBarShown, triggerRecommendRefresh, onScroll, resetScroll]
  );

  return (
    <TabBarActionsContext.Provider value={actionsValue}>
      <TabBarStateContext.Provider value={stateValue}>
        {children}
      </TabBarStateContext.Provider>
    </TabBarActionsContext.Provider>
  );
}

export function useTabBarState(): TabBarStateContextValue {
  const ctx = useContext(TabBarStateContext);
  if (!ctx) {
    throw new Error('useTabBarState must be used inside TabBarProvider');
  }
  return ctx;
}

export function useTabBarActions(): TabBarActionsContextValue {
  const ctx = useContext(TabBarActionsContext);
  if (!ctx) {
    throw new Error('useTabBarActions must be used inside TabBarProvider');
  }
  return ctx;
}

export function useTabBar(): TabBarContextValue {
  const state = useContext(TabBarStateContext);
  const actions = useContext(TabBarActionsContext);
  if (!state || !actions) {
    throw new Error('useTabBar must be used inside TabBarProvider');
  }
  return useMemo(
    () => ({
      tabBarVisible: state.tabBarVisible,
      tabBarAnim: state.tabBarAnim,
      recommendRefreshTick: state.recommendRefreshTick,
      setTabBarShown: actions.setTabBarShown,
      setTabBarVisible: actions.setTabBarVisible,
      triggerRecommendRefresh: actions.triggerRecommendRefresh,
    }),
    [state, actions]
  );
}

/**
 * Scroll handler shared across all 5 main tabs:
 * - Subscribes ONLY to permanently-stable TabBarActionsContext so toggling tabBarVisible
 *   NEVER triggers re-renders across the 5 tab screens or BackHandler re-bindings.
 * - Maintains an independent per-tab lastYRef so switching tabs does not pollute deltas.
 * - If content fits on screen (cannot scroll meaningfully), NEVER hides.
 * - When scrolling down past threshold, smoothly hides the floating bottom dock.
 * - When scrolling up, near top, or reaching bottom, smoothly reveals it.
 */
export function useTabBarScroll() {
  const actions = useContext(TabBarActionsContext);
  const lastYRef = useRef(0);

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!actions) return;
      const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
      const y = Math.max(0, contentOffset.y);
      const layoutH = layoutMeasurement.height;
      const contentH = contentSize.height;
      const dy = y - lastYRef.current;
      lastYRef.current = y;

      // Non-scrollable or barely scrollable screens (e.g. collapsed Profile) stay visible
      if (contentH <= layoutH + 28) {
        actions.setTabBarShown(true);
        return;
      }

      if (y <= 28 || y + layoutH >= contentH - 48) {
        actions.setTabBarShown(true);
        return;
      }

      if (dy >= 14 && y > 48) {
        actions.setTabBarShown(false);
      } else if (dy <= -10) {
        actions.setTabBarShown(true);
      }
    },
    [actions]
  );

  const resetScroll = useCallback(() => {
    lastYRef.current = 0;
    actions?.setTabBarShown(true);
  }, [actions]);

  const setTabBarVisible = actions?.setTabBarVisible ?? NOOP_SET_VISIBLE;

  return useMemo(
    () => ({ onScroll, resetScroll, setTabBarVisible }),
    [onScroll, resetScroll, setTabBarVisible]
  );
}
