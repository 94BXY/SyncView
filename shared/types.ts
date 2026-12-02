export type PlatformId = 'bilibili' | 'douyu' | 'huya' | 'douyin';

export interface PlatformMeta {
  id: PlatformId;
  name: string;
  color: string;
  roomUrlTemplate: string;
  loginUrl: string;
  cookieDomains: string[];
  loginSignals: string[];
}

export interface StreamerItem {
  id: string; // e.g. "bilibili-7734200" or "douyu-520013"
  name: string;
  platform: PlatformId;
  room: string;
  team?: string;
  avatar?: string;
  source: 'apex' | 'following' | 'custom';
  main?: boolean;
}

export interface LiveStatusInfo {
  state: 'live' | 'offline' | 'missing' | 'error';
  title?: string;
  name?: string;
  avatar?: string;
  since?: number | null;
  loop?: boolean;
  error?: string;
}

export interface ApexEvent {
  id: string;
  name: string;
  type: string;
  stage: string;
  start: string;
  end: string;
  teams: string[];
  main?: StreamerItem[];
}

export interface ApexRosterData {
  updated: string | null;
  events: ApexEvent[];
  players: StreamerItem[];
  streamers: StreamerItem[];
  teams: Record<string, { logo?: string }>;
  error?: string;
}

export interface QualityOption {
  id: string;
  name: string;
}

export interface PlayStreamResult {
  ok: boolean;
  streamUrl?: string;
  kind?: 'flv' | 'mpegts';
  qualities?: QualityOption[];
  applied?: string;
  logged?: boolean;
  roomUrl?: string;
  error?: string;
}

export interface PlatformAccountState {
  platform: PlatformId;
  loggedIn: boolean;
  nickname: string;
  updatedAt?: number;
}

/**
 * 单个多屏窗口的状态。
 * 预留 syncTargetId / autoSyncStatus 字段，便于后续接入画面/声音自动识别对齐。
 */
export interface StreamCellState {
  cellId: string;
  streamer: StreamerItem | null;
  quality: string;
  volume: number; // 0..1
  muted: boolean;
  /** 手动对齐延迟秒数：0 = 实时边缘，> 0 表示向后延 N 秒（从本地时移缓冲播放） */
  delaySec: number;
  /** 播放模式：native = 原生 mpegts.js（支持滑块对齐），web = 官方网页内嵌（自动计观看记录/可发弹幕） */
  mode: 'native' | 'web';
  /** 占用的网格列数（支持无限添加 + 放大某一格） */
  span: 1 | 2;
}

export interface ApexFollowState {
  eventIds: string[];
  playerIds: string[];
}

export interface SyncViewAPI {
  // Evo Apex 列表与关注赛事/选手
  getApexRoster: (force?: boolean) => Promise<ApexRosterData>;
  getApexFollows: () => Promise<ApexFollowState>;
  toggleApexEventFollow: (eventId: string) => Promise<ApexFollowState>;
  toggleApexPlayerFollow: (playerId: string) => Promise<ApexFollowState>;

  // 开播状态批量查询
  queryLiveStatus: (
    items: Array<{ id: string; platform: PlatformId; room: string }>
  ) => Promise<Record<string, LiveStatusInfo>>;

  // 取流 & 释放槽位
  resolveStream: (params: {
    cellId: string;
    platform: PlatformId;
    room: string;
    quality?: string;
  }) => Promise<PlayStreamResult>;
  stopStream: (cellId: string) => Promise<void>;

  // 多平台登录 & Cookie 持久化
  getAccounts: () => Promise<Record<PlatformId, PlatformAccountState>>;
  openPlatformLogin: (platform: PlatformId) => Promise<PlatformAccountState>;
  logoutPlatform: (platform: PlatformId) => Promise<PlatformAccountState>;

  // 拉取已登录账号的关注主播列表
  getFollowedStreamers: (platform?: PlatformId) => Promise<{
    items: StreamerItem[];
    statuses: Record<string, LiveStatusInfo>;
    errors: Partial<Record<PlatformId, string>>;
  }>;

  // 自定义主播管理
  getCustomStreamers: () => Promise<StreamerItem[]>;
  addCustomStreamer: (input: {
    urlOrRoom: string;
    platform?: PlatformId;
    name?: string;
  }) => Promise<{ ok: boolean; item?: StreamerItem; error?: string }>;
  removeCustomStreamer: (id: string) => Promise<StreamerItem[]>;

  // 观看记录心跳上报（让纯拉流播放也能在平台留下历史/亲密度）
  reportWatchHeartbeat: (params: {
    platform: PlatformId;
    room: string;
  }) => Promise<{ ok: boolean }>;

  // 外部浏览器打开
  openExternal: (url: string) => Promise<void>;
}

declare global {
  interface Window {
    syncview: SyncViewAPI;
  }
}
