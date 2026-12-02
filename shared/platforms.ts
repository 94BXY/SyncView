import type { PlatformId, PlatformMeta } from './types';

export const PLATFORMS: Record<PlatformId, PlatformMeta> = {
  bilibili: {
    id: 'bilibili',
    name: 'B站',
    color: '#FB7299',
    roomUrlTemplate: 'https://live.bilibili.com/{room}',
    loginUrl: 'https://passport.bilibili.com/login',
    cookieDomains: ['https://www.bilibili.com/', 'https://live.bilibili.com/', 'https://api.bilibili.com/'],
    loginSignals: ['SESSDATA'],
  },
  douyu: {
    id: 'douyu',
    name: '斗鱼',
    color: '#FF6B00',
    roomUrlTemplate: 'https://www.douyu.com/{room}',
    loginUrl: 'https://passport.douyu.com/h5/loginActivity',
    cookieDomains: ['https://passport.douyu.com/', 'https://www.douyu.com/', 'https://m.douyu.com/'],
    loginSignals: ['acf_auth', 'dy_auth', 'acf_jwt_token'],
  },
  huya: {
    id: 'huya',
    name: '虎牙',
    color: '#FFA800',
    roomUrlTemplate: 'https://www.huya.com/{room}',
    loginUrl: 'https://www.huya.com/',
    cookieDomains: ['https://www.huya.com/', 'https://udblgn.huya.com/'],
    loginSignals: ['yyuid', 'udb_uid', 'udb_biztoken'],
  },
  douyin: {
    id: 'douyin',
    name: '抖音',
    color: '#FE2C55',
    roomUrlTemplate: 'https://live.douyin.com/{room}',
    loginUrl: 'https://www.douyin.com/follow',
    cookieDomains: ['https://live.douyin.com/', 'https://www.douyin.com/', 'https://douyin.com/'],
    loginSignals: ['sessionid', 'sessionid_ss', 'sid_guard', 'sid_tt'],
  },
};

export const PLATFORM_LIST: PlatformMeta[] = [
  PLATFORMS.bilibili,
  PLATFORMS.douyu,
  PLATFORMS.huya,
  PLATFORMS.douyin,
];

export function getRoomUrl(platform: PlatformId, room: string): string {
  return PLATFORMS[platform].roomUrlTemplate.replace('{room}', encodeURIComponent(room));
}

/**
 * 从用户粘贴的任意链接或房间号解析出平台与房间号。
 */
export function parseRoomInput(
  raw: string,
  fallbackPlatform?: PlatformId
): { platform: PlatformId; room: string } | null {
  const input = raw.trim();
  if (!input) return null;

  const patterns: Array<{ platform: PlatformId; re: RegExp }> = [
    { platform: 'bilibili', re: /live\.bilibili\.com\/(?:h5\/)?(\d+)/i },
    { platform: 'douyu', re: /douyu\.com\/(?:topic\/[^?]+\?rid=)?(\d+)/i },
    { platform: 'huya', re: /huya\.com\/([A-Za-z0-9_-]+)/i },
    { platform: 'douyin', re: /live\.douyin\.com\/([A-Za-z0-9_]+)/i },
  ];

  for (const { platform, re } of patterns) {
    const m = input.match(re);
    if (m && m[1]) {
      return { platform, room: m[1] };
    }
  }

  if (fallbackPlatform) {
    const cleaned = input.replace(/^https?:\/\/[^/]+\//i, '').split(/[/?#]/)[0];
    if (cleaned && /^[A-Za-z0-9_-]{1,32}$/.test(cleaned)) {
      return { platform: fallbackPlatform, room: cleaned };
    }
  }

  return null;
}
