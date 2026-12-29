export interface TiebaSession {
  bduss: string;
  stoken?: string;
  tbs?: string;
  uid?: string;
  username?: string;
  portrait?: string;
  avatar?: string;
  updatedAt: number;
}

export interface TiebaBarInfo {
  id: string;
  name: string;
  avatar?: string;
  slogan?: string;
  memberNum?: number;
  postNum?: number;
  levelId?: number;
  levelName?: string;
  curScore?: number;
  isLiked?: boolean;
  isSigned?: boolean;
}

export interface TiebaThreadItem {
  tid: string;
  fid?: string;
  forumName: string;
  forumAvatar?: string;
  title: string;
  abstractText?: string;
  authorId: string;
  authorName: string;
  authorAvatar?: string;
  authorLevel?: number;
  replyNum: number;
  agreeNum: number;
  createTime: number;
  lastTime: number;
  isTop?: boolean;
  isGood?: boolean;
  previewImages: string[];
  totalImageCount: number;
}

export type TiebaBarHotDays = 1 | 3 | 7;

export type TiebaBarHotWindowMatch = 'created' | 'active' | 'all';

export interface TiebaBarHotResult {
  bar: TiebaBarInfo;
  threads: TiebaThreadItem[];
  windowMatch: TiebaBarHotWindowMatch;
  officialHotSupported: boolean;
}

export interface TiebaContentSegment {
  type: 'text' | 'link' | 'emoji' | 'image' | 'at' | 'video_filtered';
  text?: string;
  link?: string;
  emojiName?: string;
  emojiLabel?: string;
  imageUrl?: string;
  originUrl?: string;
  width?: number;
  height?: number;
  uid?: string;
}

export interface TiebaSubPost {
  spid: string;
  authorId: string;
  authorName: string;
  authorAvatar?: string;
  authorLevel?: number;
  content: TiebaContentSegment[];
  time: number;
}

export interface TiebaPostFloor {
  pid: string;
  floor: number;
  authorId: string;
  authorName: string;
  authorAvatar?: string;
  authorLevel?: number;
  isLz: boolean;
  time: number;
  agreeNum: number;
  content: TiebaContentSegment[];
  subPostCount: number;
  subPosts: TiebaSubPost[];
}

export interface TiebaThreadDetail {
  tid: string;
  title: string;
  forumId: string;
  forumName: string;
  forumAvatar?: string;
  lzAuthorId: string;
  replyNum: number;
  currentPage: number;
  totalPage: number;
  hasMore: boolean;
  supportsHotSort?: boolean;
  actualSortMode?: 'hot' | 'asc' | 'desc';
  posts: TiebaPostFloor[];
}

export interface TiebaHotTopic {
  topicId: string;
  topicName: string;
  topicDesc?: string;
  discussNum: number;
  tag?: number;
  topicPic?: string;
}

export interface TiebaMessageItem {
  id: string;
  kind: 'reply' | 'at';
  tid: string;
  pid?: string;
  forumName: string;
  title: string;
  content: string;
  authorId?: string;
  authorName: string;
  authorAvatar?: string;
  time: number;
}

export interface TiebaHistoryItem {
  tid: string;
  title: string;
  forumName: string;
  authorName: string;
  replyNum: number;
  lastReadPage: number;
  visitedAt: number;
}

export interface TiebaSavedThread {
  tid: string;
  title: string;
  forumName: string;
  authorName: string;
  previewImage?: string;
  savedAt: number;
  isCloud?: boolean;
  hasNewReply?: boolean;
  lastPostPid?: string;
}

export interface TiebaSignSummary {
  total: number;
  signed: number;
  alreadySigned: number;
  failed: number;
  skippedAlready?: number;
  skippedUnavailable?: number;
  stoppedReason?: string;
  dayKey: string;
  updatedAt: number;
}

export interface TiebaFavoriteSticker {
  id: string;
  localUri: string;
  originUrl?: string;
  width?: number;
  height?: number;
  mimeType?: string;
  addedAt: number;
}

export interface TiebaUploadedImage {
  picId: string;
  width: number;
  height: number;
  previewUrl?: string;
}

export interface TiebaUserProfile {
  uid: string;
  username: string;
  nickname: string;
  portrait?: string;
  avatar?: string;
  tbAge?: string;
  ipAddress?: string;
  intro?: string;
  sex?: number;
  postNum: number;
  threadNum: number;
  concernNum: number;
  fansNum: number;
  totalAgreeNum: number;
  hasConcerned: boolean;
}

export interface TiebaUserPostItem {
  id: string;
  tid: string;
  pid?: string;
  forumName: string;
  title: string;
  contentText?: string;
  replyNum: number;
  createTime: number;
  isThread: boolean;
  previewImages: string[];
}

export type ThemeMode = 'system' | 'light' | 'dark' | 'warm-light' | 'warm-dark';

export type PrevPageLanding = 'bottom' | 'top';
