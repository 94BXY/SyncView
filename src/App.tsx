import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Plus,
  Users,
  PanelRightClose,
  PanelRightOpen,
  Volume2,
  VolumeX,
  RotateCcw,
} from 'lucide-react';
import type {
  ApexFollowState,
  ApexRosterData,
  LiveStatusInfo,
  PlatformAccountState,
  PlatformId,
  StreamCellState,
  StreamerItem,
} from '@shared/types';
import { StreamTile } from './components/StreamTile';
import { Sidebar } from './components/Sidebar';
import { LoginModal } from './components/LoginModal';

function makeCell(index: number): StreamCellState {
  return {
    cellId: `cell-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${index}`,
    streamer: null,
    quality: '',
    volume: 0.75,
    muted: index !== 0,
    delaySec: 0,
    mode: 'native',
    span: 1,
  };
}

const DEFAULT_ACCOUNTS: Record<PlatformId, PlatformAccountState> = {
  bilibili: { platform: 'bilibili', loggedIn: false, nickname: '' },
  douyu: { platform: 'douyu', loggedIn: false, nickname: '' },
  huya: { platform: 'huya', loggedIn: false, nickname: '' },
  douyin: { platform: 'douyin', loggedIn: false, nickname: '' },
};

export const App: React.FC = () => {
  const [cells, setCells] = useState<StreamCellState[]>(() => [makeCell(0), makeCell(1)]);
  const [focusedId, setFocusedId] = useState<string>(() => '');
  const [columns, setColumns] = useState<1 | 2 | 3 | 4>(2);
  const [soloAudio, setSoloAudio] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [loginOpen, setLoginOpen] = useState(false);

  const [accounts, setAccounts] = useState<Record<PlatformId, PlatformAccountState>>(DEFAULT_ACCOUNTS);
  const [apexRoster, setApexRoster] = useState<ApexRosterData | null>(null);
  const [apexFollows, setApexFollows] = useState<ApexFollowState>({ eventIds: [], playerIds: [] });
  const [followed, setFollowed] = useState<StreamerItem[]>([]);
  const [followErrors, setFollowErrors] = useState<Partial<Record<PlatformId, string>>>({});
  const [customList, setCustomList] = useState<StreamerItem[]>([]);
  const [statuses, setStatuses] = useState<Record<string, LiveStatusInfo>>({});
  const [refreshing, setRefreshing] = useState(false);

  const focusedCellId = focusedId || cells[0]?.cellId || '';
  const allItemsRef = useRef<StreamerItem[]>([]);

  useEffect(() => {
    const merged: StreamerItem[] = [];
    const seen = new Set<string>();
    const push = (list: StreamerItem[]) => {
      for (const it of list) {
        if (!seen.has(it.id)) {
          seen.add(it.id);
          merged.push(it);
        }
      }
    };
    if (apexRoster) {
      push(apexRoster.players);
      push(apexRoster.streamers);
      for (const ev of apexRoster.events) {
        if (ev.main) push(ev.main);
      }
    }
    push(followed);
    push(customList);
    allItemsRef.current = merged;
  }, [apexRoster, followed, customList]);

  const refreshAll = useCallback(async (forceApex = false) => {
    setRefreshing(true);
    try {
      // 管线 1（本地秒出）：先立刻加载本地保存的账号、Apex 关注和自定义列表，绝不被网络阻塞
      const [acc, apFollows, custom] = await Promise.all([
        window.syncview.getAccounts().catch(() => DEFAULT_ACCOUNTS),
        window.syncview.getApexFollows().catch(() => ({ eventIds: [], playerIds: [] })),
        window.syncview.getCustomStreamers().catch(() => [] as StreamerItem[]),
      ]);
      setAccounts(acc);
      setApexFollows(apFollows);
      setCustomList(custom);

      // 管线 2（独立异步）：加载 Evo Apex 赛事与选手名单，并查询开播状态
      const apexTask = (async () => {
        try {
          const apex = await window.syncview.getApexRoster(forceApex);
          setApexRoster(apex);

          const queryTargets: Array<{ id: string; platform: PlatformId; room: string }> = [];
          const seen = new Set<string>();
          const addTarget = (it: StreamerItem) => {
            if (!seen.has(it.id)) {
              seen.add(it.id);
              queryTargets.push({ id: it.id, platform: it.platform, room: it.room });
            }
          };
          custom.forEach(addTarget);
          apex.events.forEach((ev) => ev.main?.forEach(addTarget));
          apex.players.slice(0, 80).forEach(addTarget);
          apex.streamers.slice(0, 30).forEach(addTarget);

          if (queryTargets.length > 0) {
            const res = await window.syncview.queryLiveStatus(queryTargets);
            setStatuses((prev) => ({ ...prev, ...res }));
          }
        } catch {
          // ignore
        }
      })();

      // 管线 3（各平台完全独立并行）：B站/斗鱼/虎牙秒出，抖音慢也不会拖累任何其他平台
      const platforms: PlatformId[] = ['bilibili', 'douyu', 'huya', 'douyin'];
      const followTasks = platforms.map(async (plat) => {
        if (!acc[plat]?.loggedIn) {
          setFollowed((prev) => prev.filter((it) => it.platform !== plat));
          setFollowErrors((prev) => {
            const next = { ...prev };
            delete next[plat];
            return next;
          });
          return;
        }
        try {
          const fol = await window.syncview.getFollowedStreamers(plat);
          setFollowed((prev) => [
            ...prev.filter((it) => it.platform !== plat),
            ...fol.items,
          ]);
          setStatuses((prev) => ({ ...prev, ...fol.statuses }));
          setFollowErrors((prev) => {
            const next = { ...prev };
            if (fol.errors[plat]) next[plat] = fol.errors[plat];
            else delete next[plat];
            return next;
          });
        } catch (err) {
          setFollowErrors((prev) => ({
            ...prev,
            [plat]: err instanceof Error ? err.message : String(err),
          }));
        }
      });

      await Promise.allSettled([apexTask, ...followTasks]);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll(false);
    const timer = setInterval(() => {
      void refreshAll(false);
    }, 90_000);
    return () => clearInterval(timer);
  }, [refreshAll]);

  // 聚焦窗口时，如果开启“仅选中格出声”，自动静音其他格
  const handleFocus = (cellId: string) => {
    setFocusedId(cellId);
    if (soloAudio) {
      setCells((prev) =>
        prev.map((c) => ({
          ...c,
          muted: c.cellId !== cellId,
        }))
      );
    }
  };

  const handleUpdateCell = (cellId: string, patch: Partial<StreamCellState>) => {
    setCells((prev) =>
      prev.map((c) => (c.cellId === cellId ? { ...c, ...patch } : c))
    );
  };

  const handleAddCell = () => {
    const next = makeCell(cells.length);
    next.muted = soloAudio;
    setCells((prev) => [...prev, next]);
    setFocusedId(next.cellId);
  };

  const handleRemoveCell = (cellId: string) => {
    setCells((prev) => {
      if (prev.length <= 1) return prev;
      const filtered = prev.filter((c) => c.cellId !== cellId);
      if (focusedCellId === cellId && filtered[0]) {
        setFocusedId(filtered[0].cellId);
      }
      return filtered;
    });
  };

  const handleSelectStreamer = (streamer: StreamerItem, newWindow: boolean) => {
    if (newWindow) {
      const next = makeCell(cells.length);
      next.streamer = streamer;
      next.muted = soloAudio;
      setCells((prev) => {
        const updated = soloAudio ? prev.map((c) => ({ ...c, muted: true })) : prev;
        next.muted = false;
        return [...updated, next];
      });
      setFocusedId(next.cellId);
      return;
    }

    // 优先填入当前聚焦的格子
    const targetId = focusedCellId || cells[0]?.cellId;
    if (!targetId) {
      const next = makeCell(0);
      next.streamer = streamer;
      next.muted = false;
      setCells([next]);
      setFocusedId(next.cellId);
      return;
    }
    setCells((prev) =>
      prev.map((c) =>
        c.cellId === targetId ? { ...c, streamer, quality: '', delaySec: 0 } : c
      )
    );
  };

  const handleResetAllDelays = () => {
    setCells((prev) => prev.map((c) => ({ ...c, delaySec: 0 })));
  };

  const handleAddCustom = async (input: {
    urlOrRoom: string;
    platform?: PlatformId;
    name?: string;
  }): Promise<string | null> => {
    const res = await window.syncview.addCustomStreamer(input);
    if (!res.ok) return res.error || '添加失败';
    const nextList = await window.syncview.getCustomStreamers();
    setCustomList(nextList);
    if (res.item) {
      const st = await window.syncview.queryLiveStatus([
        { id: res.item.id, platform: res.item.platform, room: res.item.room },
      ]);
      setStatuses((prev) => ({ ...prev, ...st }));
    }
    return null;
  };

  const handleRemoveCustom = async (id: string) => {
    const next = await window.syncview.removeCustomStreamer(id);
    setCustomList(next);
  };

  const loggedCount = Object.values(accounts).filter((a) => a.loggedIn).length;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img
            src="./icon.png"
            alt="SyncView"
            width={24}
            height={24}
            style={{ borderRadius: 6, display: 'block' }}
          />
          <span>聚屏 SyncView</span>
          <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 400 }}>
            多平台无限多屏 · 手动流对齐
          </span>
        </div>

        <div className="topbar-controls">
          <button className="btn primary" onClick={handleAddCell} title="无限添加新的直播窗口">
            <Plus size={14} />
            添加窗口 ({cells.length})
          </button>

          <div className="seg-group" title="切换每行显示的窗口列数">
            {([1, 2, 3, 4] as const).map((n) => (
              <button
                key={n}
                className={`seg-btn ${columns === n ? 'active' : ''}`}
                onClick={() => setColumns(n)}
              >
                {n}列
              </button>
            ))}
          </div>

          <button
            className={`btn ${soloAudio ? 'primary' : ''}`}
            onClick={() => setSoloAudio((v) => !v)}
            title={soloAudio ? '当前：仅聚焦窗口出声（点击切换为自由混音）' : '当前：多窗口可同时出声（点击切换为单格聚焦发声）'}
          >
            {soloAudio ? <Volume2 size={14} /> : <VolumeX size={14} />}
            {soloAudio ? '单格发声' : '自由混音'}
          </button>

          <button
            className="btn"
            onClick={handleResetAllDelays}
            title="将所有窗口的对齐滑块重置为实时边缘 (0.0s)"
          >
            <RotateCcw size={13} />
            全部追实时
          </button>

          <button className="btn" onClick={() => setLoginOpen(true)}>
            <Users size={14} />
            平台登录 ({loggedCount}/4)
          </button>

          <button
            className="btn"
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? '收起右侧主播栏' : '展开右侧主播栏'}
          >
            {sidebarOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
          </button>
        </div>
      </header>

      <div className="workspace">
        <main className="stage-scroll">
          <div className={`stream-grid cols-${columns}`}>
            {cells.map((cell) => (
              <StreamTile
                key={cell.cellId}
                cell={cell}
                focused={cell.cellId === focusedCellId}
                onFocus={() => handleFocus(cell.cellId)}
                onUpdate={(patch) => handleUpdateCell(cell.cellId, patch)}
                onRemove={() => handleRemoveCell(cell.cellId)}
                canRemove={cells.length > 1}
              />
            ))}
          </div>
        </main>

        {sidebarOpen && (
          <Sidebar
            apexRoster={apexRoster}
            apexFollows={apexFollows}
            onToggleApexEvent={async (eventId) => {
              const next = await window.syncview.toggleApexEventFollow(eventId);
              setApexFollows(next);
            }}
            onToggleApexPlayer={async (playerId) => {
              const next = await window.syncview.toggleApexPlayerFollow(playerId);
              setApexFollows(next);
            }}
            followed={followed}
            followErrors={followErrors}
            customList={customList}
            statuses={statuses}
            accounts={accounts}
            refreshing={refreshing}
            onRefresh={() => void refreshAll(true)}
            onSelectStreamer={handleSelectStreamer}
            onAddCustom={handleAddCustom}
            onRemoveCustom={(id) => void handleRemoveCustom(id)}
            onOpenLogin={() => setLoginOpen(true)}
          />
        )}
      </div>

      {loginOpen && (
        <LoginModal
          accounts={accounts}
          onClose={() => setLoginOpen(false)}
          onAccountsChanged={(next) => {
            setAccounts(next);
            void refreshAll(false);
          }}
        />
      )}
    </div>
  );
};
