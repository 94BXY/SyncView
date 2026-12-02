import { app, BrowserWindow, ipcMain, Menu, nativeImage, shell, Tray } from 'electron';
import path from 'node:path';
import { parseRoomInput, PLATFORMS } from '../shared/platforms';
import type { PlatformId, PlayStreamResult, StreamerItem } from '../shared/types';
import { getAllAccountStates, logoutPlatform, openPlatformLoginWindow } from './auth';
import {
  fetchApexRoster,
  fetchFollowedStreamers,
  queryLiveStatuses,
  reportWatchHeartbeat,
  resolvePlatformStream,
} from './platforms';
import { StreamRelayServer } from './relay';
import {
  getApexFollows,
  getCustomStreamers,
  saveCustomStreamers,
  toggleApexEventFollow,
  toggleApexPlayerFollow,
} from './store';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
const relay = new StreamRelayServer();

function forceExitApp() {
  try {
    relay.close();
  } catch {
    // ignore
  }
  if (tray) {
    try {
      tray.destroy();
    } catch {
      // ignore
    }
    tray = null;
  }
  for (const w of BrowserWindow.getAllWindows()) {
    try {
      if (!w.isDestroyed()) w.destroy();
    } catch {
      // ignore
    }
  }
  app.exit(0);
}

function createTray() {
  if (tray) return;
  try {
    const iconPath = path.join(__dirname, '../dist/icon.png');
    const img = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
    tray = new Tray(img);
    tray.setToolTip('聚屏 SyncView · 多屏同步看直播');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: '显示主窗口',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.show();
              mainWindow.focus();
            }
          },
        },
        { type: 'separator' },
        {
          label: '彻底退出 聚屏 SyncView',
          click: () => forceExitApp(),
        },
      ])
    );
    tray.on('click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
      }
    });
  } catch {
    // ignore tray init failure
  }
}

async function createWindow() {
  await relay.start();

  mainWindow = new BrowserWindow({
    width: 1480,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: '聚屏 SyncView · 多屏同步看直播',
    icon: path.join(__dirname, '../dist/icon.png'),
    backgroundColor: '#0b0e14',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://127.0.0.1:5173';
  if (!app.isPackaged && process.env.NODE_ENV !== 'production') {
    try {
      await mainWindow.loadURL(devUrl);
    } catch {
      await mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
    }
  } else {
    await mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  createTray();

  mainWindow.on('closed', () => {
    mainWindow = null;
    forceExitApp();
  });
}

function registerIpc() {
  ipcMain.handle('apex:roster', async (_e, force: boolean) => {
    return fetchApexRoster(Boolean(force));
  });

  ipcMain.handle('apex:follows', async () => {
    return getApexFollows();
  });

  ipcMain.handle('apex:follow-event', async (_e, eventId: string) => {
    return toggleApexEventFollow(String(eventId));
  });

  ipcMain.handle('apex:follow-player', async (_e, playerId: string) => {
    return toggleApexPlayerFollow(String(playerId));
  });

  ipcMain.handle('live:status', async (_e, items: Array<{ id: string; platform: PlatformId; room: string }>) => {
    return queryLiveStatuses(items);
  });

  ipcMain.handle(
    'stream:resolve',
    async (
      _e,
      params: { cellId: string; platform: PlatformId; room: string; quality?: string }
    ): Promise<PlayStreamResult> => {
      try {
        const resolved = await resolvePlatformStream(params.platform, params.room, params.quality);
        const streamUrl = relay.register(params.cellId, resolved.relayTarget);
        return {
          ok: true,
          streamUrl,
          kind: resolved.relayTarget.kind,
          qualities: resolved.qualities,
          applied: resolved.applied,
          logged: resolved.logged,
          roomUrl: resolved.roomUrl,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );

  ipcMain.handle('stream:stop', async (_e, cellId: string) => {
    relay.stop(cellId);
  });

  ipcMain.handle('auth:accounts', async () => {
    return getAllAccountStates();
  });

  ipcMain.handle('auth:login', async (_e, platform: PlatformId) => {
    return openPlatformLoginWindow(mainWindow, platform);
  });

  ipcMain.handle('auth:logout', async (_e, platform: PlatformId) => {
    return logoutPlatform(platform);
  });

  ipcMain.handle('follow:list', async (_e, platform?: PlatformId) => {
    return fetchFollowedStreamers(platform);
  });

  ipcMain.handle('custom:list', async () => {
    return getCustomStreamers();
  });

  ipcMain.handle(
    'custom:add',
    async (_e, input: { urlOrRoom: string; platform?: PlatformId; name?: string }) => {
      const parsed = parseRoomInput(input.urlOrRoom, input.platform);
      if (!parsed) {
        return { ok: false, error: '无法识别平台或房间号，请粘贴完整的直播间链接或选择平台后输入房间号' };
      }
      const list = getCustomStreamers();
      const id = `${parsed.platform}-${parsed.room}`;
      const existing = list.find((it) => it.id === id);
      if (existing) {
        return { ok: true, item: existing };
      }
      // 尝试立即查一次主播名和头像
      let displayName = (input.name || '').trim();
      let avatar = '';
      try {
        const st = await queryLiveStatuses([{ id, platform: parsed.platform, room: parsed.room }]);
        if (!displayName && st[id]?.name) displayName = st[id].name!;
        if (st[id]?.avatar) avatar = st[id].avatar!;
      } catch {
        // ignore
      }
      const item: StreamerItem = {
        id,
        name: displayName || `${PLATFORMS[parsed.platform].name} ${parsed.room}`,
        platform: parsed.platform,
        room: parsed.room,
        avatar,
        source: 'custom',
      };
      const next = [item, ...list];
      saveCustomStreamers(next);
      return { ok: true, item };
    }
  );

  ipcMain.handle('custom:remove', async (_e, id: string) => {
    const next = getCustomStreamers().filter((it) => it.id !== id);
    saveCustomStreamers(next);
    return next;
  });

  ipcMain.handle('watch:heartbeat', async (_e, params: { platform: PlatformId; room: string }) => {
    return reportWatchHeartbeat(params.platform, params.room);
  });

  ipcMain.handle('shell:openExternal', async (_e, url: string) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      await shell.openExternal(url);
    }
  });
}

app.whenReady().then(() => {
  registerIpc();
  void createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  relay.close();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
