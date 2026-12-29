import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { ANDROID_SAFE_TEXT_PROPS } from '@/constants/textSafety';
import { getCardShadow } from '@/constants/tiebaTheme';
import { useApp } from '@/context/AppContext';
import type { AiThreadSummaryData } from '@/services/aiAssistant';

type SummaryTab = 'summary' | 'stance' | 'jargon';

export function AiThreadSummaryCard({
  visible,
  loading,
  loadingStatus,
  error,
  data,
  includedCount,
  modelLabel,
  onClose,
  onCancelLoading,
  onRegenerate,
  onCopy,
  onOpenChat,
  onOpenSettings,
  onJumpFloor,
}: {
  visible: boolean;
  loading: boolean;
  loadingStatus?: string | null;
  error: string | null;
  data: AiThreadSummaryData | null;
  includedCount: number;
  modelLabel: string;
  onClose: () => void;
  onCancelLoading?: () => void;
  onRegenerate: () => void;
  onCopy: () => void;
  onOpenChat: () => void;
  onOpenSettings: () => void;
  onJumpFloor?: (floor: number) => void;
}) {
  const { palette } = useApp();
  const [tab, setTab] = useState<SummaryTab>('summary');

  useEffect(() => {
    setTab('summary');
  }, [data]);

  if (!visible || (!loading && !error && !data)) return null;

  const latencySec =
    data?.latencyMs && data.latencyMs > 0 ? ` · ${(data.latencyMs / 1000).toFixed(1)}s` : '';

  return (
    <View
      style={[
        styles.card,
        getCardShadow(palette, 'sm'),
        {
          backgroundColor: palette.glassStrongBg,
          borderColor: palette.accent,
        },
      ]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleLeft}>
          <Ionicons name="sparkles" size={15} color={palette.accent} />
          <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.title, { color: palette.text }]}>
            AI 省流总结
          </Text>
          {includedCount > 0 ? (
            <View style={[styles.scopeBadge, { backgroundColor: palette.accentSoft }]}>
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.scopeText, { color: palette.accent }]}>
                已读 {includedCount} 层
              </Text>
            </View>
          ) : null}
        </View>
        <Pressable onPress={onClose} hitSlop={8} style={styles.closeBtn}>
          <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.closeText, { color: palette.textMuted }]}>
            收起
          </Text>
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.loadingBox}>
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={palette.accent} />
            <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.loadingText, { color: palette.textSecondary }]}>
              {loadingStatus || '正在阅读帖子并归纳核心要点…'}
            </Text>
          </View>
          {onCancelLoading ? (
            <Pressable
              onPress={onCancelLoading}
              hitSlop={8}
              style={[styles.cancelBtn, { backgroundColor: palette.surfaceAlt, borderColor: palette.divider }]}
            >
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.cancelBtnText, { color: palette.textSecondary }]}>
                取消
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : error ? (
        <View style={styles.errorBox}>
          <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.errorText, { color: palette.danger }]}>
            {error}
          </Text>
          <View style={styles.errorActions}>
            <Pressable
              onPress={onOpenSettings}
              style={[styles.pillBtn, { backgroundColor: palette.accent }]}
            >
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.pillBtnText, { color: palette.accentText }]}>
                前往 AI 设置
              </Text>
            </Pressable>
            <Pressable
              onPress={onRegenerate}
              style={[styles.pillBtn, { backgroundColor: palette.surfaceAlt }]}
            >
              <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.pillBtnText, { color: palette.textSecondary }]}>
                重试
              </Text>
            </Pressable>
          </View>
        </View>
      ) : data ? (
        <>
          <View
            style={[
              styles.tabBar,
              { backgroundColor: palette.surfaceAlt, borderColor: palette.divider },
            ]}
          >
            {(
              [
                { id: 'summary', label: '核心结论' },
                { id: 'stance', label: '观点分布' },
                { id: 'jargon', label: '黑话科普' },
              ] as const
            ).map((item) => {
              const active = tab === item.id;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => setTab(item.id)}
                  style={[
                    styles.tabBtn,
                    active ? { backgroundColor: palette.card, borderColor: palette.glassBorder } : null,
                  ]}
                >
                  <Text
                    {...ANDROID_SAFE_TEXT_PROPS}
                    style={[
                      styles.tabText,
                      {
                        color: active ? palette.accent : palette.textMuted,
                        fontWeight: active ? '800' : '600',
                      },
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {tab === 'summary' ? (
            <View style={styles.bodyBox}>
              <Text
                {...ANDROID_SAFE_TEXT_PROPS}
                selectable
                style={[styles.conclusionText, { color: palette.text }]}
              >
                {data.conclusion}
              </Text>
              {data.bullets.map((b, idx) => (
                <View key={`b_${idx}`} style={styles.bulletRow}>
                  <Text style={[styles.bulletDot, { color: palette.accent }]}>•</Text>
                  <View style={styles.bulletContent}>
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      selectable
                      style={[styles.bulletText, { color: palette.textSecondary }]}
                    >
                      {b.text}
                    </Text>
                    {b.floors.length > 0 ? (
                      <View style={styles.floorChipRow}>
                        {b.floors.map((fl) => (
                          <Pressable
                            key={`fl_${idx}_${fl}`}
                            disabled={!onJumpFloor}
                            onPress={onJumpFloor ? () => onJumpFloor(fl) : undefined}
                            style={[
                              styles.floorChip,
                              {
                                backgroundColor: onJumpFloor
                                  ? palette.accentSoft
                                  : palette.surfaceAlt,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.floorChipText,
                                {
                                  color: onJumpFloor ? palette.accent : palette.textMuted,
                                },
                              ]}
                            >
                              {fl <= 1 ? '主楼' : `${fl}楼`}
                            </Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          ) : tab === 'stance' ? (
            <View style={styles.bodyBox}>
              {data.stances.length === 0 ? (
                <Text style={[styles.emptyTabText, { color: palette.textMuted }]}>
                  当前帖子讨论观点较一致，无明显对立阵营。
                </Text>
              ) : (
                data.stances.map((st, idx) => {
                  const barColor =
                    idx === 0 ? palette.accent : idx === 1 ? palette.cyan : palette.textMuted;
                  return (
                    <View key={`st_${idx}`} style={styles.stanceItem}>
                      <View style={styles.stanceTop}>
                        <Text
                          {...ANDROID_SAFE_TEXT_PROPS}
                          style={[styles.stanceLabel, { color: palette.text }]}
                        >
                          {st.label}
                        </Text>
                        <Text style={[styles.stancePct, { color: barColor }]}>{st.percent}%</Text>
                      </View>
                      <View style={[styles.barTrack, { backgroundColor: palette.surfaceAlt }]}>
                        <View
                          style={[
                            styles.barFill,
                            { width: `${Math.max(4, Math.min(100, st.percent))}%`, backgroundColor: barColor },
                          ]}
                        />
                      </View>
                      {st.detail ? (
                        <Text
                          {...ANDROID_SAFE_TEXT_PROPS}
                          style={[styles.stanceDetail, { color: palette.textSecondary }]}
                        >
                          {st.detail}
                        </Text>
                      ) : null}
                    </View>
                  );
                })
              )}
            </View>
          ) : (
            <View style={styles.bodyBox}>
              {data.jargons.length === 0 ? (
                <Text style={[styles.emptyTabText, { color: palette.textMuted }]}>
                  本帖暂未识别到生僻黑话或专业缩写。
                </Text>
              ) : (
                data.jargons.map((jg, idx) => (
                  <View
                    key={`jg_${idx}`}
                    style={[styles.jargonRow, { backgroundColor: palette.surfaceAlt }]}
                  >
                    <Text {...ANDROID_SAFE_TEXT_PROPS} style={[styles.jargonTerm, { color: palette.accent }]}>
                      {jg.term}
                    </Text>
                    <Text
                      {...ANDROID_SAFE_TEXT_PROPS}
                      selectable
                      style={[styles.jargonExplain, { color: palette.textSecondary }]}
                    >
                      {jg.explain}
                    </Text>
                  </View>
                ))
              )}
            </View>
          )}

          <View style={[styles.footerBox, { borderTopColor: palette.divider }]}>
            <Text
              {...ANDROID_SAFE_TEXT_PROPS}
              numberOfLines={1}
              style={[styles.modelTag, { color: palette.textMuted }]}
            >
              {modelLabel}
              {latencySec}
            </Text>
            <View style={styles.footerActions}>
              <Pressable
                onPress={onCopy}
                hitSlop={6}
                style={[styles.smallActionBtn, { backgroundColor: palette.surfaceAlt }]}
              >
                <Text style={[styles.smallActionText, { color: palette.textSecondary }]}>复制</Text>
              </Pressable>
              <Pressable
                onPress={onRegenerate}
                hitSlop={6}
                style={[styles.smallActionBtn, { backgroundColor: palette.surfaceAlt }]}
              >
                <Text style={[styles.smallActionText, { color: palette.textSecondary }]}>重生成</Text>
              </Pressable>
              <Pressable
                onPress={onOpenChat}
                hitSlop={6}
                style={[styles.smallActionBtn, { backgroundColor: palette.accentSoft }]}
              >
                <Text style={[styles.smallActionText, { color: palette.accent }]}>追问 ›</Text>
              </Pressable>
            </View>
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 12,
    marginTop: 10,
    marginBottom: 4,
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  title: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  scopeBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  scopeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  closeBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  closeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  loadingBox: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 16,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  loadingText: {
    fontSize: 13,
    textAlign: 'center',
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  cancelBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  errorBox: {
    gap: 10,
    paddingVertical: 4,
  },
  errorText: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  errorActions: {
    flexDirection: 'row',
    gap: 8,
  },
  pillBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  pillBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  tabBar: {
    flexDirection: 'row',
    borderRadius: 11,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: 8,
  },
  tabText: {
    fontSize: 12,
  },
  bodyBox: {
    gap: 8,
  },
  conclusionText: {
    fontSize: 13.5,
    fontWeight: '700',
    lineHeight: 20,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  bulletDot: {
    fontSize: 15,
    lineHeight: 19,
    fontWeight: '800',
  },
  bulletContent: {
    flex: 1,
    gap: 4,
  },
  bulletText: {
    fontSize: 13,
    lineHeight: 19,
  },
  floorChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  floorChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  floorChipText: {
    fontSize: 11,
    fontWeight: '700',
  },
  stanceItem: {
    gap: 4,
  },
  stanceTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  stanceLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    flex: 1,
    paddingRight: 8,
  },
  stancePct: {
    fontSize: 12.5,
    fontWeight: '800',
  },
  barTrack: {
    height: 7,
    borderRadius: 999,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 999,
  },
  stanceDetail: {
    fontSize: 12,
    lineHeight: 17,
  },
  jargonRow: {
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 3,
  },
  jargonTerm: {
    fontSize: 12.5,
    fontWeight: '800',
  },
  jargonExplain: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  emptyTabText: {
    fontSize: 12.5,
    textAlign: 'center',
    paddingVertical: 10,
  },
  footerBox: {
    gap: 8,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  modelTag: {
    fontSize: 11.5,
  },
  footerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  smallActionBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 9,
  },
  smallActionText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
