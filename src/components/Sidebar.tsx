import React, { useMemo, useState } from 'react';
import { Plus, RefreshCw, Trash2, UserPlus } from 'lucide-react';
import { PLATFORM_LIST, PLATFORMS } from '@shared/platforms';
import type {
  ApexRosterData,
  LiveStatusInfo,
  PlatformAccountState,
  PlatformId,
  StreamerItem,
} from '@shared/types';

type TabKey = 'apex' | 'following' | 'custom';

interface SidebarProps {
  apexRoster: ApexRosterData | null;
  followed: StreamerItem[];
  followErrors: Partial<Record<PlatformId, string>>;
  customList: StreamerItem[];
  statuses: Record<string, LiveStatusInfo>;
  accounts: Record<PlatformId, PlatformAccountState>;
  refreshing: boolean;
  onRefresh: () => void;
  onSelectStreamer: (streamer: StreamerItem, newWindow: boolean) => void;
  onAddCustom: (input: { urlOrRoom: string; platform?: PlatformId; name?: string }) => Promise<string | null>;
  onRemoveCustom: (id: string) => void;
  onOpenLogin: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  apexRoster,
  followed,
  followErrors,
  customList,
  statuses,
  accounts,
  refreshing,
  onRefresh,
  onSelectStreamer,
  onAddCustom,
  onRemoveCustom,
  onOpenLogin,
}) => {
  const [tab, setTab] = useState<TabKey>('apex');
  const [keyword, setKeyword] = useState('');
  const [onlyLive, setOnlyLive] = useState(false);
  const [selectedEventId, setSelectedEventId] = useState<string>('all');

  // 自定义添加表单
  const [urlOrRoom, setUrlOrRoom] = useState('');
  const [customPlat, setCustomPlat] = useState<PlatformId>('bilibili');
  const [customName, setCustomName] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const apexList = useMemo(() => {
    if (!apexRoster) return [];
    if (selectedEventId !== 'all') {
      const ev = apexRoster.events.find((e) => e.id === selectedEventId);
      if (ev) {
        const teamSet = new Set(ev.teams);
        const eventPlayers = apexRoster.players.filter((p) => p.team && teamSet.has(p.team));
        return [...(ev.main || []), ...eventPlayers];
      }
    }
    const seen = new Set<string>();
    const merged: StreamerItem[] = [];
    for (const item of [...apexRoster.players, ...apexRoster.streamers]) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    }
    return merged;
  }, [apexRoster, selectedEventId]);

  const rawList = tab === 'apex' ? apexList : tab === 'following' ? followed : customList;

  const filteredList = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    const list = rawList.filter((item) => {
      const st = statuses[item.id];
      if (onlyLive && st?.state !== 'live') return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.team || '').toLowerCase().includes(q) ||
        item.room.toLowerCase().includes(q) ||
        PLATFORMS[item.platform].name.includes(q)
      );
    });

    // 在播的排在最前面
    return [...list].sort((a, b) => {
      const la = statuses[a.id]?.state === 'live' ? 1 : 0;
      const lb = statuses[b.id]?.state === 'live' ? 1 : 0;
      if (la !== lb) return lb - la;
      if (a.main && !b.main) return -1;
      if (!a.main && b.main) return 1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
  }, [rawList, statuses, onlyLive, keyword]);

  const liveCount = useMemo(
    () => rawList.filter((it) => statuses[it.id]?.state === 'live').length,
    [rawList, statuses]
  );

  const loggedCount = Object.values(accounts).filter((a) => a.loggedIn).length;

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlOrRoom.trim()) return;
    setAdding(true);
    setAddError(null);
    const err = await onAddCustom({
      urlOrRoom: urlOrRoom.trim(),
      platform: customPlat,
      name: customName.trim() || undefined,
    });
    setAdding(false);
    if (err) {
      setAddError(err);
    } else {
      setUrlOrRoom('');
      setCustomName('');
    }
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-tabs">
        <button className={`tab-btn ${tab === 'apex' ? 'active' : ''}`} onClick={() => setTab('apex')}>
          Apex 主播
        </button>
        <button
          className={`tab-btn ${tab === 'following' ? 'active' : ''}`}
          onClick={() => setTab('following')}
        >
          平台关注 ({followed.length})
        </button>
        <button className={`tab-btn ${tab === 'custom' ? 'active' : ''}`} onClick={() => setTab('custom')}>
          自定义 ({customList.length})
        </button>
      </div>

      <div className="sidebar-toolbar">
        {tab === 'apex' && apexRoster && apexRoster.events.length > 0 && (
          <select
            className="input"
            value={selectedEventId}
            onChange={(e) => setSelectedEventId(e.target.value)}
            title="按 Evo 赛事筛选选手"
          >
            <option value="all">全部 Apex 选手与主播 ({apexRoster.players.length + apexRoster.streamers.length})</option>
            {apexRoster.events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                [{ev.type || '赛事'}] {ev.name}
              </option>
            ))}
          </select>
        )}

        {tab === 'custom' && (
          <form className="add-form" onSubmit={(e) => void handleAddSubmit(e)}>
            <input
              className="input"
              placeholder="粘贴直播间链接（自动识别）或输入房间号"
              value={urlOrRoom}
              onChange={(e) => setUrlOrRoom(e.target.value)}
            />
            <div className="add-form-row">
              <select
                className="input"
                style={{ maxWidth: 92 }}
                value={customPlat}
                onChange={(e) => setCustomPlat(e.target.value as PlatformId)}
              >
                {PLATFORM_LIST.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <input
                className="input"
                placeholder="备注名（选填）"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
              />
              <button className="btn sm primary" type="submit" disabled={adding}>
                <UserPlus size={13} />
                添加
              </button>
            </div>
            {addError && <div style={{ color: '#fca5a5', fontSize: 11 }}>{addError}</div>}
          </form>
        )}

        <div className="search-row">
          <input
            className="input"
            placeholder="搜索主播名 / 战队 / 房间号…"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          <button
            className="btn sm"
            onClick={onRefresh}
            disabled={refreshing}
            title="刷新开播状态与关注列表"
          >
            <RefreshCw size={13} className={refreshing ? 'spin' : ''} />
          </button>
        </div>

        <div className="filter-row">
          <span>
            在播 <strong style={{ color: 'var(--live)' }}>{liveCount}</strong> / {rawList.length}
          </span>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={onlyLive}
              onChange={(e) => setOnlyLive(e.target.checked)}
            />
            只看在播
          </label>
        </div>
      </div>

      <div className="sidebar-list">
        {tab === 'apex' && apexRoster?.error && (
          <div className="section-hint" style={{ color: '#fca5a5' }}>
            {apexRoster.error}
          </div>
        )}

        {tab === 'following' && loggedCount === 0 && (
          <div className="section-hint">
            <p style={{ margin: '0 0 8px' }}>还没有登录任何直播平台账号。</p>
            <button className="btn sm primary" onClick={onOpenLogin}>
              立即登录同步关注列表
            </button>
          </div>
        )}

        {tab === 'following' &&
          Object.entries(followErrors).map(([plat, msg]) => (
            <div key={plat} style={{ fontSize: 11, color: '#fca5a5', padding: '4px 6px' }}>
              {PLATFORMS[plat as PlatformId]?.name} 同步提示：{msg}
            </div>
          ))}

        {filteredList.length === 0 ? (
          <div className="section-hint">
            {tab === 'custom'
              ? '还没有自定义主播，在上方粘贴任意 B站/斗鱼/虎牙/抖音 直播间链接即可添加。'
              : '暂无符合条件的主播。'}
          </div>
        ) : (
          filteredList.map((item) => {
            const st = statuses[item.id];
            const isLive = st?.state === 'live';
            const plat = PLATFORMS[item.platform];
            const avatar = st?.avatar || item.avatar;
            return (
              <div
                key={item.id}
                className={`streamer-row ${isLive ? 'live' : 'offline'}`}
                onClick={() => onSelectStreamer(item, false)}
                title="点击载入当前选中窗口；点击右侧 + 号新开一个窗口"
              >
                <div className="avatar">
                  {avatar ? (
                    <img src={avatar} alt="" referrerPolicy="no-referrer" />
                  ) : (
                    item.name.slice(0, 1).toUpperCase()
                  )}
                </div>

                <div className="streamer-meta">
                  <div className="streamer-top">
                    <span className={`live-dot ${isLive ? '' : 'off'}`} />
                    <span className="streamer-name">{item.name}</span>
                    <span className="plat-badge" style={{ backgroundColor: plat.color }}>
                      {plat.name}
                    </span>
                  </div>
                  <div className="streamer-sub">
                    {item.team ? `[${item.team}] ` : ''}
                    {isLive ? st?.title || '直播中' : st ? '未开播' : `房间 ${item.room}`}
                  </div>
                </div>

                <button
                  className="icon-btn"
                  title="新开一个直播窗口观看"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectStreamer(item, true);
                  }}
                >
                  <Plus size={14} />
                </button>

                {tab === 'custom' && (
                  <button
                    className="icon-btn danger"
                    title="移除该主播"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveCustom(item.id);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
