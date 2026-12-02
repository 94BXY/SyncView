import { contextBridge, ipcRenderer } from 'electron';
import type { PlatformId, SyncViewAPI } from '../shared/types';

const api: SyncViewAPI = {
  getApexRoster: (force = false) => ipcRenderer.invoke('apex:roster', force),
  getApexFollows: () => ipcRenderer.invoke('apex:follows'),
  toggleApexEventFollow: (eventId: string) => ipcRenderer.invoke('apex:follow-event', eventId),
  toggleApexPlayerFollow: (playerId: string) => ipcRenderer.invoke('apex:follow-player', playerId),
  queryLiveStatus: (items) => ipcRenderer.invoke('live:status', items),
  resolveStream: (params) => ipcRenderer.invoke('stream:resolve', params),
  stopStream: (cellId) => ipcRenderer.invoke('stream:stop', cellId),
  getAccounts: () => ipcRenderer.invoke('auth:accounts'),
  openPlatformLogin: (platform: PlatformId) => ipcRenderer.invoke('auth:login', platform),
  logoutPlatform: (platform: PlatformId) => ipcRenderer.invoke('auth:logout', platform),
  getFollowedStreamers: (platform?: PlatformId) => ipcRenderer.invoke('follow:list', platform),
  getCustomStreamers: () => ipcRenderer.invoke('custom:list'),
  addCustomStreamer: (input) => ipcRenderer.invoke('custom:add', input),
  removeCustomStreamer: (id) => ipcRenderer.invoke('custom:remove', id),
  reportWatchHeartbeat: (params) => ipcRenderer.invoke('watch:heartbeat', params),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
};

contextBridge.exposeInMainWorld('syncview', api);
