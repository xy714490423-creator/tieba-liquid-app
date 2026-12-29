import { resolveTiebaEmojiUrl } from '../services/tiebaHelpers';

export interface TiebaEmojiEntry {
  id: string;
  label: string;
  token: string;
  url: string;
}

const RAW_TIEBA_EMOJIS: Array<[number, string]> = [
  [25, '滑稽'],
  [22, '笑眼'],
  [2, '哈哈'],
  [7, '开心'],
  [24, '太开心'],
  [28, '乖'],
  [16, '阴险'],
  [3, '吐舌'],
  [19, '委屈'],
  [32, '惊讶'],
  [6, '怒'],
  [8, '汗'],
  [9, '泪'],
  [10, '黑线'],
  [11, '鄙视'],
  [12, '不高兴'],
  [13, '真棒'],
  [15, '疑问'],
  [17, '吐'],
  [21, '呼~'],
  [27, '狂汗'],
  [29, '睡觉'],
  [30, '惊哭'],
  [33, '喷'],
  [1, '呵呵'],
  [4, '啊'],
  [5, '酷'],
  [14, '钱'],
  [18, '咦'],
  [20, '花心'],
  [23, '冷'],
  [26, '勉强'],
  [31, '生气'],
  [34, '爱心'],
  [35, '心碎'],
  [36, '玫瑰'],
  [37, '礼物'],
  [38, '彩虹'],
  [39, '星星月亮'],
  [40, '太阳'],
  [41, '钱币'],
  [42, '灯泡'],
  [43, '茶杯'],
  [44, '蛋糕'],
  [45, '音乐'],
  [46, 'haha'],
  [47, '胜利'],
  [48, '大拇指'],
];

export const TIEBA_OFFICIAL_EMOJIS: TiebaEmojiEntry[] = RAW_TIEBA_EMOJIS.map(([num, label]) => {
  const id = `image_emoticon${num}`;
  return {
    id,
    label,
    token: `#(${label})`,
    url: resolveTiebaEmojiUrl(id) || '',
  };
});

type GraphemeSegmenterLike = {
  segment(input: string): Iterable<{ segment: string; index: number }>;
};

let cachedGraphemeSegmenter: GraphemeSegmenterLike | null | undefined;

function getGraphemeSegmenter(): GraphemeSegmenterLike | null {
  if (cachedGraphemeSegmenter !== undefined) return cachedGraphemeSegmenter;
  try {
    const intlObj =
      typeof Intl !== 'undefined' ? (Intl as unknown as Record<string, unknown>) : null;
    const SegCtor = intlObj?.Segmenter as
      | (new (locale?: string, opts?: { granularity: string }) => GraphemeSegmenterLike)
      | undefined;
    cachedGraphemeSegmenter =
      typeof SegCtor === 'function' ? new SegCtor('en', { granularity: 'grapheme' }) : null;
  } catch {
    cachedGraphemeSegmenter = null;
  }
  return cachedGraphemeSegmenter;
}

function isTrailingEmojiModifier(cp: number): boolean {
  return (
    cp === 0xfe0f || // Variation Selector-16 (emoji presentation)
    cp === 0xfe0e || // Variation Selector-15 (text presentation)
    cp === 0x20e3 || // Combining Enclosing Keycap
    (cp >= 0x1f3fb && cp <= 0x1f3ff) || // Skin tone modifiers
    (cp >= 0x0300 && cp <= 0x036f) || // Combining diacritical marks
    (cp >= 0xe0020 && cp <= 0xe007f) // Tag characters (subdivision flags)
  );
}

function isRegionalIndicator(cp: number): boolean {
  return cp >= 0x1f1e6 && cp <= 0x1f1ff;
}

/**
 * Deletes the trailing `#(表情)` token cleanly if present, otherwise removes the last grapheme
 * (including variation selector `\uFE0F`, skin-tone modifiers, flags, and ZWJ composite emoji).
 */
export function deleteLastEmojiOrChar(text: string): string {
  if (!text) return '';
  const emojiTail = text.match(/#\([^()\n]{1,12}\)$/);
  if (emojiTail) {
    return text.slice(0, text.length - emojiTail[0].length);
  }

  const segmenter = getGraphemeSegmenter();
  if (segmenter) {
    let lastIndex = 0;
    for (const seg of segmenter.segment(text)) {
      lastIndex = seg.index;
    }
    return text.slice(0, lastIndex);
  }

  const cps = Array.from(text);
  if (cps.length === 0) return '';
  let idx = cps.length - 1;
  while (idx > 0 && isTrailingEmojiModifier(cps[idx].codePointAt(0) ?? 0)) {
    idx--;
  }
  if (isRegionalIndicator(cps[idx].codePointAt(0) ?? 0)) {
    let riCount = 1;
    let k = idx - 1;
    while (k >= 0 && isRegionalIndicator(cps[k].codePointAt(0) ?? 0)) {
      riCount++;
      k--;
    }
    if (riCount >= 2 && riCount % 2 === 0) {
      idx--;
    }
    return cps.slice(0, idx).join('');
  }
  while (idx >= 2 && cps[idx - 1] === '\u200d') {
    idx -= 2;
    while (idx > 0 && isTrailingEmojiModifier(cps[idx].codePointAt(0) ?? 0)) {
      idx--;
    }
  }
  return cps.slice(0, idx).join('');
}
