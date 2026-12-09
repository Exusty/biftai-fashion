/**
 * Mirror · 衣序 — 2160×3840 竖屏试衣镜预置资产与配置
 */

export const DEFAULT_API_BASE =
  'https://u907855-uywnuvuqvzwzak8zmzbkec83ly5phoqa-793522eb9bf9.weste.seetacloud.com:8443/mirror';

export const STORAGE_KEYS = {
  CUSTOM_API_BASE: 'mirror.screen.apiBase',
  VIEW_MODE: 'mirror.screen.viewMode',
  LAST_ACTIVE_JOB: 'mirror.screen.lastJob',
  LANG: 'lang',
  // 原站 sessionStorage 键名前缀：mirror.team-api.${normalizedBase}
  TEAM_SESSION_PREFIX: 'mirror.team-api.',
};

export const GARMENT_CATEGORIES = [
  '上衣',
  '外套',
  '连衣裙',
  '下装',
  '鞋履',
  '包袋',
  '配饰',
];

function buildModelPlaceholderSvg(title, accentHex, tagText) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 480">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f6f6fa"/>
        <stop offset="100%" stop-color="#e8e8f0"/>
      </linearGradient>
    </defs>
    <rect width="360" height="480" fill="url(#g)"/>
    <path d="M92 430 V172 A88 88 0 0 1 268 172 V430 Z" fill="#ffffff" stroke="#dcdce6" stroke-width="2"/>
    <circle cx="180" cy="148" r="24" fill="${accentHex}" opacity="0.86"/>
    <path d="M142 206 C142 188 218 188 218 206 L232 326 L204 326 L198 408 L162 408 L156 326 L128 326 Z" fill="#2e2e38" opacity="0.84"/>
    <rect x="92" y="422" width="176" height="8" fill="#f6c91e"/>
    <text x="180" y="458" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="16" fill="#5f5f75">${title} · ${tagText}</text>
  </svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

export const PERSON_PRESETS = [
  {
    id: 'camera-test-person',
    name: '实景摄像头视角（测试）',
    subtitle: '1280 × 1707 · 试衣镜站立全身实拍',
    badge: '默认置顶',
    localSrc: './mirror-screen/assets/camera-test-person.jpg',
    remotePath: null,
    isDefault: true,
  },
  {
    id: 'editorial-lookbook',
    name: '衣序画册模特（离线可用）',
    subtitle: '720 × 960 · 原站静态画册人像',
    badge: '本地内置',
    localSrc: './assets/about-CTg1EZQ3.webp',
    remotePath: null,
  },
  {
    id: 'preset-outdoor',
    name: '原站模特 · 户外自然光',
    subtitle: 'outdoor_white_dress.png',
    badge: '云端预置',
    localSrc: buildModelPlaceholderSvg('户外自然光', '#1a2150', '云端同步'),
    remotePath: '/images/outdoor_white_dress.png',
    presetKey: 'outdoor_white_dress.png',
  },
  {
    id: 'preset-street',
    name: '原站模特 · 城市街拍',
    subtitle: 'full_body_street.png',
    badge: '云端预置',
    localSrc: buildModelPlaceholderSvg('城市街拍', '#3c5a78', '云端同步'),
    remotePath: '/images/full_body_street.png',
    presetKey: 'full_body_street.png',
  },
  {
    id: 'preset-male',
    name: '原站模特 · 男装正装',
    subtitle: 'male_formal.png',
    badge: '云端预置',
    localSrc: buildModelPlaceholderSvg('男装正装', '#2e2e38', '云端同步'),
    remotePath: '/images/male_formal.png',
    presetKey: 'male_formal.png',
  },
  {
    id: 'preset-studio',
    name: '原站模特 · 极简棚拍',
    subtitle: 'studio.webp',
    badge: '云端预置',
    localSrc: buildModelPlaceholderSvg('极简棚拍', '#6a6478', '云端同步'),
    remotePath: '/images/studio.webp',
    presetKey: 'studio.webp',
  },
];

export const GARMENT_PRESETS = [
  {
    id: 'demo-shirt',
    name: '浅蓝色棉质衬衫',
    category: '上衣',
    color: '浅蓝色',
    description: '挺括纯棉府绸，宽松落肩剪裁，珍珠母贝纽扣',
    localSrc: './mirror-screen/assets/garment-blue-shirt.png',
    remotePath: '/images/shirt.png',
    origin: 'preset',
  },
  {
    id: 'preset-beige-cardigan',
    name: '米色羊毛针织开衫',
    category: '外套',
    color: '米色',
    description: '细密罗纹收口，V领单排扣温柔通勤开衫',
    localSrc: './mirror-screen/assets/garment-beige-cardigan.png',
    remotePath: '/images/8cc3463a-7e92-44bd-ba98-3a7e67008bcc.png',
    origin: 'preset',
  },
  {
    id: 'preset-navy-trench',
    name: '藏蓝双排扣廓形风衣',
    category: '外套',
    color: '藏蓝色',
    description: '经典枪挡翻领与束腰带设计，垂坠防风斜纹面料',
    localSrc: './mirror-screen/assets/garment-navy-trench.png',
    remotePath: null,
    origin: 'preset',
  },
  {
    id: 'preset-burgundy-dress',
    name: '酒红收腰百褶连衣裙',
    category: '连衣裙',
    color: '酒红色',
    description: '微光泽缎面拼风琴褶裙摆，优雅中长款廓形',
    localSrc: './mirror-screen/assets/garment-burgundy-dress.png',
    remotePath: null,
    origin: 'preset',
  },
  {
    id: 'preset-black-trousers',
    name: '黑色高腰直筒西裤',
    category: '下装',
    color: '黑色',
    description: '利落中缝烫迹线，修饰腿型垂感精纺西装料',
    localSrc: './mirror-screen/assets/garment-black-trousers.png',
    remotePath: '/images/53477f6a-f7cc-4f17-a9a4-bdbcad4baae3.png',
    origin: 'preset',
  },
  {
    id: 'preset-ivory-skirt',
    name: '象牙白高腰百褶半裙',
    category: '下装',
    color: '象牙白',
    description: '灵动A字风琴细褶，过膝中长款轻盈雪纺混纺',
    localSrc: './mirror-screen/assets/garment-ivory-skirt.png',
    remotePath: '/images/f86fb9e0-63c9-4284-a0d8-f145e02bf075.png',
    origin: 'preset',
  },
];

export const GARMENT_QUICK_TEMPLATES = [
  {
    label: '白色真丝衬衫',
    name: '白色立领真丝衬衫',
    category: '上衣',
    color: '象牙白',
    description: '桑蚕丝缎面微光泽，法式暗门襟与微灯笼长袖，白底平铺商品图',
  },
  {
    label: '橄榄绿工装夹克',
    name: '橄榄绿短款工装夹克',
    category: '外套',
    color: '橄榄绿',
    description: '斜纹纯棉帆布，立体双贴袋与金属按扣，利落翻领短夹克',
  },
  {
    label: '炭灰阔腿西裤',
    name: '炭灰色双褶阔腿长裤',
    category: '下装',
    color: '炭灰色',
    description: '羊毛混纺精纺面料，腰部双活褶高腰垂坠廓形',
  },
  {
    label: '淡粉茶歇连衣裙',
    name: '淡粉色方领茶歇裙',
    category: '连衣裙',
    color: '淡粉色',
    description: '亚麻棉混纺材质，收腰A字中长裙摆，复古泡泡短袖',
  },
];

export const REGION_COLORS = [
  { stroke: '#F6C91E', fill: 'rgba(246, 201, 30, 0.24)', badge: '#1A2150', text: '#FFFFFF' },
  { stroke: '#3B82F6', fill: 'rgba(59, 130, 246, 0.22)', badge: '#1D4ED8', text: '#FFFFFF' },
  { stroke: '#10B981', fill: 'rgba(16, 185, 129, 0.22)', badge: '#047857', text: '#FFFFFF' },
  { stroke: '#EC4899', fill: 'rgba(236, 72, 153, 0.22)', badge: '#BE185D', text: '#FFFFFF' },
  { stroke: '#8B5CF6', fill: 'rgba(139, 92, 246, 0.22)', badge: '#6D28D9', text: '#FFFFFF' },
  { stroke: '#F97316', fill: 'rgba(249, 115, 22, 0.22)', badge: '#C2410C', text: '#FFFFFF' },
  { stroke: '#06B6D4', fill: 'rgba(6, 182, 212, 0.22)', badge: '#0E7490', text: '#FFFFFF' },
  { stroke: '#EF4444', fill: 'rgba(239, 68, 68, 0.22)', badge: '#B91C1C', text: '#FFFFFF' },
];
