import crypto from 'node:crypto';
import type {
  ApexEvent,
  ApexRosterData,
  LiveStatusInfo,
  PlatformId,
  QualityOption,
  StreamerItem,
} from '../shared/types';
import { getRoomUrl } from '../shared/platforms';
import { getStoredAccount } from './store';
import type { RelayTarget } from './relay';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const SUPPORTED = new Set<string>(['bilibili', 'douyu', 'huya', 'douyin']);

const DOUYU_GUEST_DID = crypto.randomBytes(16).toString('hex');
let douyuEncCache: {
  did: string;
  key: string;
  rand_str: string;
  enc_time: number;
  enc_data: string;
  is_special?: number;
  expire_at: number;
  at: number;
} | null = null;

let douyinGuestTtwid = '';
let apexCache: { at: number; data: ApexRosterData } | null = null;

function md5(text: string): string {
  return crypto.createHash('md5').update(text, 'utf8').digest('hex');
}

function getCookieField(cookie: string, name: string): string {
  const re = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`, 'i');
  const m = cookie.match(re);
  return m ? m[1].trim() : '';
}

function stripCookieField(cookie: string, name: string): string {
  return cookie
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p && !p.toLowerCase().startsWith(`${name.toLowerCase()}=`))
    .join('; ');
}

function sanitizeImage(url?: string): string {
  if (!url) return '';
  const s = url.startsWith('//') ? `https:${url}` : url.replace(/^http:\/\//i, 'https://');
  return s.startsWith('https://') ? s : '';
}

/* ==================== 1. Evo Apex 列表 ==================== */

const EVO_ESPORTS_URL = 'https://dl.evotracker.cn/esports.json';
const EVO_LOGO_BASE = 'https://dl.evotracker.cn/esports/logos/';

export async function fetchApexRoster(force = false): Promise<ApexRosterData> {
  if (!force && apexCache && Date.now() - apexCache.at < 5 * 60_000) {
    return apexCache.data;
  }
  try {
    const res = await fetch(EVO_ESPORTS_URL, {
      headers: { 'User-Agent': 'SyncView/0.1', 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = (await res.json()) as Record<string, any>;
    const players: StreamerItem[] = [];
    for (const p of Array.isArray(raw.players) ? raw.players : []) {
      const plat = String(p?.platform || '');
      const room = String(p?.room || '');
      if (SUPPORTED.has(plat) && room) {
        players.push({
          id: String(p.id || `${plat}-${room}`),
          name: String(p.name || room),
          platform: plat as PlatformId,
          room,
          team: String(p.team || ''),
          source: 'apex',
        });
      }
    }

    const streamers: StreamerItem[] = [];
    for (const s of Array.isArray(raw.streamers) ? raw.streamers : []) {
      const plat = String(s?.platform || '');
      const room = String(s?.room || '');
      if (SUPPORTED.has(plat) && room) {
        streamers.push({
          id: String(s.id || `${plat}-${room}`),
          name: String(s.name || room),
          platform: plat as PlatformId,
          room,
          source: 'apex',
        });
      }
    }

    const events: ApexEvent[] = [];
    for (const ev of Array.isArray(raw.events) ? raw.events : []) {
      if (!ev?.id || !ev?.name) continue;
      const main: StreamerItem[] = [];
      for (const m of Array.isArray(ev.main) ? ev.main : []) {
        const plat = String(m?.platform || '');
        const room = String(m?.room || '');
        if (SUPPORTED.has(plat) && room) {
          main.push({
            id: String(m.id || `${plat}-${room}`),
            name: String(m.name || '主舞台'),
            platform: plat as PlatformId,
            room,
            team: '主舞台',
            main: true,
            source: 'apex',
          });
        }
      }
      events.push({
        id: String(ev.id),
        name: String(ev.name),
        type: String(ev.type || ''),
        stage: String(ev.stage || ''),
        start: String(ev.start || ''),
        end: String(ev.end || ''),
        teams: Array.isArray(ev.teams) ? ev.teams.map(String) : [],
        main,
      });
    }

    const teams: Record<string, { logo?: string }> = {};
    if (raw.teams && typeof raw.teams === 'object') {
      for (const [k, v] of Object.entries(raw.teams as Record<string, any>)) {
        if (v?.logo && typeof v.logo === 'string') {
          teams[k] = { logo: EVO_LOGO_BASE + v.logo };
        }
      }
    }

    const data: ApexRosterData = {
      updated: typeof raw.updated === 'string' ? raw.updated : null,
      events,
      players,
      streamers,
      teams,
    };
    apexCache = { at: Date.now(), data };
    return data;
  } catch (err) {
    if (apexCache) return apexCache.data;
    return {
      updated: null,
      events: [],
      players: [],
      streamers: [],
      teams: {},
      error: `无法加载 Evo Apex 列表：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/* ==================== 2. 开播状态查询 ==================== */

async function ensureDouyinTtwid(): Promise<string> {
  const stored = getStoredAccount('douyin');
  if (stored?.cookie) return stored.cookie;
  if (douyinGuestTtwid) return `ttwid=${douyinGuestTtwid}`;
  try {
    const res = await fetch('https://live.douyin.com/?from_nav=1', {
      headers: { 'User-Agent': UA, Referer: 'https://live.douyin.com/' },
    });
    const setCookie = res.headers.get('set-cookie') || '';
    const m = setCookie.match(/ttwid=([^;]+)/);
    if (m && m[1]) {
      douyinGuestTtwid = m[1];
      return `ttwid=${douyinGuestTtwid}`;
    }
  } catch {
    // ignore
  }
  return '';
}

function randomMsToken(len = 107): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

async function queryBilibiliBatch(
  items: Array<{ id: string; room: string }>
): Promise<Record<string, LiveStatusInfo>> {
  const out: Record<string, LiveStatusInfo> = {};
  const chunkSize = 30;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const qs = chunk.map((it) => `room_ids=${encodeURIComponent(it.room)}`).join('&');
    try {
      const res = await fetch(
        `https://api.live.bilibili.com/xlive/web-room/v1/index/getRoomBaseInfo?req_biz=web_room_componet&${qs}`,
        { headers: { 'User-Agent': UA, Referer: 'https://live.bilibili.com/' } }
      );
      const json = (await res.json()) as Record<string, any>;
      const byId = json?.data?.by_room_ids || {};
      const lookup = new Map<string, any>();
      for (const [k, v] of Object.entries(byId as Record<string, any>)) {
        lookup.set(String(k), v);
        if (v?.short_id) lookup.set(String(v.short_id), v);
      }
      for (const it of chunk) {
        const info = lookup.get(String(it.room));
        if (!info) {
          out[it.id] = { state: 'missing' };
          continue;
        }
        const st = Number(info.live_status);
        out[it.id] = {
          state: st === 1 ? 'live' : 'offline',
          loop: st === 2,
          name: String(info.uname || ''),
          title: String(info.title || ''),
          avatar: sanitizeImage(info.cover),
          since:
            st === 1 && info.live_time
              ? Math.floor(new Date(String(info.live_time).replace(' ', 'T') + '+08:00').getTime() / 1000) || null
              : null,
        };
      }
    } catch (err) {
      for (const it of chunk) {
        out[it.id] = { state: 'error', error: err instanceof Error ? err.message : String(err) };
      }
    }
  }
  return out;
}

async function queryDouyuOne(room: string): Promise<LiveStatusInfo> {
  try {
    const res = await fetch(`https://www.douyu.com/betard/${encodeURIComponent(room)}`, {
      headers: { 'User-Agent': UA, Referer: `https://www.douyu.com/${room}` },
    });
    const text = await res.text();
    if (text.includes('该房间目前没有开放')) return { state: 'missing' };
    const data = JSON.parse(text) as Record<string, any>;
    const r = data?.data?.room || data?.data || data?.room || data;
    if (!r?.room_id) return { state: 'error', error: '房间数据异常' };
    const loop = Number(r.videoLoop) === 1 || Number(r.isLoop) === 1;
    const live = Number(r.show_status) === 1 && !loop;
    return {
      state: live ? 'live' : 'offline',
      loop: loop && Number(r.show_status) === 1,
      name: String(r.nickname || r.owner_name || ''),
      title: String(r.room_name || ''),
      avatar: sanitizeImage(r.avatar_mid || r.avatar?.middle),
      since: live && Number(r.show_time) > 0 ? Number(r.show_time) : null,
    };
  } catch (err) {
    return { state: 'error', error: err instanceof Error ? err.message : String(err) };
  }
}

async function queryHuyaOne(room: string): Promise<LiveStatusInfo> {
  try {
    const res = await fetch(
      `https://mp.huya.com/cache.php?m=Live&do=profileRoom&roomid=${encodeURIComponent(room)}&showSecret=1`,
      {
        headers: {
          'User-Agent': UA,
          Referer: 'https://www.huya.com/',
          Origin: 'https://www.huya.com',
        },
      }
    );
    const json = (await res.json()) as Record<string, any>;
    if (Number(json.status) === 422) return { state: 'missing' };
    const data = json?.data;
    if (Number(json.status) !== 200 || !data) return { state: 'error', error: `status=${json.status}` };
    const liveStatus = String(data.liveStatus || '').toUpperCase();
    const profile = data.profileInfo || {};
    const liveData = data.liveData || {};
    return {
      state: liveStatus === 'ON' ? 'live' : 'offline',
      loop: liveStatus === 'REPLAY',
      name: String(profile.nick || liveData.nick || ''),
      title: String(liveData.introduction || liveData.roomName || ''),
      avatar: sanitizeImage(profile.avatar180 || liveData.avatar180),
      since: liveStatus === 'ON' && Number(liveData.startTime) > 0 ? Number(liveData.startTime) : null,
    };
  } catch (err) {
    return { state: 'error', error: err instanceof Error ? err.message : String(err) };
  }
}

async function fetchDouyinEnter(room: string): Promise<Record<string, any>> {
  const cookie = await ensureDouyinTtwid();
  const params = new URLSearchParams({
    app_name: 'douyin_web',
    enter_from: 'web_live',
    live_id: '1',
    is_need_double_stream: 'false',
    aid: '6383',
    device_platform: 'web',
    browser_language: 'zh-CN',
    browser_platform: 'Win32',
    browser_name: 'Edge',
    browser_version: '130.0.0.0',
    web_rid: room,
    msToken: randomMsToken(),
  });
  const res = await fetch(`https://live.douyin.com/webcast/room/web/enter/?${params.toString()}`, {
    headers: {
      'User-Agent': UA,
      Referer: 'https://live.douyin.com/',
      Cookie: cookie,
    },
  });
  return (await res.json()) as Record<string, any>;
}

async function queryDouyinOne(room: string): Promise<LiveStatusInfo> {
  try {
    const json = await fetchDouyinEnter(room);
    if (Number(json.status_code) === 4001038) return { state: 'missing' };
    const list = json?.data?.data;
    const user = json?.data?.user || {};
    if (Array.isArray(list) && list.length > 0) {
      const r = list[0];
      const live = Number(r.status) === 2;
      return {
        state: live ? 'live' : 'offline',
        name: String(r.owner?.nickname || user.nickname || ''),
        title: String(r.title || ''),
        avatar: sanitizeImage(r.owner?.avatar_thumb?.url_list?.[0] || user.avatar_thumb?.url_list?.[0]),
        since: null,
      };
    }
    return {
      state: 'offline',
      name: String(user.nickname || ''),
      avatar: sanitizeImage(user.avatar_thumb?.url_list?.[0]),
    };
  } catch (err) {
    return { state: 'error', error: err instanceof Error ? err.message : String(err) };
  }
}

export async function queryLiveStatuses(
  items: Array<{ id: string; platform: PlatformId; room: string }>
): Promise<Record<string, LiveStatusInfo>> {
  const out: Record<string, LiveStatusInfo> = {};
  const biliItems = items.filter((i) => i.platform === 'bilibili');
  const others = items.filter((i) => i.platform !== 'bilibili');

  const tasks: Array<Promise<void>> = [];
  if (biliItems.length > 0) {
    tasks.push(
      queryBilibiliBatch(biliItems).then((res) => {
        Object.assign(out, res);
      })
    );
  }

  // 限制并发，避免被风控
  const concurrency = 5;
  let cursor = 0;
  const worker = async () => {
    while (cursor < others.length) {
      const item = others[cursor++];
      if (item.platform === 'douyu') {
        out[item.id] = await queryDouyuOne(item.room);
      } else if (item.platform === 'huya') {
        out[item.id] = await queryHuyaOne(item.room);
      } else if (item.platform === 'douyin') {
        out[item.id] = await queryDouyinOne(item.room);
      }
    }
  };
  for (let i = 0; i < Math.min(concurrency, others.length); i++) {
    tasks.push(worker());
  }

  await Promise.all(tasks);
  return out;
}

/* ==================== 3. 直播流地址解析 ==================== */

export interface ResolvedPlatformStream {
  relayTarget: RelayTarget;
  qualities: QualityOption[];
  applied: string;
  logged: boolean;
  roomUrl: string;
}

async function resolveBilibiliStream(room: string, quality?: string): Promise<ResolvedPlatformStream> {
  const stored = getStoredAccount('bilibili');
  const qn = quality && /^\d+$/.test(quality) ? quality : '10000';
  const url = `https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo?protocol=0,1&format=0,1&codec=0&platform=web&room_id=${encodeURIComponent(
    room
  )}&qn=${qn}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Referer: 'https://live.bilibili.com/',
      Origin: 'https://live.bilibili.com',
      ...(stored?.cookie ? { Cookie: stored.cookie } : {}),
    },
  });
  const json = (await res.json()) as Record<string, any>;
  if (json.code !== 0) throw new Error(`B站接口返回 code=${json.code}`);
  if (Number(json.data?.live_status) !== 1) throw new Error('该 B站 直播间当前未开播');

  const play = json.data?.playurl_info?.playurl || {};
  const qnNames = new Map<string, string>();
  for (const q of Array.isArray(play.g_qn_desc) ? play.g_qn_desc : []) {
    if (q?.qn != null) qnNames.set(String(q.qn), String(q.desc || q.qn));
  }

  let flvCodec: any = null;
  let hlsCodec: any = null;
  for (const stream of Array.isArray(play.stream) ? play.stream : []) {
    for (const fmt of Array.isArray(stream.format) ? stream.format : []) {
      for (const codec of Array.isArray(fmt.codec) ? fmt.codec : []) {
        if (codec.codec_name !== 'avc') continue;
        if (stream.protocol_name === 'http_stream' && fmt.format_name === 'flv' && !flvCodec) {
          flvCodec = codec;
        }
        if (stream.protocol_name === 'http_hls' && fmt.format_name === 'ts' && !hlsCodec) {
          hlsCodec = codec;
        }
      }
    }
  }

  const buildUrls = (codec: any): string[] => {
    if (!codec || !Array.isArray(codec.url_info)) return [];
    const list: string[] = [];
    for (const info of codec.url_info) {
      const full = `${info.host || ''}${codec.base_url || ''}${info.extra || ''}`;
      if (full.startsWith('https://')) list.push(full);
    }
    return list.sort((a, b) => Number(a.includes('mcdn')) - Number(b.includes('mcdn')));
  };

  const chosen = flvCodec || hlsCodec;
  if (!chosen) throw new Error('未获取到 B站 H.264 视频流');

  const flvUrls = buildUrls(flvCodec);
  const hlsUrls = buildUrls(hlsCodec);
  const useFlv = flvUrls.length > 0;
  const acceptQn: string[] = Array.isArray(chosen.accept_qn) ? chosen.accept_qn.map(String) : [];

  return {
    relayTarget: {
      kind: useFlv ? 'flv' : 'mpegts',
      urls: useFlv ? flvUrls : hlsUrls,
      headers: {
        'User-Agent': UA,
        Referer: 'https://live.bilibili.com/',
        Origin: 'https://live.bilibili.com',
      },
    },
    qualities: acceptQn.map((id) => ({ id, name: qnNames.get(id) || id })),
    applied: String(chosen.current_qn || qn),
    logged: Boolean(stored?.cookie),
    roomUrl: getRoomUrl('bilibili', room),
  };
}

async function resolveDouyuStream(room: string, quality?: string): Promise<ResolvedPlatformStream> {
  const stored = getStoredAccount('douyu');
  const loggedDid = stored?.cookie ? getCookieField(stored.cookie, 'dy_did') : '';
  const did = loggedDid || DOUYU_GUEST_DID;
  const cookie = stored?.cookie
    ? `dy_did=${did}; acf_did=${did}; ${stripCookieField(stored.cookie, 'LTP0')}`
    : `dy_did=${did}; acf_did=${did}`;

  const getEnc = async (force = false) => {
    const now = Math.floor(Date.now() / 1000);
    if (
      !force &&
      douyuEncCache &&
      douyuEncCache.did === did &&
      now - douyuEncCache.at < 270 &&
      douyuEncCache.expire_at > now + 30
    ) {
      return douyuEncCache;
    }
    const res = await fetch(
      `https://www.douyu.com/wgapi/livenc/liveweb/websec/getEncryption?did=${encodeURIComponent(did)}`,
      {
        headers: {
          'User-Agent': UA,
          Referer: `https://www.douyu.com/${room}`,
          Origin: 'https://www.douyu.com',
          Cookie: cookie,
        },
      }
    );
    const json = (await res.json()) as Record<string, any>;
    if (json.error !== 0 || !json.data) throw new Error(`斗鱼签名接口异常 error=${json.error}`);
    douyuEncCache = {
      did,
      key: String(json.data.key),
      rand_str: String(json.data.rand_str),
      enc_time: Number(json.data.enc_time),
      enc_data: String(json.data.enc_data),
      is_special: json.data.is_special,
      expire_at: Number(json.data.expire_at),
      at: now,
    };
    return douyuEncCache;
  };

  let playData: Record<string, any> | null = null;
  let lastErr = '未获取到斗鱼流';
  for (let attempt = 0; attempt < 2; attempt++) {
    const enc = await getEnc(attempt > 0);
    const tt = Math.floor(Date.now() / 1000);
    let secret = enc.rand_str;
    for (let i = 0; i < enc.enc_time; i++) {
      secret = md5(secret + enc.key);
    }
    const suffix = enc.is_special === 1 ? '' : `${room}${tt}`;
    const auth = md5(secret + enc.key + suffix);

    const form = new URLSearchParams({
      enc_data: enc.enc_data,
      tt: String(tt),
      did,
      auth,
      cdn: '',
      rate: quality && /^-?\d+$/.test(quality) ? quality : '0',
      hevc: '0',
      fa: '0',
      ive: '0',
      ver: 'Douyu_new',
      iar: '0',
    });

    const res = await fetch(`https://www.douyu.com/lapi/live/getH5PlayV1/${encodeURIComponent(room)}`, {
      method: 'POST',
      body: form.toString(),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': UA,
        Referer: `https://www.douyu.com/${room}`,
        Origin: 'https://www.douyu.com',
        Cookie: cookie,
      },
    });
    const json = (await res.json()) as Record<string, any>;
    if (json.error === 0 && json.data?.rtmp_url && json.data?.rtmp_live) {
      playData = json.data;
      break;
    }
    lastErr = `斗鱼返回 error=${json.error} (${json.msg || ''})`;
  }

  if (!playData) throw new Error(lastErr);
  const fullUrl = `${String(playData.rtmp_url).replace(/\/$/, '')}/${String(playData.rtmp_live).replace(/^\//, '')}`;
  const qualities: QualityOption[] = Array.isArray(playData.multirates)
    ? playData.multirates.map((m: any) => ({ id: String(m.rate), name: String(m.name || m.rate) }))
    : [{ id: String(playData.rate ?? 0), name: '默认' }];

  return {
    relayTarget: {
      kind: 'flv',
      urls: [fullUrl],
      headers: {
        'User-Agent': UA,
        Referer: `https://www.douyu.com/${room}`,
        Origin: 'https://www.douyu.com',
      },
    },
    qualities,
    applied: String(playData.rate ?? 0),
    logged: Boolean(stored?.cookie),
    roomUrl: getRoomUrl('douyu', room),
  };
}

function buildHuyaAntiCode(streamName: string, rawAntiCode: string): string {
  const params = new URLSearchParams(rawAntiCode);
  const fm = params.get('fm') || '';
  const ctype = params.get('ctype') || 'huya_live';
  const fs = params.get('fs') || '';
  const t = params.get('t') || '100';
  const uid = String(Math.floor(1400000000000 + Math.random() * 100000000));
  const seqid = String(Number(uid) + Date.now());
  const wsTime = Math.floor(Date.now() / 1000 + 21600).toString(16);

  let secretPrefix = '';
  try {
    const decoded = Buffer.from(decodeURIComponent(fm), 'base64').toString('utf8');
    secretPrefix = decoded.split('_')[0] || '';
  } catch {
    secretPrefix = '';
  }

  const ss = md5(`${seqid}|${ctype}|${t}`);
  const wsSecret = md5(`${secretPrefix}_${uid}_${streamName}_${ss}_${wsTime}`);

  const out = new URLSearchParams({
    wsSecret,
    wsTime,
    ctype,
    seqid,
    uid,
    fs,
    ver: '1',
    t,
    sv: '2401090219',
  });
  return out.toString();
}

async function resolveHuyaStream(room: string, quality?: string): Promise<ResolvedPlatformStream> {
  const res = await fetch(
    `https://mp.huya.com/cache.php?m=Live&do=profileRoom&roomid=${encodeURIComponent(room)}&showSecret=1`,
    {
      headers: {
        'User-Agent': UA,
        Referer: 'https://www.huya.com/',
        Origin: 'https://www.huya.com',
      },
    }
  );
  const json = (await res.json()) as Record<string, any>;
  if (Number(json.status) !== 200 || !json.data) throw new Error('虎牙房间查询失败');
  if (String(json.data.liveStatus).toUpperCase() !== 'ON') throw new Error('该虎牙直播间当前未开播');

  const streamInfoList = json.data?.stream?.baseSteamInfoList;
  if (!Array.isArray(streamInfoList) || streamInfoList.length === 0) {
    throw new Error('未获取到虎牙直播流列表');
  }

  const bitRates = Array.isArray(json.data?.stream?.vBitRateInfoList)
    ? json.data.stream.vBitRateInfoList
    : [];
  const qualities: QualityOption[] =
    bitRates.length > 0
      ? bitRates.map((b: any) => ({ id: String(b.iBitRate ?? 0), name: String(b.sDisplayName || '原画') }))
      : [{ id: '0', name: '原画' }];

  const chosenRate = quality && /^\d+$/.test(quality) ? quality : qualities[0].id;
  const urls: string[] = [];
  for (const item of streamInfoList) {
    if (!item?.sFlvUrl || !item?.sStreamName || !item?.sFlvAntiCode) continue;
    const anti = buildHuyaAntiCode(String(item.sStreamName), String(item.sFlvAntiCode));
    const ratioParam = chosenRate && chosenRate !== '0' ? `&ratio=${chosenRate}` : '';
    const base = String(item.sFlvUrl).replace(/^http:\/\//i, 'https://');
    urls.push(`${base}/${item.sStreamName}.${item.sFlvUrlSuffix || 'flv'}?${anti}${ratioParam}`);
  }
  if (urls.length === 0) throw new Error('未解析出可用的虎牙 FLV 线路');

  return {
    relayTarget: {
      kind: 'flv',
      urls,
      headers: {
        'User-Agent': UA,
        Referer: 'https://www.huya.com/',
        Origin: 'https://www.huya.com',
      },
    },
    qualities,
    applied: chosenRate,
    logged: Boolean(getStoredAccount('huya')?.cookie),
    roomUrl: getRoomUrl('huya', room),
  };
}

async function resolveDouyinStream(room: string, quality?: string): Promise<ResolvedPlatformStream> {
  const json = await fetchDouyinEnter(room);
  const list = json?.data?.data;
  if (!Array.isArray(list) || list.length === 0 || Number(list[0]?.status) !== 2) {
    throw new Error('该抖音直播间当前未开播');
  }
  const r = list[0];
  const flvMap: Record<string, string> = r.stream_url?.flv_pull_url || {};
  const labelMap: Record<string, string> = {
    FULL_HD1: '原画 1080P',
    HD1: '超清 720P',
    SD1: '高清 540P',
    SD2: '标清',
  };
  const order = ['FULL_HD1', 'HD1', 'SD1', 'SD2'];
  const keys = Object.keys(flvMap).sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  if (keys.length === 0) throw new Error('未获取到抖音 FLV 视频地址');

  const chosen = quality && flvMap[quality] ? quality : keys[0];
  const rawUrl = String(flvMap[chosen]).replace(/^http:\/\//i, 'https://');
  const qualities: QualityOption[] = keys.map((k) => ({ id: k, name: labelMap[k] || k }));

  return {
    relayTarget: {
      kind: 'flv',
      urls: [rawUrl],
      headers: {
        'User-Agent': UA,
        Referer: 'https://live.douyin.com/',
      },
    },
    qualities,
    applied: chosen,
    logged: Boolean(getStoredAccount('douyin')?.cookie),
    roomUrl: getRoomUrl('douyin', room),
  };
}

export async function resolvePlatformStream(
  platform: PlatformId,
  room: string,
  quality?: string
): Promise<ResolvedPlatformStream> {
  if (platform === 'bilibili') return resolveBilibiliStream(room, quality);
  if (platform === 'douyu') return resolveDouyuStream(room, quality);
  if (platform === 'huya') return resolveHuyaStream(room, quality);
  return resolveDouyinStream(room, quality);
}

/* ==================== 4. 同步已登录账号的关注主播列表 ==================== */

export async function fetchFollowedStreamers(targetPlatform?: PlatformId): Promise<{
  items: StreamerItem[];
  statuses: Record<string, LiveStatusInfo>;
  errors: Partial<Record<PlatformId, string>>;
}> {
  const items: StreamerItem[] = [];
  const statuses: Record<string, LiveStatusInfo> = {};
  const errors: Partial<Record<PlatformId, string>> = {};
  const platforms: PlatformId[] = targetPlatform
    ? [targetPlatform]
    : ['bilibili', 'douyu', 'huya', 'douyin'];

  await Promise.all(
    platforms.map(async (plat) => {
      const stored = getStoredAccount(plat);
      if (!stored?.cookie) return;

      try {
        if (plat === 'bilibili') {
          const res = await fetch(
            'https://api.live.bilibili.com/xlive/web-ucenter/user/following?page=1&page_size=29&ignoreRecord=1&hit_ab=true',
            {
              headers: {
                'User-Agent': UA,
                Referer: 'https://live.bilibili.com/',
                Cookie: stored.cookie,
              },
            }
          );
          const json = (await res.json()) as Record<string, any>;
          if (json.code !== 0) throw new Error(json.message || `code=${json.code}`);
          for (const entry of Array.isArray(json.data?.list) ? json.data.list : []) {
            const room = String(entry.roomid || '');
            if (!room) continue;
            const id = `bilibili-${room}`;
            items.push({
              id,
              name: String(entry.uname || room),
              platform: 'bilibili',
              room,
              avatar: sanitizeImage(entry.face),
              source: 'following',
            });
            statuses[id] = {
              state: Number(entry.live_status) === 1 ? 'live' : 'offline',
              name: String(entry.uname || ''),
              title: String(entry.title || ''),
              avatar: sanitizeImage(entry.face),
            };
          }
        } else if (plat === 'douyu') {
          const res = await fetch('https://www.douyu.com/wgapi/livenc/liveweb/follow/list?sort=0&cid1=0', {
            headers: {
              'User-Agent': UA,
              Referer: 'https://www.douyu.com/directory/myFollow',
              Cookie: stored.cookie,
            },
          });
          const json = (await res.json()) as Record<string, any>;
          if (json.error !== 0) throw new Error(json.msg || `error=${json.error}`);
          for (const entry of Array.isArray(json.data?.list) ? json.data.list : []) {
            const room = String(entry.room_id || '');
            if (!room) continue;
            const id = `douyu-${room}`;
            items.push({
              id,
              name: String(entry.nickname || room),
              platform: 'douyu',
              room,
              avatar: sanitizeImage(entry.avatar_small),
              source: 'following',
            });
            const live = Number(entry.show_status) === 1 && Number(entry.videoLoop) !== 1;
            statuses[id] = {
              state: live ? 'live' : 'offline',
              name: String(entry.nickname || ''),
              title: String(entry.room_name || ''),
              avatar: sanitizeImage(entry.avatar_small),
            };
          }
        } else if (plat === 'huya') {
          const yyuid = getCookieField(stored.cookie, 'yyuid') || getCookieField(stored.cookie, 'udb_uid');
          if (!yyuid) throw new Error('未从虎牙登录态中解析到 UID，可重新登录');
          const res = await fetch(
            `https://fw.huya.com/dispatch?do=subscribeList&uid=${encodeURIComponent(yyuid)}&page=1&pageSize=50`,
            {
              headers: {
                'User-Agent': UA,
                Referer: 'https://www.huya.com/',
                Cookie: stored.cookie,
              },
            }
          );
          const json = (await res.json()) as Record<string, any>;
          const list = json?.result?.list || [];
          for (const entry of Array.isArray(list) ? list : []) {
            const room = String(entry.profileRoom || '');
            if (!room) continue;
            const id = `huya-${room}`;
            items.push({
              id,
              name: String(entry.nick || room),
              platform: 'huya',
              room,
              avatar: sanitizeImage(entry.avatar180),
              source: 'following',
            });
            statuses[id] = {
              state: entry.isLive ? 'live' : 'offline',
              name: String(entry.nick || ''),
              title: String(entry.intro || ''),
              avatar: sanitizeImage(entry.avatar180),
            };
          }
        } else if (plat === 'douyin') {
          const res = await fetch(
            'https://live.douyin.com/webcast/feed/?aid=6383&app_name=douyin_web&device_platform=web&enter_from=web_live&req_from=pc_follow',
            {
              headers: {
                'User-Agent': UA,
                Referer: 'https://live.douyin.com/',
                Cookie: stored.cookie,
              },
            }
          );
          const json = (await res.json()) as Record<string, any>;
          const list = json?.data || [];
          for (const entry of Array.isArray(list) ? list : []) {
            const r = entry.data || entry;
            const webRid = String(entry.web_rid || r.owner?.web_rid || '');
            if (!webRid) continue;
            const id = `douyin-${webRid}`;
            items.push({
              id,
              name: String(r.owner?.nickname || webRid),
              platform: 'douyin',
              room: webRid,
              avatar: sanitizeImage(r.owner?.avatar_thumb?.url_list?.[0]),
              source: 'following',
            });
            statuses[id] = {
              state: Number(r.status) === 2 ? 'live' : 'offline',
              name: String(r.owner?.nickname || ''),
              title: String(r.title || ''),
              avatar: sanitizeImage(r.owner?.avatar_thumb?.url_list?.[0]),
            };
          }
        }
      } catch (err) {
        errors[plat] = err instanceof Error ? err.message : String(err);
      }
    })
  );

  return { items, statuses, errors };
}

/* ==================== 5. 观看记录进房/心跳上报 ==================== */

export async function reportWatchHeartbeat(platform: PlatformId, room: string): Promise<{ ok: boolean }> {
  const stored = getStoredAccount(platform);
  if (!stored?.cookie) return { ok: false };
  try {
    if (platform === 'bilibili') {
      const csrf = getCookieField(stored.cookie, 'bili_jct');
      const form = new URLSearchParams({
        room_id: room,
        platform: 'pc',
        csrf_token: csrf,
        csrf,
      });
      const res = await fetch('https://api.live.bilibili.com/xlive/web-room/v1/index/roomEntryAction', {
        method: 'POST',
        body: form.toString(),
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': UA,
          Referer: `https://live.bilibili.com/${room}`,
          Cookie: stored.cookie,
        },
      });
      return { ok: res.ok };
    }
    if (platform === 'douyu') {
      const res = await fetch(`https://www.douyu.com/betard/${encodeURIComponent(room)}`, {
        headers: {
          'User-Agent': UA,
          Referer: `https://www.douyu.com/${room}`,
          Cookie: stored.cookie,
        },
      });
      return { ok: res.ok };
    }
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
