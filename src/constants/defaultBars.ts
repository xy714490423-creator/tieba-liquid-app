export interface PresetBarGroup {
  id: string;
  title: string;
  bars: Array<{ name: string; desc: string }>;
}

/** Curated active text+image bars used for guest discovery & quick entry */
export const GUEST_FEED_BARS = ['steam', '图拉丁', '显卡', '孙笑川', '弱智', '游戏'];

export const POPULAR_BAR_GROUPS: PresetBarGroup[] = [
  {
    id: 'games',
    title: '游戏热吧',
    bars: [
      { name: 'steam', desc: '单机与联机综合' },
      { name: '黑神话', desc: '国产动作大作' },
      { name: '魔兽世界', desc: '艾泽拉斯冒险' },
      { name: '英雄联盟', desc: '召唤师峡谷' },
      { name: '原神', desc: '提瓦特大陆' },
      { name: '鸣潮', desc: '开放世界动作' },
      { name: '崩坏星穹铁道', desc: '银河冒险' },
      { name: 'switch', desc: '任天堂主机' },
    ],
  },
  {
    id: 'tech',
    title: '数码硬件',
    bars: [
      { name: '图拉丁', desc: 'DIY 装机与捡垃圾' },
      { name: '显卡', desc: 'GPU 选购与评测' },
      { name: '笔记本', desc: '笔电推荐讨论' },
      { name: '安卓', desc: '玩机与系统讨论' },
      { name: 'iphone', desc: '苹果生态交流' },
      { name: '摄影', desc: '器材与作品分享' },
    ],
  },
  {
    id: 'life',
    title: '日常乐子',
    bars: [
      { name: '弱智', desc: '经典神评段子' },
      { name: '孙笑川', desc: '抽象生活分享' },
      { name: '航空母舰', desc: '军事与国际讨论' },
      { name: '动漫', desc: '新番与二次元' },
      { name: '电影', desc: '影评与片单' },
      { name: '美食', desc: '吃货探店分享' },
    ],
  },
];
