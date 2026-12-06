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
  [31, '升起'],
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

/**
 * Deletes the trailing `#(表情)` token cleanly if present, otherwise removes the last character.
 */
export function deleteLastEmojiOrChar(text: string): string {
  if (!text) return '';
  const emojiTail = text.match(/#\([^()\n]{1,12}\)$/);
  if (emojiTail) {
    return text.slice(0, text.length - emojiTail[0].length);
  }
  const chars = Array.from(text);
  chars.pop();
  return chars.join('');
}
