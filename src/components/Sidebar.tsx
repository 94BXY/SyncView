import React, { useMemo, useState } from 'react';
import { Plus, RefreshCw, Star, Trash2, Trophy, UserPlus } from 'lucide-react';
import { PLATFORM_LIST, PLATFORMS } from '@shared/platforms';
import type {
  ApexEvent,
  ApexFollowState,
  ApexRosterData,
  LiveStatusInfo,
  PlatformAccountState,
  PlatformId,
  StreamerItem,
} from '@shared/types';

type TabKey = 'apex' | 'following' | 'custom';

interface SidebarProps {
  apexRoster: ApexRosterData | null;
  apexFollows: ApexFollowState;
  onToggleApexEvent: (eventId: string) => void;
  onToggleApexPlayer: (playerId: string) => void;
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

function getEventState(ev: ApexEvent): { key: 'live' | 'upcoming' | 'ended'; label: string; timeText: string } {
  const now = Date.now();
  const start = Date.parse(ev.start);
  const end = Date.parse(ev.end);
  const fmt = Number.isFinite(start)
    ? new Date(start).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '';
  if (Number.isFinite(start) && Number.isFinite(end)) {
    if (now >= start && now <= end) return { key: 'live', label: '进行中', timeText: fmt };
    if (now < start) return { key: 'upcoming', label: '即将开始', timeText: fmt };
    return { key: 'ended', label: '已结束', timeText: fmt };
  }
  return { key: 'upcoming', label: ev.type || '赛事', timeText: fmt };
}

export const Sidebar: React.FC<SidebarProps> = ({
  apexRoster,
  apexFollows,
  onToggleApexEvent,
  onToggleApexPlayer,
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
  const [eventsExpanded, setEventsExpanded] = useState(true);

  // 自定义添加表单
  const [urlOrRoom, setUrlOrRoom] = useState('');
  const [customPlat, setCustomPlat] = useState<PlatformId>('bilibili');
  const [customName, setCustomName] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const followedEventSet = useMemo(() => new Set(apexFollows.eventIds), [apexFollows.eventIds]);
  const followedPlayerSet = useMemo(() => new Set(apexFollows.playerIds), [apexFollows.playerIds]);

  const sortedEvents = useMemo(() => {
    if (!apexRoster) return [];
    const rank = { live: 0, upcoming: 1, ended: 2 };
    return [...apexRoster.events].sort((a, b) => {
      const fa = followedEventSet.has(a.id) ? 1 : 0;
      const fb = followedEventSet.has(b.id) ? 1 : 0;
      if (fa !== fb) return fb - fa;
      const sa = rank[getEventState(a).key];
      const sb = rank[getEventState(b).key];
      if (sa !== sb) return sa - sb;
      return Date.parse(a.start || '') - Date.parse(b.start || '');
    });
  }, [apexRoster, followedEventSet]);

  const apexList = useMemo(() => {
    if (!apexRoster) return [];
    if (selectedEventId === 'starred') {
      const all = [...apexRoster.players, ...apexRoster.streamers];
      const seen = new Set<string>();
      return all.filter((it) => {
        if (!followedPlayerSet.has(it.id) || seen.has(it.id)) return false;
        seen.add(it.id);
        return true;
      });
    }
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
  }, [apexRoster, selectedEventId, followedPlayerSet]);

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

    // 排序：在播优先 -> 星标关注优先 -> 主舞台优先 -> 名称
    return [...list].sort((a, b) => {
      const la = statuses[a.id]?.state === 'live' ? 1 : 0;
      const lb = statuses[b.id]?.state === 'live' ? 1 : 0;
      if (la !== lb) return lb - la;
      if (tab === 'apex') {
        const sa = followedPlayerSet.has(a.id) ? 1 : 0;
        const sb = followedPlayerSet.has(b.id) ? 1 : 0;
        if (sa !== sb) return sb - sa;
      }
      if (a.main && !b.main) return -1;
      if (!a.main && b.main) return 1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
  }, [rawList, statuses, onlyLive, keyword, tab, followedPlayerSet]);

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
          Apex 赛事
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
        {tab === 'apex' && (
          <div className="apex-events-box">
            <div className="apex-events-head">
              <button
                className="link-toggle"
                onClick={() => setEventsExpanded((v) => !v)}
              >
                <Trophy size={13} />
                <span>赛事与关注 ({apexFollows.eventIds.length} 场已关注)</span>
                <span style={{ opacity: 0.7 }}>{eventsExpanded ? '▾' : '▸'}</span>
              </button>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  className={`mini-pill ${selectedEventId === 'all' ? 'active' : ''}`}
                  onClick={() => setSelectedEventId('all')}
                >
                  全部
                </button>
                <button
                  className={`mini-pill ${selectedEventId === 'starred' ? 'active' : ''}`}
                  onClick={() => setSelectedEventId('starred')}
                  title="只看我星标关注的 Apex 选手"
                >
                  ★ 选手({apexFollows.playerIds.length})
                </button>
              </div>
            </div>

            {eventsExpanded && sortedEvents.length > 0 && (
              <div className="event-cards">
                {sortedEvents.slice(0, 8).map((ev) => {
                  const st = getEventState(ev);
                  const isStar = followedEventSet.has(ev.id);
                  const isActive = selectedEventId === ev.id;
                  return (
                    <div
                      key={ev.id}
                      className={`event-card ${isActive ? 'active' : ''} ${isStar ? 'starred' : ''}`}
                      onClick={() => setSelectedEventId(isActive ? 'all' : ev.id)}
                      title="点击查看该场赛事的主舞台与参赛选手"
                    >
                      <div className="event-card-main">
                        <div className="event-card-top">
                          <span className={`ev-badge ${st.key}`}>{st.label}</span>
                          <span className="event-name">{ev.name}</span>
                        </div>
                        <div className="event-sub">
                          {ev.stage ? `${ev.stage} · ` : ''}
                          {st.timeText}
                        </div>
                      </div>
                      <button
                        className={`star-btn ${isStar ? 'on' : ''}`}
                        title={isStar ? '取消关注此赛事' : '关注此赛事（自动置顶）'}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleApexEvent(ev.id);
                        }}
                      >
                        <Star size={14} fill={isStar ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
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
            <div key={plat} style={{ fontSize: 11, color: '#fbbf24', padding: '5px 8px', background: 'rgba(251,191,36,0.1)', borderRadius: 6 }}>
              {PLATFORMS[plat as PlatformId]?.name}：{msg}
            </div>
          ))}

        {filteredList.length === 0 ? (
          <div className="section-hint">
            {tab === 'custom'
              ? '还没有自定义主播，在上方粘贴任意 B站/斗鱼/虎牙/抖音 直播间链接即可添加。'
              : selectedEventId === 'starred'
              ? '还没有星标关注的 Apex 选手，点击选手右侧的 ★ 即可关注。'
              : '暂无符合条件的主播。'}
          </div>
        ) : (
          filteredList.map((item) => {
            const st = statuses[item.id];
            const isLive = st?.state === 'live';
            const plat = PLATFORMS[item.platform];
            const avatar = st?.avatar || item.avatar;
            const isStarred = followedPlayerSet.has(item.id);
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

                {tab === 'apex' && !item.main && (
                  <button
                    className={`star-btn ${isStarred ? 'on' : ''}`}
                    title={isStarred ? '取消星标关注' : '星标关注该选手（自动置顶）'}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleApexPlayer(item.id);
                    }}
                  >
                    <Star size={13} fill={isStarred ? 'currentColor' : 'none'} />
                  </button>
                )}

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
