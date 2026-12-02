import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';

export interface RelayTarget {
  kind: 'flv' | 'mpegts';
  urls: string[];
  headers: Record<string, string>;
}

interface ActiveSlot {
  target: RelayTarget;
  abort?: AbortController;
}

const TOKEN = crypto.randomBytes(16).toString('hex');

export class StreamRelayServer {
  private server: http.Server;
  private port = 0;
  private slots = new Map<string, ActiveSlot>();

  constructor() {
    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });
  }

  async start(): Promise<number> {
    if (this.port > 0) return this.port;
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server.address() as AddressInfo;
        this.port = addr.port;
        resolve();
      });
    });
    return this.port;
  }

  register(cellId: string, target: RelayTarget): string {
    this.stop(cellId);
    this.slots.set(cellId, { target });
    const ver = Date.now();
    return `http://127.0.0.1:${this.port}/stream/${encodeURIComponent(cellId)}?t=${TOKEN}&v=${ver}`;
  }

  stop(cellId: string): void {
    const existing = this.slots.get(cellId);
    if (existing?.abort) {
      existing.abort.abort();
    }
    this.slots.delete(cellId);
  }

  close(): void {
    for (const key of Array.from(this.slots.keys())) {
      this.stop(key);
    }
    this.server.close();
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
    if (reqUrl.searchParams.get('t') !== TOKEN) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    const match = reqUrl.pathname.match(/^\/stream\/(.+)$/);
    if (!match) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const cellId = decodeURIComponent(match[1]);
    const slot = this.slots.get(cellId);
    if (!slot) {
      res.writeHead(404);
      res.end('Slot Not Found');
      return;
    }

    if (slot.abort) {
      slot.abort.abort();
    }
    const controller = new AbortController();
    slot.abort = controller;

    req.on('close', () => {
      controller.abort();
    });

    if (slot.target.kind === 'flv') {
      await this.pipeFlv(slot.target, controller.signal, res);
    } else {
      await this.pipeHlsAsTs(slot.target, controller.signal, res);
    }
  }

  private async pipeFlv(
    target: RelayTarget,
    signal: AbortSignal,
    res: http.ServerResponse
  ): Promise<void> {
    let lastError = '无法连接上游视频流';
    for (const url of target.urls) {
      if (signal.aborted) return;
      try {
        const upstream = await fetch(url, {
          headers: target.headers,
          signal,
          redirect: 'follow',
        });
        if (!upstream.ok || !upstream.body) {
          lastError = `HTTP ${upstream.status}`;
          continue;
        }
        res.writeHead(200, {
          'Content-Type': 'video/x-flv',
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        });

        const reader = upstream.body.getReader();
        try {
          while (!signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) {
              const ok = res.write(Buffer.from(value));
              if (!ok) {
                await new Promise<void>((resolve) => res.once('drain', resolve));
              }
            }
          }
        } finally {
          reader.releaseLock();
          if (!res.writableEnded) res.end();
        }
        return;
      } catch (err) {
        if (signal.aborted) return;
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(lastError);
    } else if (!res.writableEnded) {
      res.end();
    }
  }

  /**
   * 参考 Evo hls_relay.py：将 HLS 播放列表中的 TS 分片按顺序持续拉取并拼接为连续的 MPEG-TS 流。
   */
  private async pipeHlsAsTs(
    target: RelayTarget,
    signal: AbortSignal,
    res: http.ServerResponse
  ): Promise<void> {
    let activePlaylistUrl = target.urls[0];
    const seen = new Set<string>();
    const seenOrder: string[] = [];

    const resolvePlaylist = async (): Promise<string[] | null> => {
      const candidates = [activePlaylistUrl, ...target.urls.filter((u) => u !== activePlaylistUrl)];
      for (const candidate of candidates) {
        try {
          const r = await fetch(candidate, { headers: target.headers, signal });
          if (!r.ok) continue;
          const text = await r.text();
          if (!text.includes('#EXTM3U')) continue;
          const lines = text
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          const segments: string[] = [];
          let nextIsVariant = false;
          let variantUrl: string | null = null;
          for (const line of lines) {
            if (line.startsWith('#EXT-X-STREAM-INF')) {
              nextIsVariant = true;
            } else if (!line.startsWith('#')) {
              const abs = new URL(line, candidate).toString();
              if (nextIsVariant && !variantUrl) {
                variantUrl = abs;
                nextIsVariant = false;
              } else {
                segments.push(abs);
              }
            }
          }
          if (variantUrl) {
            activePlaylistUrl = variantUrl;
            const sub = await fetch(variantUrl, { headers: target.headers, signal });
            if (!sub.ok) continue;
            const subText = await sub.text();
            const subSegments = subText
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter((l) => l && !l.startsWith('#'))
              .map((l) => new URL(l, variantUrl!).toString());
            if (subSegments.length > 0) return subSegments;
          }
          if (segments.length > 0) {
            activePlaylistUrl = candidate;
            return segments;
          }
        } catch {
          if (signal.aborted) return null;
        }
      }
      return null;
    };

    const initial = await resolvePlaylist();
    if (!initial || initial.length === 0) {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('HLS 播放列表加载失败');
      }
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'video/mp2t',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });

    // 从最近 3 段开始播，既保证稳定又有初始缓冲
    const startIdx = Math.max(0, initial.length - 3);
    for (let i = 0; i < startIdx; i++) {
      seen.add(initial[i]);
      seenOrder.push(initial[i]);
    }

    let pending = initial.slice(startIdx);
    let emptyPolls = 0;

    while (!signal.aborted && !res.writableEnded) {
      if (pending.length === 0) {
        await new Promise((r) => setTimeout(r, 800));
        if (signal.aborted) break;
        const latest = await resolvePlaylist();
        if (!latest) {
          emptyPolls++;
          if (emptyPolls > 15) break;
          continue;
        }
        pending = latest.filter((seg) => !seen.has(seg));
        if (pending.length === 0) {
          emptyPolls++;
          if (emptyPolls > 35) break;
          continue;
        }
        emptyPolls = 0;
      }

      for (const segUrl of pending) {
        if (signal.aborted || res.writableEnded) break;
        seen.add(segUrl);
        seenOrder.push(segUrl);
        if (seenOrder.length > 300) {
          const old = seenOrder.shift();
          if (old) seen.delete(old);
        }
        try {
          const segRes = await fetch(segUrl, { headers: target.headers, signal });
          if (!segRes.ok) continue;
          const buf = Buffer.from(await segRes.arrayBuffer());
          if (buf.length > 0 && !res.writableEnded) {
            const ok = res.write(buf);
            if (!ok) {
              await new Promise<void>((resolve) => res.once('drain', resolve));
            }
          }
        } catch {
          if (signal.aborted) break;
        }
      }
      pending = [];
    }

    if (!res.writableEnded) res.end();
  }
}
