import { BrowserWindow } from 'electron';
import type { LiveStatusInfo, StreamerItem } from '../shared/types';
import { getPlatformPartition } from './auth';

interface DouyinFollowResult {
  items: StreamerItem[];
  statuses: Record<string, LiveStatusInfo>;
}

let cache: { at: number; data: DouyinFollowResult } | null = null;
let inflight: Promise<DouyinFollowResult> | null = null;

function sanitizeImg(url?: string): string {
  if (!url) return '';
  const s = url.startsWith('//') ? `https:${url}` : url.replace(/^http:\/\//i, 'https://');
  return s.startsWith('https://') ? s : '';
}

/**
 * 递归从抖音 feed/follow 接口返回的各种嵌套结构中提取在播关注主播。
 */
function extractFromJson(
  node: unknown,
  found: Map<string, { item: StreamerItem; status: LiveStatusInfo }>,
  depth = 0
): void {
  if (!node || typeof node !== 'object' || depth > 8) return;
  if (Array.isArray(node)) {
    for (const el of node) extractFromJson(el, found, depth + 1);
    return;
  }

  const obj = node as Record<string, any>;
  // 常见结构：{ web_rid, data: { status, title, owner: { nickname, avatar_thumb } } }
  // 或者：{ web_rid, room: { status, title, owner: ... } }
  // 或者：{ status, title, owner: { web_rid, nickname, ... } }
  const roomObj =
    (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data) ? obj.data : null) ||
    (obj.room && typeof obj.room === 'object' ? obj.room : null) ||
    obj;
  const owner = roomObj?.owner || obj.owner || obj.user || obj.author;
  const webRidRaw =
    obj.web_rid ||
    roomObj?.web_rid ||
    owner?.web_rid ||
    (typeof obj.room_id_str === 'string' && obj.web_rid ? obj.web_rid : '');

  if (webRidRaw && owner && (owner.nickname || owner.nick_name)) {
    const webRid = String(webRidRaw).trim();
    if (/^[A-Za-z0-9_]{1,32}$/.test(webRid)) {
      const id = `douyin-${webRid}`;
      const name = String(owner.nickname || owner.nick_name || webRid).trim();
      const avatar = sanitizeImg(
        owner.avatar_thumb?.url_list?.[0] ||
          owner.avatar_medium?.url_list?.[0] ||
          owner.avatar_larger?.url_list?.[0] ||
          owner.avatar
      );
      const title = String(roomObj?.title || obj.title || '').trim();
      const rawStatus = roomObj?.status ?? obj.status;
      // 关注直播页返回的基本都是在播（status === 2，若未给 status 默认视为在播）
      const isLive = rawStatus == null ? true : Number(rawStatus) === 2;
      found.set(id, {
        item: {
          id,
          name,
          platform: 'douyin',
          room: webRid,
          avatar,
          source: 'following',
        },
        status: {
          state: isLive ? 'live' : 'offline',
          name,
          title,
          avatar,
        },
      });
    }
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      extractFromJson(val, found, depth + 1);
    }
  }
}

export async function fetchDouyinFollowedViaWeb(force = false): Promise<DouyinFollowResult> {
  if (!force && cache && Date.now() - cache.at < 2 * 60_000) {
    return cache.data;
  }
  if (inflight) return inflight;

  inflight = (async (): Promise<DouyinFollowResult> => {
    const found = new Map<string, { item: StreamerItem; status: LiveStatusInfo }>();
    const partition = getPlatformPartition('douyin');

    const win = new BrowserWindow({
      width: 1280,
      height: 800,
      show: false,
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
        backgroundThrottling: false,
      },
    });

    const pendingReqIds = new Set<string>();
    let resolveEarly: (() => void) | null = null;
    let debuggerAttached = false;

    try {
      win.webContents.debugger.attach('1.3');
      debuggerAttached = true;
      await win.webContents.debugger.sendCommand('Network.enable');

      win.webContents.debugger.on('message', async (_event, method, params) => {
        if (method === 'Network.responseReceived') {
          const url = String(params?.response?.url || '');
          const mime = String(params?.response?.mimeType || '');
          if (
            mime.includes('json') &&
            (/webcast\/.*(follow|feed)/i.test(url) || /follow\/.*live/i.test(url))
          ) {
            pendingReqIds.add(String(params.requestId));
          }
        } else if (method === 'Network.loadingFinished') {
          const reqId = String(params?.requestId || '');
          if (!pendingReqIds.has(reqId)) return;
          pendingReqIds.delete(reqId);
          try {
            const bodyRes = await win.webContents.debugger.sendCommand('Network.getResponseBody', {
              requestId: reqId,
            });
            const text = bodyRes.base64Encoded
              ? Buffer.from(bodyRes.body, 'base64').toString('utf8')
              : String(bodyRes.body || '');
            const json = JSON.parse(text);
            const before = found.size;
            extractFromJson(json, found);
            if (found.size > before && resolveEarly) {
              // 留 600ms 收完可能并发的分页请求
              setTimeout(() => resolveEarly?.(), 600);
            }
          } catch {
            // ignore parse errors
          }
        }
      });
    } catch {
      debuggerAttached = false;
    }

    const donePromise = new Promise<void>((resolve) => {
      resolveEarly = resolve;
      setTimeout(resolve, 9500);
    });

    try {
      void win.loadURL('https://live.douyin.com/follow');
      await donePromise;

      // 兜底：若网络拦截没抓到，直接从已渲染的关注页 DOM 提取直播间卡片
      if (found.size === 0 && !win.isDestroyed()) {
        const domItems = (await win.webContents.executeJavaScript(`
          (() => {
            const out = [];
            const seen = new Set();
            const links = Array.from(document.querySelectorAll('a[href*="live.douyin.com/"], a[href^="/"]'));
            for (const a of links) {
              const href = a.getAttribute('href') || '';
              const m = href.match(/(?:live\\.douyin\\.com)?\\/([0-9]{6,18})(?:\\?|$)/);
              if (!m) continue;
              const rid = m[1];
              if (seen.has(rid)) continue;
              seen.add(rid);
              const text = (a.innerText || '').split(/\\r?\\n/).map(s => s.trim()).filter(Boolean);
              const img = a.querySelector('img');
              out.push({
                room: rid,
                title: text[0] || '',
                name: text[1] || text[0] || rid,
                avatar: img ? (img.getAttribute('src') || '') : ''
              });
            }
            return out;
          })()
        `)) as Array<{ room: string; title: string; name: string; avatar: string }>;

        if (Array.isArray(domItems)) {
          for (const d of domItems) {
            const id = `douyin-${d.room}`;
            const avatar = sanitizeImg(d.avatar);
            found.set(id, {
              item: {
                id,
                name: d.name || d.room,
                platform: 'douyin',
                room: d.room,
                avatar,
                source: 'following',
              },
              status: {
                state: 'live',
                name: d.name || d.room,
                title: d.title || '直播中',
                avatar,
              },
            });
          }
        }
      }
    } finally {
      if (debuggerAttached && !win.isDestroyed()) {
        try {
          win.webContents.debugger.detach();
        } catch {
          // ignore
        }
      }
      if (!win.isDestroyed()) {
        win.destroy();
      }
    }

    const items: StreamerItem[] = [];
    const statuses: Record<string, LiveStatusInfo> = {};
    for (const [id, entry] of found.entries()) {
      items.push(entry.item);
      statuses[id] = entry.status;
    }

    const result = { items, statuses };
    cache = { at: Date.now(), data: result };
    return result;
  })();

  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

export function clearDouyinFollowCache(): void {
  cache = null;
}
