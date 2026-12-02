import { BrowserWindow, session } from 'electron';
import type { LiveStatusInfo, StreamerItem } from '../shared/types';
import { getPlatformPartition } from './auth';

interface DouyinFollowResult {
  items: StreamerItem[];
  statuses: Record<string, LiveStatusInfo>;
  note?: string;
}

const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let cache: { at: number; data: DouyinFollowResult } | null = null;
let inflight: Promise<DouyinFollowResult> | null = null;

function sanitizeImg(url?: string): string {
  if (!url) return '';
  const s = url.startsWith('//') ? `https:${url}` : url.replace(/^http:\/\//i, 'https://');
  return s.startsWith('https://') ? s : '';
}

function tryParseJsonString(val: unknown): unknown {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

/**
 * 递归从抖音关注接口返回的各种嵌套结构（含字符串化的 room_data / rawdata）中提取在播关注主播。
 */
function extractFromJson(
  node: unknown,
  found: Map<string, { item: StreamerItem; status: LiveStatusInfo }>,
  depth = 0
): void {
  if (!node || depth > 10) return;
  if (typeof node === 'string') {
    const parsed = tryParseJsonString(node);
    if (parsed) extractFromJson(parsed, found, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const el of node) extractFromJson(el, found, depth + 1);
    return;
  }

  const obj = node as Record<string, any>;

  // 展开抖音常见的字符串化 JSON 字段
  for (const key of ['room_data', 'rawdata', 'raw_data', 'roomData']) {
    if (typeof obj[key] === 'string') {
      const parsed = tryParseJsonString(obj[key]);
      if (parsed && typeof parsed === 'object') {
        const merged = { ...obj, ...(parsed as Record<string, any>) };
        extractFromJson(merged, found, depth + 1);
      }
    }
  }

  const roomObj =
    (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data) ? obj.data : null) ||
    (obj.room && typeof obj.room === 'object' ? obj.room : null) ||
    obj;
  const owner = roomObj?.owner || obj.owner || obj.user || obj.author || obj.anchor;
  const webRidRaw =
    obj.web_rid ||
    roomObj?.web_rid ||
    owner?.web_rid ||
    obj.webRid ||
    roomObj?.webRid ||
    '';

  if (webRidRaw && owner && (owner.nickname || owner.nick_name)) {
    const webRid = String(webRidRaw).trim();
    if (/^[A-Za-z0-9_]{1,32}$/.test(webRid)) {
      const id = `douyin-${webRid}`;
      const name = String(owner.nickname || owner.nick_name || webRid).trim();
      const avatar = sanitizeImg(
        owner.avatar_thumb?.url_list?.[0] ||
          owner.avatar_medium?.url_list?.[0] ||
          owner.avatar_larger?.url_list?.[0] ||
          owner.avatar_168x168?.url_list?.[0] ||
          owner.avatar
      );
      const title = String(roomObj?.title || obj.title || '').trim();
      const rawStatus = roomObj?.status ?? obj.status;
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

  for (const [k, val] of Object.entries(obj)) {
    if (k === 'room_data' || k === 'rawdata' || k === 'raw_data' || k === 'roomData') continue;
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
    const ses = session.fromPartition(partition);
    ses.setUserAgent(CHROME_UA);

    const win = new BrowserWindow({
      width: 1280,
      height: 820,
      show: false,
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
        backgroundThrottling: false,
      },
    });
    win.webContents.setUserAgent(CHROME_UA);

    const pendingReqIds = new Map<string, string>();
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
            (/(follow|webcast\/.*feed|live\/.*follow|following)/i.test(url))
          ) {
            pendingReqIds.set(String(params.requestId), url);
          }
        } else if (method === 'Network.loadingFinished') {
          const reqId = String(params?.requestId || '');
          const url = pendingReqIds.get(reqId);
          if (!url) return;
          pendingReqIds.delete(reqId);
          try {
            const bodyRes = await win.webContents.debugger.sendCommand('Network.getResponseBody', {
              requestId: reqId,
            });
            const text = bodyRes.base64Encoded
              ? Buffer.from(bodyRes.body, 'base64').toString('utf8')
              : String(bodyRes.body || '');
            if (!text || text.length < 10) return;
            // 只在可能是关注接口（非广场推荐）时解析，避免把推荐广场主播混进关注列表
            if (/follow/i.test(url)) {
              const json = JSON.parse(text);
              extractFromJson(json, found);
            }
          } catch {
            // ignore
          }
        }
      });
    } catch {
      debuggerAttached = false;
    }

    const waitMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

    try {
      // 入口 1：打开抖音主站关注页（顶部自带正在直播的关注主播栏，必触发 follow/feed 和 webcast follow 接口）
      await win.loadURL('https://www.douyin.com/follow', { userAgent: CHROME_UA }).catch(() => {});
      for (let i = 0; i < 12; i++) {
        await waitMs(450);
        if (found.size > 0) {
          await waitMs(600);
          break;
        }
      }

      // 入口 2：若主站关注页没抓到，再打开抖音直播首页并尝试点击“关注”导航
      if (found.size === 0 && !win.isDestroyed()) {
        await win.loadURL('https://live.douyin.com/', { userAgent: CHROME_UA }).catch(() => {});
        await waitMs(2200);
        if (!win.isDestroyed()) {
          await win.webContents
            .executeJavaScript(`(() => {
              const els = Array.from(document.querySelectorAll('a, div, span, li, button'));
              const target = els.find(el => el.children.length === 0 && (el.textContent || '').trim() === '关注');
              if (target) target.click();
            })()`)
            .catch(() => {});
          for (let i = 0; i < 8; i++) {
            await waitMs(450);
            if (found.size > 0) {
              await waitMs(500);
              break;
            }
          }
        }
      }

      // 入口 3：DOM 兜底提取当前页面上可见的直播间链接卡片
      if (found.size === 0 && !win.isDestroyed()) {
        const domItems = (await win.webContents
          .executeJavaScript(`(() => {
            const out = [];
            const seen = new Set();
            const links = Array.from(document.querySelectorAll('a[href*="live.douyin.com/"]'));
            for (const a of links) {
              const href = a.getAttribute('href') || '';
              const m = href.match(/live\\.douyin\\.com\\/([A-Za-z0-9_]{4,24})(?:\\?|$)/);
              if (!m) continue;
              const rid = m[1];
              if (['follow', 'category', 'record', 'download'].includes(rid.toLowerCase())) continue;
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
          })()`)
          .catch(() => [])) as Array<{ room: string; title: string; name: string; avatar: string }>;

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

    const note =
      items.length === 0
        ? '当前暂无在播的抖音关注主播，或抖音触发了登录校验（可点击「平台登录 -> 抖音重登」确认页面已登录）'
        : undefined;

    const result: DouyinFollowResult = { items, statuses, note };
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
