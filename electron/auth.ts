import { BrowserWindow, session } from 'electron';
import { PLATFORMS } from '../shared/platforms';
import type { PlatformAccountState, PlatformId } from '../shared/types';
import { clearStoredAccount, getStoredAccount, saveStoredAccount } from './store';
import { clearDouyinFollowCache } from './douyin_follow';

export function getPlatformPartition(platform: PlatformId): string {
  return `persist:syncview-${platform}`;
}

export function getAccountState(platform: PlatformId): PlatformAccountState {
  const stored = getStoredAccount(platform);
  if (!stored) {
    return { platform, loggedIn: false, nickname: '' };
  }
  return {
    platform,
    loggedIn: true,
    nickname: stored.nickname,
    updatedAt: stored.updatedAt,
  };
}

export function getAllAccountStates(): Record<PlatformId, PlatformAccountState> {
  return {
    bilibili: getAccountState('bilibili'),
    douyu: getAccountState('douyu'),
    huya: getAccountState('huya'),
    douyin: getAccountState('douyin'),
  };
}

async function fetchNickname(platform: PlatformId, cookie: string): Promise<string> {
  try {
    if (platform === 'bilibili') {
      const res = await fetch('https://api.bilibili.com/x/web-interface/nav', {
        headers: {
          Cookie: cookie,
          Referer: 'https://www.bilibili.com/',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
        },
      });
      const json = (await res.json()) as { code?: number; data?: { uname?: string } };
      if (json.code === 0 && json.data?.uname) return json.data.uname;
    } else if (platform === 'douyu') {
      const m = cookie.match(/(?:^|;\s*)(?:acf_nickname|acf_username)=([^;]+)/i);
      if (m && m[1]) return decodeURIComponent(m[1]);
    } else if (platform === 'huya') {
      const m = cookie.match(/(?:^|;\s*)(?:username|yyuid)=([^;]+)/i);
      if (m && m[1]) return decodeURIComponent(m[1]);
    } else if (platform === 'douyin') {
      return '抖音已登录';
    }
  } catch {
    // ignore
  }
  return `${PLATFORMS[platform].name}用户`;
}

/**
 * 弹出独立会话的官方登录窗口，自动监听 Cookie 登录态。
 * 因为使用 persist:syncview-<platform> 分区，内嵌网页模式也会自动共享登录态！
 */
export async function openPlatformLoginWindow(
  parent: BrowserWindow | null,
  platform: PlatformId
): Promise<PlatformAccountState> {
  const meta = PLATFORMS[platform];
  const partition = getPlatformPartition(platform);
  const ses = session.fromPartition(partition);
  const chromeUa =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  ses.setUserAgent(chromeUa);

  // 如果之前已登录（用户点“重登”），先清理该分区旧登录态，避免刚打开 2.5 秒就误判已登录而秒关窗口
  if (getStoredAccount(platform)) {
    clearStoredAccount(platform);
    if (platform === 'douyin') clearDouyinFollowCache();
    try {
      await ses.clearStorageData({ storages: ['cookies'] });
    } catch {
      // ignore
    }
  }

  return new Promise<PlatformAccountState>((resolve) => {
    const win = new BrowserWindow({
      width: platform === 'douyu' ? 480 : 1020,
      height: platform === 'douyu' ? 760 : 720,
      parent: parent ?? undefined,
      title: `登录 ${meta.name}（登录完成后将自动保存并关闭，也可手动关闭）`,
      autoHideMenuBar: true,
      backgroundColor: '#101318',
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
      },
    });

    let settled = false;
    let pollTimer: NodeJS.Timeout | null = null;

    const collectCookies = async (): Promise<{ hasSignal: boolean; cookieStr: string }> => {
      const map = new Map<string, string>();
      for (const domain of meta.cookieDomains) {
        try {
          const list = await ses.cookies.get({ url: domain });
          for (const c of list) {
            if (c.name && c.value) {
              map.set(c.name, c.value);
            }
          }
        } catch {
          // ignore
        }
      }
      const hasSignal = meta.loginSignals.some((sig) => {
        const val = map.get(sig);
        return Boolean(val && val.length > 0);
      });
      const cookieStr = Array.from(map.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
      return { hasSignal, cookieStr };
    };

    const finish = async (fromClose: boolean) => {
      if (settled) return;
      settled = true;
      if (pollTimer) clearInterval(pollTimer);
      try {
        const { hasSignal, cookieStr } = await collectCookies();
        if (hasSignal && cookieStr) {
          const nickname = await fetchNickname(platform, cookieStr);
          saveStoredAccount(platform, cookieStr, nickname);
          if (platform === 'douyin') clearDouyinFollowCache();
        }
      } catch {
        // ignore
      }
      if (!fromClose && !win.isDestroyed()) {
        win.close();
      }
      resolve(getAccountState(platform));
    };

    // 先检查是否已存在有效登录态（若用户点重新登录则不清，但避免打开瞬间误判，延迟 2.5s 开始轮询）
    const startDelay = setTimeout(() => {
      pollTimer = setInterval(async () => {
        if (win.isDestroyed() || settled) return;
        const { hasSignal } = await collectCookies();
        if (hasSignal) {
          // 留 1.5s 让平台把后续 Cookie 写完（参考 Evo login_window.py SETTLE）
          setTimeout(() => void finish(false), 1500);
        }
      }, 1500);
    }, 2500);

    win.on('closed', () => {
      clearTimeout(startDelay);
      void finish(true);
    });

    void win.loadURL(meta.loginUrl);
  });
}

export async function logoutPlatform(platform: PlatformId): Promise<PlatformAccountState> {
  clearStoredAccount(platform);
  if (platform === 'douyin') clearDouyinFollowCache();
  try {
    const ses = session.fromPartition(getPlatformPartition(platform));
    await ses.clearStorageData({ storages: ['cookies', 'localstorage'] });
  } catch {
    // ignore
  }
  return getAccountState(platform);
}
