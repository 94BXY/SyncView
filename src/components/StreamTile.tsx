import React, { useEffect, useRef, useState, useCallback } from 'react';
import mpegts from 'mpegts.js';
import {
  Volume2,
  VolumeX,
  RefreshCw,
  Maximize2,
  Minimize2,
  X,
  Globe,
  Tv,
  ExternalLink,
  SlidersHorizontal,
  Radio,
} from 'lucide-react';
import { getRoomUrl, PLATFORMS } from '@shared/platforms';
import type { QualityOption, StreamCellState } from '@shared/types';

interface StreamTileProps {
  cell: StreamCellState;
  focused: boolean;
  onFocus: () => void;
  onUpdate: (patch: Partial<StreamCellState>) => void;
  onRemove: () => void;
  canRemove: boolean;
}

export const StreamTile: React.FC<StreamTileProps> = ({
  cell,
  focused,
  onFocus,
  onUpdate,
  onRemove,
  canRemove,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerRef = useRef<mpegts.Player | null>(null);
  const delayRef = useRef<number>(cell.delaySec);
  delayRef.current = cell.delaySec;

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qualities, setQualities] = useState<QualityOption[]>([]);
  const [appliedQuality, setAppliedQuality] = useState<string>(cell.quality);
  const [logged, setLogged] = useState(false);
  const [bufferedSpan, setBufferedSpan] = useState(0);
  const [actualDelay, setActualDelay] = useState(0);
  const [reloadTick, setReloadTick] = useState(0);

  const streamer = cell.streamer;
  const platformMeta = streamer ? PLATFORMS[streamer.platform] : null;

  const destroyPlayer = useCallback(() => {
    if (playerRef.current) {
      try {
        playerRef.current.pause();
        playerRef.current.unload();
        playerRef.current.detachMediaElement();
        playerRef.current.destroy();
      } catch {
        // ignore
      }
      playerRef.current = null;
    }
  }, []);

  // 应用延迟偏移：通过调整 video.currentTime 在本地时移缓冲中精准定位
  const seekToDelay = useCallback((targetDelay: number) => {
    const video = videoRef.current;
    if (!video || video.buffered.length === 0) return;
    const start = video.buffered.start(0);
    const end = video.buffered.end(video.buffered.length - 1);
    const desired = Math.max(start + 0.15, Math.min(end - 0.15, end - targetDelay));
    if (Math.abs(video.currentTime - desired) > 0.12) {
      try {
        video.currentTime = desired;
      } catch {
        // ignore
      }
    }
  }, []);

  // 加载/切换直播流
  useEffect(() => {
    destroyPlayer();
    setError(null);
    setBufferedSpan(0);
    setActualDelay(0);

    if (!streamer || cell.mode === 'web') {
      if (streamer) {
        void window.syncview.stopStream(cell.cellId);
      }
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    const start = async () => {
      const res = await window.syncview.resolveStream({
        cellId: cell.cellId,
        platform: streamer.platform,
        room: streamer.room,
        quality: cell.quality || undefined,
      });
      if (cancelled) return;
      if (!res.ok || !res.streamUrl) {
        setLoading(false);
        setError(res.error || '拉取直播流失败');
        return;
      }

      setQualities(res.qualities || []);
      setAppliedQuality(res.applied || cell.quality || '');
      setLogged(Boolean(res.logged));

      // 上报进房心跳（保留平台观看历史）
      void window.syncview.reportWatchHeartbeat({
        platform: streamer.platform,
        room: streamer.room,
      });

      const video = videoRef.current;
      if (!video) return;

      if (!mpegts.isSupported()) {
        setLoading(false);
        setError('当前环境不支持 mpegts.js MSE 播放');
        return;
      }

      const player = mpegts.createPlayer(
        {
          type: res.kind === 'mpegts' ? 'mpegts' : 'flv',
          isLive: true,
          url: res.streamUrl,
        },
        {
          enableWorker: true,
          enableStashBuffer: true,
          stashInitialSize: 256 * 1024,
          // 关闭强制追帧，保留最多 90 秒的历史缓冲用于手动/自动滑块对齐
          liveBufferLatencyChasing: false,
          autoCleanupSourceBuffer: true,
          autoCleanupMaxBackwardDuration: 90,
          autoCleanupMinBackwardDuration: 65,
        }
      );

      playerRef.current = player;
      player.attachMediaElement(video);
      player.load();

      player.on(mpegts.Events.ERROR, (_errType, errDetail) => {
        if (cancelled) return;
        setLoading(false);
        setError(`播放中断 (${String(errDetail)})，可点击刷新重试`);
      });

      video.onplaying = () => {
        if (!cancelled) setLoading(false);
      };

      try {
        await player.play();
      } catch {
        // 自动播放若被拦截，静音再试一次
        video.muted = true;
        try {
          await player.play();
        } catch {
          // ignore
        }
      }
    };

    void start();

    // 每 60 秒上报一次观看心跳
    const hbTimer = setInterval(() => {
      if (!cancelled && streamer) {
        void window.syncview.reportWatchHeartbeat({
          platform: streamer.platform,
          room: streamer.room,
        });
      }
    }, 60_000);

    return () => {
      cancelled = true;
      clearInterval(hbTimer);
      destroyPlayer();
      void window.syncview.stopStream(cell.cellId);
    };
  }, [streamer?.id, cell.quality, cell.mode, cell.cellId, reloadTick, destroyPlayer]);

  // 同步音量和静音状态
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = cell.volume;
    video.muted = cell.muted;
  }, [cell.volume, cell.muted]);

  // 延迟滑块变化时立即定位
  useEffect(() => {
    if (cell.mode === 'native' && streamer) {
      seekToDelay(cell.delaySec);
    }
  }, [cell.delaySec, cell.mode, streamer, seekToDelay]);

  // 定时刷新当前可用缓冲长度 + 轻度防漂移校准
  useEffect(() => {
    if (cell.mode !== 'native' || !streamer) return;
    const timer = setInterval(() => {
      const video = videoRef.current;
      if (!video || video.buffered.length === 0) return;
      const start = video.buffered.start(0);
      const end = video.buffered.end(video.buffered.length - 1);
      const span = Math.max(0, end - start);
      const currentLag = Math.max(0, end - video.currentTime);
      setBufferedSpan(span);
      setActualDelay(currentLag);

      // 若用户设定了明确延迟（或实时 0s），漂移超过 1.2s 时微调倍速平滑追回
      const target = Math.min(delayRef.current, Math.max(0, span - 0.5));
      const diff = currentLag - target; // >0 表示太慢了需要加速，<0 表示太快了需要减速
      if (!video.paused) {
        if (diff > 1.2) {
          video.playbackRate = Math.min(1.15, 1 + diff * 0.05);
        } else if (diff < -1.2) {
          video.playbackRate = Math.max(0.85, 1 + diff * 0.05);
        } else if (video.playbackRate !== 1) {
          video.playbackRate = 1;
        }
      }
    }, 500);
    return () => clearInterval(timer);
  }, [cell.mode, streamer]);

  const adjustDelay = (delta: number) => {
    const next = Math.max(0, Math.min(60, Math.round((cell.delaySec + delta) * 10) / 10));
    onUpdate({ delaySec: next });
  };

  const maxSliderSec = Math.max(10, Math.min(60, Math.floor(bufferedSpan) || 60));

  return (
    <div
      className={`stream-tile ${focused ? 'focused' : ''} ${cell.span === 2 ? 'span-2' : ''}`}
      onMouseDown={onFocus}
    >
      {/* 顶部栏：主播名、平台标、模式切换、清晰度、放大、关闭 */}
      <div className="tile-header">
        <div className="tile-title-group">
          {platformMeta ? (
            <span className="plat-badge" style={{ backgroundColor: platformMeta.color }}>
              {platformMeta.name}
            </span>
          ) : (
            <span className="plat-badge idle">空窗口</span>
          )}
          <span className="tile-name" title={streamer ? `${streamer.name} (${streamer.room})` : '点击右侧主播填入此格'}>
            {streamer ? streamer.name : '等待选择主播…'}
          </span>
          {streamer?.team && <span className="tile-team">{streamer.team}</span>}
          {streamer && logged && cell.mode === 'native' && (
            <span className="tile-tag ok" title="已携带该平台登录态取流">已登录</span>
          )}
        </div>

        <div className="tile-actions" onMouseDown={(e) => e.stopPropagation()}>
          {streamer && cell.mode === 'native' && qualities.length > 0 && (
            <select
              className="tile-select"
              value={appliedQuality}
              onChange={(e) => onUpdate({ quality: e.target.value })}
              title="切换清晰度"
            >
              {qualities.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.name}
                </option>
              ))}
            </select>
          )}

          {streamer && (
            <button
              className={`icon-btn ${cell.mode === 'web' ? 'active' : ''}`}
              title={
                cell.mode === 'native'
                  ? '切换为官方网页模式（可发弹幕/送礼/自动记录官方历史）'
                  : '切回原生对齐播放器（支持延迟滑块对齐）'
              }
              onClick={() => onUpdate({ mode: cell.mode === 'native' ? 'web' : 'native' })}
            >
              {cell.mode === 'native' ? <Globe size={14} /> : <Tv size={14} />}
            </button>
          )}

          {streamer && cell.mode === 'native' && (
            <button
              className="icon-btn"
              title="重新连接直播流"
              onClick={() => setReloadTick((t) => t + 1)}
            >
              <RefreshCw size={14} />
            </button>
          )}

          {streamer && (
            <button
              className="icon-btn"
              title="在系统浏览器打开直播间"
              onClick={() => void window.syncview.openExternal(getRoomUrl(streamer.platform, streamer.room))}
            >
              <ExternalLink size={14} />
            </button>
          )}

          <button
            className="icon-btn"
            title={cell.span === 2 ? '还原单列宽度' : '放大占两列'}
            onClick={() => onUpdate({ span: cell.span === 2 ? 1 : 2 })}
          >
            {cell.span === 2 ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>

          {streamer && (
            <button
              className="icon-btn"
              title="清空此格主播"
              onClick={() => onUpdate({ streamer: null, delaySec: 0, mode: 'native' })}
            >
              <Radio size={14} />
            </button>
          )}

          {canRemove && (
            <button className="icon-btn danger" title="移除此窗口" onClick={onRemove}>
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* 中间视频/网页内容区 */}
      <div className="tile-stage">
        {!streamer ? (
          <div className="tile-empty">
            <p className="tile-empty-title">{focused ? '当前选中此窗口' : '空直播窗口'}</p>
            <p className="tile-empty-sub">点击右侧列表中的任意主播即可载入这里</p>
          </div>
        ) : cell.mode === 'web' ? (
          <webview
            src={getRoomUrl(streamer.platform, streamer.room)}
            partition={`persist:syncview-${streamer.platform}`}
            className="tile-webview"
          />
        ) : (
          <>
            <video
              ref={videoRef}
              data-cell-id={cell.cellId}
              className="tile-video"
              playsInline
              autoPlay
            />
            {loading && (
              <div className="tile-overlay">
                <div className="spinner" />
                <span>正在连接 {platformMeta?.name} 直播流…</span>
              </div>
            )}
            {error && (
              <div className="tile-overlay error">
                <p>{error}</p>
                <div className="overlay-btns">
                  <button className="btn sm primary" onClick={() => setReloadTick((t) => t + 1)}>
                    重试连接
                  </button>
                  <button
                    className="btn sm"
                    onClick={() => onUpdate({ mode: 'web' })}
                  >
                    改用网页模式打开
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* 底部对齐与音频控制条（仅原生模式显示滑块） */}
      {streamer && cell.mode === 'native' && (
        <div className="tile-footer" onMouseDown={(e) => e.stopPropagation()}>
          <div className="audio-ctrl">
            <button
              className={`icon-btn ${cell.muted ? 'muted' : ''}`}
              title={cell.muted ? '取消静音' : '静音'}
              onClick={() => onUpdate({ muted: !cell.muted })}
            >
              {cell.muted || cell.volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
            <input
              type="range"
              className="vol-slider"
              min={0}
              max={1}
              step={0.05}
              value={cell.muted ? 0 : cell.volume}
              onChange={(e) =>
                onUpdate({ volume: parseFloat(e.target.value), muted: parseFloat(e.target.value) === 0 })
              }
              title="调节音量"
            />
          </div>

          <div className="sync-ctrl">
            <span className="sync-label" title="拖动滑块将该路直播流往后延迟，用于多屏手动对齐">
              <SlidersHorizontal size={13} />
              <span>延迟 -{cell.delaySec.toFixed(1)}s</span>
            </span>

            <button className="nudge-btn" onClick={() => adjustDelay(1)} title="延后 1 秒">
              +1s
            </button>
            <button className="nudge-btn" onClick={() => adjustDelay(0.2)} title="延后 0.2 秒">
              +0.2
            </button>

            <input
              type="range"
              className="delay-slider"
              min={0}
              max={maxSliderSec}
              step={0.1}
              value={Math.min(cell.delaySec, maxSliderSec)}
              onChange={(e) => onUpdate({ delaySec: parseFloat(e.target.value) })}
              title={`时移对齐滑块（当前已缓存 ${bufferedSpan.toFixed(1)} 秒，实测延迟 ${actualDelay.toFixed(1)} 秒）`}
            />

            <button className="nudge-btn" onClick={() => adjustDelay(-0.2)} title="提前 0.2 秒">
              -0.2
            </button>
            <button className="nudge-btn" onClick={() => adjustDelay(-1)} title="提前 1 秒">
              -1s
            </button>

            <button
              className={`nudge-btn live-btn ${cell.delaySec === 0 ? 'on' : ''}`}
              onClick={() => onUpdate({ delaySec: 0 })}
              title="追到最新实时边缘"
            >
              实时
            </button>

            <span className="buf-badge" title="本地已累积的可回溯缓冲时长">
              缓冲 {bufferedSpan.toFixed(0)}s
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
