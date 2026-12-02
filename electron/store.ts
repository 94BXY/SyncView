import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { ApexFollowState, PlatformId, StreamerItem } from '../shared/types';

export interface StoredAccount {
  cookie: string;
  nickname: string;
  updatedAt: number;
}

interface StoreData {
  accounts: Partial<Record<PlatformId, { enc?: string; raw?: string; nickname: string; updatedAt: number }>>;
  customStreamers: StreamerItem[];
  followedEventIds?: string[];
  followedPlayerIds?: string[];
}

function getStorePath(): string {
  const dir = app.getPath('userData');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return path.join(dir, 'syncview-store.json');
}

function readRaw(): StoreData {
  try {
    const file = getStorePath();
    if (!fs.existsSync(file)) return { accounts: {}, customStreamers: [] };
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return {
      accounts: parsed.accounts && typeof parsed.accounts === 'object' ? parsed.accounts : {},
      customStreamers: Array.isArray(parsed.customStreamers) ? parsed.customStreamers : [],
      followedEventIds: Array.isArray(parsed.followedEventIds) ? parsed.followedEventIds.map(String) : [],
      followedPlayerIds: Array.isArray(parsed.followedPlayerIds) ? parsed.followedPlayerIds.map(String) : [],
    };
  } catch {
    return { accounts: {}, customStreamers: [] };
  }
}

function writeRaw(data: StoreData): void {
  const file = getStorePath();
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, file);
}

export function getStoredAccount(platform: PlatformId): StoredAccount | null {
  const data = readRaw();
  const entry = data.accounts[platform];
  if (!entry) return null;
  let cookie = '';
  try {
    if (entry.enc && safeStorage.isEncryptionAvailable()) {
      cookie = safeStorage.decryptString(Buffer.from(entry.enc, 'base64'));
    } else if (entry.raw) {
      cookie = entry.raw;
    }
  } catch {
    return null;
  }
  if (!cookie) return null;
  return {
    cookie,
    nickname: entry.nickname || `${platform}用户`,
    updatedAt: entry.updatedAt || Date.now(),
  };
}

export function saveStoredAccount(platform: PlatformId, cookie: string, nickname: string): void {
  const data = readRaw();
  const canEncrypt = safeStorage.isEncryptionAvailable();
  data.accounts[platform] = canEncrypt
    ? {
        enc: safeStorage.encryptString(cookie).toString('base64'),
        nickname,
        updatedAt: Date.now(),
      }
    : {
        raw: cookie,
        nickname,
        updatedAt: Date.now(),
      };
  writeRaw(data);
}

export function clearStoredAccount(platform: PlatformId): void {
  const data = readRaw();
  delete data.accounts[platform];
  writeRaw(data);
}

export function getCustomStreamers(): StreamerItem[] {
  return readRaw().customStreamers;
}

export function saveCustomStreamers(items: StreamerItem[]): void {
  const data = readRaw();
  data.customStreamers = items;
  writeRaw(data);
}

export function getApexFollows(): ApexFollowState {
  const data = readRaw();
  return {
    eventIds: data.followedEventIds || [],
    playerIds: data.followedPlayerIds || [],
  };
}

export function toggleApexEventFollow(eventId: string): ApexFollowState {
  const data = readRaw();
  const set = new Set(data.followedEventIds || []);
  if (set.has(eventId)) set.delete(eventId);
  else set.add(eventId);
  data.followedEventIds = Array.from(set);
  writeRaw(data);
  return { eventIds: data.followedEventIds, playerIds: data.followedPlayerIds || [] };
}

export function toggleApexPlayerFollow(playerId: string): ApexFollowState {
  const data = readRaw();
  const set = new Set(data.followedPlayerIds || []);
  if (set.has(playerId)) set.delete(playerId);
  else set.add(playerId);
  data.followedPlayerIds = Array.from(set);
  writeRaw(data);
  return { eventIds: data.followedEventIds || [], playerIds: data.followedPlayerIds };
}
