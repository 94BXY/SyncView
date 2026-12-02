import { BrowserWindow, ipcMain, session } from 'electron';
import path from 'node:path';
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
const streamUrlCache = new Map<string, { at: number; flvMap: Record<string, string> }>();

export function getCachedDouyinFlvMap(room: string): Record<string, string> | null {
  const entry = streamUrlCache.get(room);
  if (!entry || Date.now() - entry.at > 15 * 60_000) return null;
  return entry.flvMap;
}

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
 * 从 /webcast/feed/follow_top 和 /aweme/v1/web/follow/feed 提取在播关注主播。
 * 注意：follow_top 里所有条目都是正在直播的关注主播（其 data.status 可能为 0，应直接视为 live）。
 */
function extractFromJson(
  node: unknown,
  found: Map<string, { item: StreamerItem; status: LiveStatusInfo }>,
  forceLive: boolean,
  depth = 0
): void {
  if (!node || depth > 10) return;
  if (typeof node === 'string') {
    const parsed = tryParseJsonString(node);
    if (parsed) extractFromJson(parsed, found, forceLive, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const el of node) extractFromJson(el, found, forceLive, depth + 1);
    return;
  }

  const obj = node as Record<string, any>;

  // 展开 cell_room.rawdata / room_data 等字符串化 JSON
  for (const key of ['rawdata', 'raw_data', 'room_data', 'roomData']) {
    if (typeof obj[key] === 'string') {
      const parsed = tryParseJsonString(obj[key]);
      if (parsed && typeof parsed === 'object') {
        extractFromJson(parsed, found, forceLive, depth + 1);
      }
    }
  }

  const roomObj =
    (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data) ? obj.data : null) ||
    (obj.room && typeof obj.room === 'object' ? obj.room : null) ||
    obj;
  const owner = roomObj?.owner || obj.owner || obj.user || obj.author;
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
          owner.avatar
      );
      const title = String(roomObj?.title || obj.title || '').trim();
      const rawStatus = roomObj?.status ?? obj.status;
      const isLive = forceLive ? true : rawStatus == null ? true : Number(rawStatus) === 2;
      const flvMap = roomObj?.stream_url?.flv_pull_url || obj?.stream_url?.flv_pull_url;
      if (flvMap && typeof flvMap === 'object' && Object.keys(flvMap).length > 0) {
        streamUrlCache.set(webRid, { at: Date.now(), flvMap });
      }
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
          title: title || '直播中',
          avatar,
        },
      });
    }
  }

  for (const [k, val] of Object.entries(obj)) {
    if (k === 'rawdata' || k === 'raw_data' || k === 'room_data' || k === 'roomData') continue;
    if (val && typeof val === 'object') {
      extractFromJson(val, found, forceLive, depth + 1);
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
        preload: path.join(__dirname, 'douyin_hook_preload.cjs'),
        nodeIntegration: false,
        contextIsolation: true,
        backgroundThrottling: false,
      },
    });
    win.webContents.setUserAgent(CHROME_UA);

    let doneTimer: NodeJS.Timeout | null = null;
    let settleTimer: NodeJS.Timeout | null = null;

    await new Promise<void>((resolve) => {
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (doneTimer) clearTimeout(doneTimer);
        if (settleTimer) clearTimeout(settleTimer);
        ipcMain.removeListener('sv:douyin-follow-hook', onHook);
        resolve();
      };

      const onHook = (event: Electron.IpcMainEvent, payload: { url: string; text: string }) => {
        if (win.isDestroyed() || event.sender.id !== win.webContents.id) return;
        try {
          const json = JSON.parse(payload.text);
          const isFollowTop = /follow_top/i.test(payload.url);
          const before = found.size;
          extractFromJson(json, found, isFollowTop);
          if (found.size > before && !settleTimer) {
            // 抓到数据后再留 1.2s 收完另一个并发关注接口，然后立刻结束
            settleTimer = setTimeout(finish, 1200);
          }
        } catch {
          // ignore
        }
      };

      ipcMain.on('sv:douyin-follow-hook', onHook);
      // 最多等待 8 秒，绝不卡死
      doneTimer = setTimeout(finish, 8000);
      void win.loadURL('https://www.douyin.com/follow', { userAgent: CHROME_UA }).catch(() => {});
    });

    if (!win.isDestroyed()) {
      win.destroy();
    }

    const items: StreamerItem[] = [];
    const statuses: Record<string, LiveStatusInfo> = {};
    for (const [id, entry] of found.entries()) {
      items.push(entry.item);
      statuses[id] = entry.status;
    }

    const note =
      items.length === 0
        ? '当前暂无在播的抖音关注主播（如果确定有人开播，请在「平台登录」里对抖音点「重登」重新扫码）'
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
