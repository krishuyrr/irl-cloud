import { spawn, type ChildProcess } from 'node:child_process';
import EventEmitter from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { getDefaultBrbImagePath, getMediaFilePath } from './storage.ts';
import type {
  ActiveScene,
  BitrateSample,
  IngestSourceType,
  PlaylistItem,
  RelayEventLog,
  RelayStatus,
  RelayTelemetry,
  ServerConfig,
} from './types.ts';

function parseResolution(res: string): { width: number; height: number } {
  const [wStr, hStr] = res.split('x');
  const width = Math.max(320, Number(wStr) || 1280);
  const height = Math.max(240, Number(hStr) || 720);
  return { width, height };
}

function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%');
}

class PcmQueue {
  private chunks: Buffer[] = [];
  private totalBytes = 0;
  private maxBytes: number;

  constructor(maxBytes: number) {
    this.maxBytes = maxBytes;
  }

  push(buf: Buffer): void {
    if (buf.length === 0) return;
    this.chunks.push(buf);
    this.totalBytes += buf.length;
    while (this.totalBytes > this.maxBytes && this.chunks.length > 0) {
      const dropped = this.chunks.shift();
      if (dropped) this.totalBytes -= dropped.length;
    }
  }

  popExact(bytes: number): Buffer | null {
    if (this.totalBytes < bytes) return null;
    const out = Buffer.allocUnsafe(bytes);
    let offset = 0;
    while (offset < bytes && this.chunks.length > 0) {
      const head = this.chunks[0];
      const needed = bytes - offset;
      if (head.length <= needed) {
        head.copy(out, offset);
        offset += head.length;
        this.chunks.shift();
        this.totalBytes -= head.length;
      } else {
        head.copy(out, offset, 0, needed);
        this.chunks[0] = head.subarray(needed);
        this.totalBytes -= needed;
        offset += needed;
      }
    }
    return out;
  }

  clear(): void {
    this.chunks = [];
    this.totalBytes = 0;
  }
}

export class RelayEngine extends EventEmitter {
  private getConfig: () => ServerConfig;
  private status: RelayStatus = 'idle';
  private activeScene: ActiveScene = 'offline';
  private ingestSource: IngestSourceType = 'none';
  private ingestConnected = false;
  private brbReason: string | null = null;
  private startedAtMs = 0;

  // Dimensions & frame math
  private width = 1280;
  private height = 720;
  private fps = 30;
  private frameBytes = 1280 * 720 * 1.5;
  private audioChunkBytes = 6400;
  private silenceBuffer: Buffer = Buffer.alloc(6400);

  // Processes
  private masterProc: ChildProcess | null = null;
  private srtIngestProc: ChildProcess | null = null;
  private browserIngestProc: ChildProcess | null = null;
  private brbVideoProc: ChildProcess | null = null;
  private brbAudioProc: ChildProcess | null = null;
  private playlistProc: ChildProcess | null = null;
  private playlistBgAudioProc: ChildProcess | null = null;

  // Frame buffers
  private latestLiveVideoFrame: Buffer | null = null;
  private liveAudioQueue = new PcmQueue(48000 * 4 * 2); // max 2s buffer
  private brbStaticFrame: Buffer | null = null;
  private latestBrbVideoFrame: Buffer | null = null;
  private brbAudioQueue = new PcmQueue(48000 * 4 * 2);
  private latestPlaylistVideoFrame: Buffer | null = null;
  private playlistAudioQueue = new PcmQueue(48000 * 4 * 2);

  // Preview outputs
  private latestPreviewJpeg: Buffer | null = null;
  private mp3Subscribers = new Set<(chunk: Buffer) => void>();

  // Watchdog & bitrate tracking
  private ingestBytesWindow = 0;
  private ingestKbps = 0;
  private outputKbps = 0;
  private simulatedThrottleKbps: number | null = null;
  private lastLiveFrameAt = 0;
  private lowBitrateSinceMs: number | null = null;
  private healthySinceMs: number | null = null;
  private disconnectedSinceMs: number | null = null;

  // Timers
  private frameTicker: NodeJS.Timeout | null = null;
  private watchdogTicker: NodeJS.Timeout | null = null;
  private srtRetryTimer: NodeJS.Timeout | null = null;

  // Playlist state
  private activePlaylistIndex = 0;
  private activePlaylistItemName: string | null = null;

  // Telemetry history & logs
  private history: BitrateSample[] = [];
  private logs: RelayEventLog[] = [];
  private lastCpuUsage = process.cpuUsage();
  private lastCpuTime = Date.now();
  private cpuPercent = 0;

  constructor(getConfig: () => ServerConfig) {
    super();
    this.getConfig = getConfig;
    this.log('info', 'CloudRelay engine initialized in low-load standby mode');
  }

  public log(level: 'info' | 'warn' | 'error', message: string): void {
    const entry: RelayEventLog = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ts: new Date().toISOString(),
      level,
      message,
    };
    this.logs.unshift(entry);
    if (this.logs.length > 80) this.logs.length = 80;
    this.emit('telemetry', this.getTelemetry());
  }

  public getLatestPreviewJpeg(): Buffer | null {
    return this.latestPreviewJpeg;
  }

  public addAudioSubscriber(cb: (chunk: Buffer) => void): () => void {
    this.mp3Subscribers.add(cb);
    return () => {
      this.mp3Subscribers.delete(cb);
    };
  }

  public setSimulatedThrottle(kbps: number | null): void {
    this.simulatedThrottleKbps = kbps;
    if (kbps === null) {
      this.log('info', 'Network throttle simulation cleared (full IRL speed restored)');
    } else if (kbps === 0) {
      this.log('warn', 'Simulating complete IRL network cut (0 kbps)');
    } else {
      this.log('warn', `Simulating weak IRL signal (${kbps} kbps)`);
    }
    this.emit('telemetry', this.getTelemetry());
  }

  public getTelemetry(): RelayTelemetry {
    const cfg = this.getConfig();
    const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    const activeDestinations = cfg.destinations.filter(
      (d) => d.enabled && d.rtmpUrl.trim() && d.streamKey.trim()
    ).length;

    return {
      status: this.status,
      mode: cfg.mode,
      activeScene: this.activeScene,
      ingestSource: this.ingestSource,
      ingestConnected: this.ingestConnected,
      ingestKbps: this.ingestKbps,
      simulatedThrottleKbps: this.simulatedThrottleKbps,
      outputKbps: this.outputKbps,
      uptimeSeconds: this.startedAtMs ? Math.floor((Date.now() - this.startedAtMs) / 1000) : 0,
      brbReason: this.brbReason,
      activePlaylistIndex: this.activePlaylistIndex,
      activePlaylistItemName: this.activePlaylistItemName,
      cpuPercent: this.cpuPercent,
      memoryMb: memMb,
      ffmpegPid: this.masterProc?.pid ?? null,
      activeDestinations,
      history: this.history,
      logs: this.logs.slice(0, 30),
    };
  }

  private computeGeometry(): void {
    const cfg = this.getConfig();
    const { width, height } = parseResolution(cfg.encoding.resolution);
    this.width = width;
    this.height = height;
    this.fps = cfg.encoding.fps || 30;
    this.frameBytes = Math.floor(width * height * 1.5);
    this.audioChunkBytes = Math.floor(48000 / this.fps) * 4;
    this.silenceBuffer = Buffer.alloc(this.audioChunkBytes, 0);
  }

  public async start(reason = 'Manual start'): Promise<void> {
    if (this.status === 'running' || this.status === 'starting') return;
    this.status = 'starting';
    this.computeGeometry();
    this.startedAtMs = Date.now();
    this.brbReason = null;
    this.lowBitrateSinceMs = null;
    this.healthySinceMs = null;
    this.disconnectedSinceMs = null;
    this.history = [];
    this.log('info', `Starting CloudRelay (${reason}) in ${this.getConfig().mode} mode`);
    this.emit('telemetry', this.getTelemetry());

    try {
      await this.prepareBrbStaticFrame();
      this.startMasterOutput();

      const cfg = this.getConfig();
      if (cfg.mode === 'playlist_24_7') {
        this.activeScene = 'playlist';
        this.startPlaylistRunner();
      } else {
        this.activeScene = this.ingestConnected && !cfg.failover.forceBrb ? 'live' : 'brb';
        if (this.activeScene === 'brb') {
          this.brbReason = cfg.failover.forceBrb
            ? 'Manual BRB active'
            : 'Waiting for IRL ingest signal';
        }
        this.startBrbWorkers();
        this.startSrtIngestListener();
      }

      this.startFrameTicker();
      this.startWatchdog();
      this.status = 'running';
      this.emit('telemetry', this.getTelemetry());
    } catch (err) {
      this.status = 'error';
      this.log('error', `Failed to start relay: ${err instanceof Error ? err.message : String(err)}`);
      await this.stop('Startup error');
    }
  }

  public async stop(reason = 'Stopped by user'): Promise<void> {
    if (this.status === 'idle' && !this.masterProc) return;
    this.status = 'stopping';
    this.log('info', `Stopping CloudRelay (${reason}) — entering zero-load standby`);
    this.emit('telemetry', this.getTelemetry());

    if (this.frameTicker) {
      clearTimeout(this.frameTicker);
      this.frameTicker = null;
    }
    if (this.watchdogTicker) {
      clearInterval(this.watchdogTicker);
      this.watchdogTicker = null;
    }
    if (this.srtRetryTimer) {
      clearTimeout(this.srtRetryTimer);
      this.srtRetryTimer = null;
    }

    const killProc = (proc: ChildProcess | null) => {
      if (!proc) return;
      try {
        proc.removeAllListeners();
        proc.kill('SIGTERM');
        setTimeout(() => {
          try {
            if (!proc.killed) proc.kill('SIGKILL');
          } catch {
            // ignore
          }
        }, 1200);
      } catch {
        // ignore
      }
    };

    killProc(this.masterProc);
    killProc(this.srtIngestProc);
    killProc(this.browserIngestProc);
    killProc(this.brbVideoProc);
    killProc(this.brbAudioProc);
    killProc(this.playlistProc);
    killProc(this.playlistBgAudioProc);

    this.masterProc = null;
    this.srtIngestProc = null;
    this.browserIngestProc = null;
    this.brbVideoProc = null;
    this.brbAudioProc = null;
    this.playlistProc = null;
    this.playlistBgAudioProc = null;

    this.latestLiveVideoFrame = null;
    this.latestBrbVideoFrame = null;
    this.latestPlaylistVideoFrame = null;
    this.liveAudioQueue.clear();
    this.brbAudioQueue.clear();
    this.playlistAudioQueue.clear();

    this.activeScene = 'offline';
    this.ingestConnected = false;
    this.ingestSource = 'none';
    this.ingestKbps = 0;
    this.outputKbps = 0;
    this.startedAtMs = 0;
    this.brbReason = null;
    this.status = 'idle';
    this.emit('telemetry', this.getTelemetry());
  }

  public async reloadConfig(restartPipeline = false): Promise<void> {
    if (this.status !== 'running') return;
    if (restartPipeline) {
      await this.stop('Applying updated encoding/destination config');
      await this.start('Config reload');
      return;
    }
    // Hot-reload BRB assets & overlay without dropping RTMP output!
    await this.prepareBrbStaticFrame();
    this.restartBrbWorkers();
    this.emit('telemetry', this.getTelemetry());
  }

  private async prepareBrbStaticFrame(): Promise<void> {
    const cfg = this.getConfig();
    let imgPath = getDefaultBrbImagePath();
    if (cfg.brb.visualMode === 'asset' && cfg.brb.visualAssetId) {
      const candidate = getMediaFilePath(cfg.brb.visualAssetId);
      if (candidate && /\.(png|jpe?g|webp|bmp|gif)$/i.test(candidate)) {
        imgPath = candidate;
      }
    }

    if (!fs.existsSync(imgPath)) {
      this.brbStaticFrame = Buffer.alloc(this.frameBytes, 16);
      return;
    }

    const filters: string[] = [
      `scale=${this.width}:${this.height}:force_original_aspect_ratio=decrease`,
      `pad=${this.width}:${this.height}:(ow-iw)/2:(oh-ih)/2:black`,
    ];

    if (cfg.brb.overlayText.trim()) {
      const safe = escapeDrawtext(cfg.brb.overlayText.trim());
      filters.push(
        `drawbox=x=0:y=${this.height - 96}:w=${this.width}:h=96:color=black@0.68:t=fill`
      );
      filters.push(
        `drawtext=text='${safe}':fontcolor=white:fontsize=28:x=40:y=${this.height - 62}`
      );
    }

    filters.push('format=yuv420p');

    await new Promise<void>((resolve) => {
      const args = [
        '-y',
        '-i',
        imgPath,
        '-vf',
        filters.join(','),
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'yuv420p',
        'pipe:1',
      ];
      const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const chunks: Buffer[] = [];
      proc.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk));
      proc.on('close', () => {
        const raw = Buffer.concat(chunks);
        if (raw.length >= this.frameBytes) {
          this.brbStaticFrame = raw.subarray(0, this.frameBytes);
        } else {
          this.brbStaticFrame = Buffer.alloc(this.frameBytes, 16);
        }
        resolve();
      });
      proc.on('error', () => {
        this.brbStaticFrame = Buffer.alloc(this.frameBytes, 16);
        resolve();
      });
    });
  }

  private startMasterOutput(): void {
    const cfg = this.getConfig();
    const { videoBitrateKbps, audioBitrateKbps, preset } = cfg.encoding;
    const gop = this.fps * 2;

    const enabledDestinations = cfg.destinations.filter(
      (d) => d.enabled && d.rtmpUrl.trim() && d.streamKey.trim()
    );

    const args: string[] = [
      '-hide_banner',
      '-loglevel',
      'info',
      '-thread_queue_size',
      '64',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'yuv420p',
      '-s',
      `${this.width}x${this.height}`,
      '-r',
      String(this.fps),
      '-i',
      'pipe:0',
      '-thread_queue_size',
      '64',
      '-f',
      's16le',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-i',
      'pipe:3',
      // Output 1: Live MJPEG preview stream (stdout pipe:1)
      '-map',
      '0:v',
      '-r',
      '2',
      '-s',
      '640x360',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      '-q:v',
      '6',
      'pipe:1',
      // Output 2: Live MP3 monitor audio (pipe:4)
      '-map',
      '1:a',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '128k',
      '-f',
      'mp3',
      'pipe:4',
    ];

    if (enabledDestinations.length > 0) {
      const teeTargets = enabledDestinations
        .map((dest) => {
          const base = dest.rtmpUrl.trim().replace(/\/+$/, '');
          const key = dest.streamKey.trim().replace(/[|']/g, '');
          return `[f=flv:onfail=ignore]${base}/${key}`;
        })
        .join('|');

      args.push(
        '-map',
        '0:v',
        '-map',
        '1:a',
        '-c:v',
        'libx264',
        '-preset',
        preset,
        '-tune',
        'zerolatency',
        '-b:v',
        `${videoBitrateKbps}k`,
        '-minrate',
        `${videoBitrateKbps}k`,
        '-maxrate',
        `${videoBitrateKbps}k`,
        '-bufsize',
        `${videoBitrateKbps * 2}k`,
        '-pix_fmt',
        'yuv420p',
        '-g',
        String(gop),
        '-keyint_min',
        String(gop),
        '-sc_threshold',
        '0',
        '-c:a',
        'aac',
        '-b:a',
        `${audioBitrateKbps}k`,
        '-ar',
        '48000',
        '-f',
        'tee',
        teeTargets
      );
      this.log(
        'info',
        `RTMP fanout active -> ${enabledDestinations.map((d) => d.name).join(', ')} @ ${videoBitrateKbps} kbps`
      );
    } else {
      this.log('info', 'Preview/Encoder active (add YouTube/Kick/Twitch stream keys to broadcast live)');
    }

    const proc = spawn('ffmpeg', args, {
      stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'],
    });
    this.masterProc = proc;

    // Parse MJPEG frames from stdout (pipe:1)
    let mjpegBuf = Buffer.alloc(0);
    proc.stdout?.on('data', (chunk: Buffer) => {
      mjpegBuf = Buffer.concat([mjpegBuf, chunk]);
      // Extract complete JPEG frames bounded by FFD8 ... FFD9
      while (true) {
        const start = mjpegBuf.indexOf(Buffer.from([0xff, 0xd8]));
        if (start === -1) {
          mjpegBuf = Buffer.alloc(0);
          break;
        }
        const end = mjpegBuf.indexOf(Buffer.from([0xff, 0xd9]), start + 2);
        if (end === -1) {
          if (start > 0) mjpegBuf = mjpegBuf.subarray(start);
          break;
        }
        this.latestPreviewJpeg = mjpegBuf.subarray(start, end + 2);
        mjpegBuf = mjpegBuf.subarray(end + 2);
      }
    });

    // Forward MP3 chunks from pipe:4 to audio monitor subscribers
    const mp3Stream = proc.stdio[4] as Readable | undefined;
    mp3Stream?.on('data', (chunk: Buffer) => {
      for (const sub of this.mp3Subscribers) {
        try {
          sub(chunk);
        } catch {
          // ignore
        }
      }
    });

    // Parse real output bitrate from FFmpeg stderr
    proc.stderr?.on('data', (chunk: Buffer) => {
      const line = chunk.toString('utf8');
      const bitrateMatch = line.match(/bitrate=\s*([\d.]+)kbits\/s/);
      if (bitrateMatch) {
        this.outputKbps = Math.round(Number(bitrateMatch[1]));
      }
      if (line.includes('Error') || line.includes('Conversion failed')) {
        const clean = line.trim().split('\n').pop() || 'FFmpeg warning';
        this.log('warn', clean.slice(0, 140));
      }
    });

    // Ignore EPIPE on sudden stops
    (proc.stdin as Writable | null)?.on('error', () => {});
    (proc.stdio[3] as Writable | undefined)?.on('error', () => {});

    proc.on('close', (code) => {
      if (this.status === 'running') {
        this.log('warn', `Master encoder exited with code ${code ?? 'unknown'}, restarting...`);
        this.masterProc = null;
        setTimeout(() => {
          if (this.status === 'running') this.startMasterOutput();
        }, 1000);
      }
    });
  }

  private restartBrbWorkers(): void {
    const kill = (p: ChildProcess | null) => {
      if (!p) return;
      try {
        p.removeAllListeners();
        p.kill('SIGTERM');
      } catch {
        // ignore
      }
    };
    kill(this.brbVideoProc);
    kill(this.brbAudioProc);
    this.brbVideoProc = null;
    this.brbAudioProc = null;
    this.latestBrbVideoFrame = null;
    this.brbAudioQueue.clear();
    this.startBrbWorkers();
  }

  private startBrbWorkers(): void {
    const cfg = this.getConfig();
    const visualPath =
      cfg.brb.visualMode === 'asset' ? getMediaFilePath(cfg.brb.visualAssetId) : null;
    const isBrbVideo = Boolean(visualPath && /\.(mp4|mov|mkv|webm|avi)$/i.test(visualPath));

    if (isBrbVideo && visualPath) {
      const filters: string[] = [
        `scale=${this.width}:${this.height}:force_original_aspect_ratio=decrease`,
        `pad=${this.width}:${this.height}:(ow-iw)/2:(oh-ih)/2:black`,
        `fps=${this.fps}`,
      ];
      if (cfg.brb.overlayText.trim()) {
        const safe = escapeDrawtext(cfg.brb.overlayText.trim());
        filters.push(
          `drawbox=x=0:y=${this.height - 96}:w=${this.width}:h=96:color=black@0.68:t=fill`
        );
        filters.push(
          `drawtext=text='${safe}':fontcolor=white:fontsize=28:x=40:y=${this.height - 62}`
        );
      }
      filters.push('format=yuv420p');

      const vProc = spawn(
        'ffmpeg',
        [
          '-re',
          '-stream_loop',
          '-1',
          '-i',
          visualPath,
          '-vf',
          filters.join(','),
          '-an',
          '-f',
          'rawvideo',
          '-pix_fmt',
          'yuv420p',
          'pipe:1',
        ],
        { stdio: ['ignore', 'pipe', 'ignore'] }
      );
      this.brbVideoProc = vProc;
      this.attachRawVideoParser(vProc.stdout, (frame) => {
        this.latestBrbVideoFrame = frame;
      });
    }

    // Audio source: dedicated uploaded BRB audio, OR audio from BRB video if present
    let audioPath = getMediaFilePath(cfg.brb.audioAssetId);
    if (!audioPath && isBrbVideo && visualPath) {
      audioPath = visualPath;
    }

    if (audioPath) {
      const loopFlag = cfg.brb.audioLoop ? ['-stream_loop', '-1'] : [];
      const vol = Math.min(2, Math.max(0, cfg.brb.audioVolume ?? 0.85));
      const aProc = spawn(
        'ffmpeg',
        [
          '-re',
          ...loopFlag,
          '-i',
          audioPath,
          '-vn',
          '-af',
          `volume=${vol}`,
          '-f',
          's16le',
          '-ar',
          '48000',
          '-ac',
          '2',
          'pipe:1',
        ],
        { stdio: ['ignore', 'pipe', 'ignore'] }
      );
      this.brbAudioProc = aProc;
      aProc.stdout?.on('data', (chunk: Buffer) => {
        this.brbAudioQueue.push(chunk);
      });
    }
  }

  private startSrtIngestListener(): void {
    const cfg = this.getConfig();
    if (this.srtIngestProc || this.status !== 'running') return;
    if (cfg.mode !== 'irl_relay') return;

    const srtUrl = `srt://0.0.0.0:${cfg.ingest.srtPort}?mode=listener&latency=2000000`;
    const proc = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'warning',
        '-fflags',
        'nobuffer',
        '-i',
        srtUrl,
        '-map',
        '0:v',
        '-vf',
        `scale=${this.width}:${this.height}:force_original_aspect_ratio=decrease,pad=${this.width}:${this.height}:(ow-iw)/2:(oh-ih)/2:black,fps=${this.fps},format=yuv420p`,
        '-f',
        'rawvideo',
        '-pix_fmt',
        'yuv420p',
        'pipe:1',
        '-map',
        '0:a?',
        '-f',
        's16le',
        '-ar',
        '48000',
        '-ac',
        '2',
        'pipe:3',
      ],
      { stdio: ['ignore', 'pipe', 'pipe', 'pipe'] }
    );

    this.srtIngestProc = proc;
    this.attachRawVideoParser(proc.stdout, (frame) => {
      this.onIncomingLiveVideoFrame('srt', frame);
    });

    const audioPipe = proc.stdio[3] as Readable | undefined;
    audioPipe?.on('data', (chunk: Buffer) => {
      this.ingestBytesWindow += chunk.length * 0.25; // count compressed equivalent or keep video weight
      this.liveAudioQueue.push(chunk);
    });

    proc.stderr?.on('data', (chunk: Buffer) => {
      const msg = chunk.toString('utf8').trim();
      if (msg && !msg.includes('Connection closed')) {
        this.log('warn', `SRT ingest: ${msg.slice(0, 120)}`);
      }
    });

    proc.on('close', () => {
      this.srtIngestProc = null;
      if (this.ingestSource === 'srt') {
        this.ingestConnected = false;
        this.ingestSource = 'none';
        this.log('warn', 'SRT IRL ingest disconnected — failover watchdog active');
      }
      if (this.status === 'running' && this.getConfig().mode === 'irl_relay') {
        this.srtRetryTimer = setTimeout(() => {
          this.startSrtIngestListener();
        }, 1500);
      }
    });
  }

  // Browser WebSocket IRL camera / test stream ingest
  public async openBrowserIngestStream(): Promise<void> {
    const cfg = this.getConfig();
    if (this.status === 'idle' && cfg.ingest.autoStartOnIngest) {
      await this.start('Auto-started by Browser IRL ingest');
    }

    if (this.browserIngestProc) {
      try {
        this.browserIngestProc.kill('SIGTERM');
      } catch {
        // ignore
      }
      this.browserIngestProc = null;
    }

    this.computeGeometry();
    const proc = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-fflags',
        'nobuffer',
        '-flags',
        'low_delay',
        '-i',
        'pipe:0',
        '-map',
        '0:v',
        '-vf',
        `scale=${this.width}:${this.height}:force_original_aspect_ratio=decrease,pad=${this.width}:${this.height}:(ow-iw)/2:(oh-ih)/2:black,fps=${this.fps},format=yuv420p`,
        '-f',
        'rawvideo',
        '-pix_fmt',
        'yuv420p',
        'pipe:1',
        '-map',
        '0:a?',
        '-f',
        's16le',
        '-ar',
        '48000',
        '-ac',
        '2',
        'pipe:3',
      ],
      { stdio: ['pipe', 'pipe', 'pipe', 'pipe'] }
    );

    this.browserIngestProc = proc;
    this.ingestSource = 'browser';
    this.ingestConnected = true;
    this.log('info', 'Browser IRL ingest connected');

    (proc.stdin as Writable | null)?.on('error', () => {});

    this.attachRawVideoParser(proc.stdout, (frame) => {
      this.onIncomingLiveVideoFrame('browser', frame);
    });

    const audioPipe = proc.stdio[3] as Readable | undefined;
    audioPipe?.on('data', (chunk: Buffer) => {
      this.liveAudioQueue.push(chunk);
    });

    proc.stderr?.on('data', (chunk: Buffer) => {
      const msg = chunk.toString('utf8').trim();
      if (msg) this.log('warn', `Browser ingest decoder: ${msg.slice(0, 120)}`);
    });

    proc.on('close', () => {
      this.browserIngestProc = null;
      if (this.ingestSource === 'browser') {
        this.ingestConnected = false;
        this.ingestSource = 'none';
        this.log('warn', 'Browser IRL ingest disconnected');
      }
    });
  }

  public pushBrowserIngestChunk(chunk: Buffer): void {
    // Track actual compressed bytes coming from browser/phone
    this.ingestBytesWindow += chunk.length;
    if (this.simulatedThrottleKbps === 0) {
      // Simulate complete network cut by dropping incoming packets
      return;
    }
    if (this.browserIngestProc?.stdin && !this.browserIngestProc.stdin.destroyed) {
      this.browserIngestProc.stdin.write(chunk);
    }
  }

  public closeBrowserIngestStream(): void {
    if (this.browserIngestProc) {
      try {
        this.browserIngestProc.stdin?.end();
        this.browserIngestProc.kill('SIGTERM');
      } catch {
        // ignore
      }
      this.browserIngestProc = null;
    }
    if (this.ingestSource === 'browser') {
      this.ingestConnected = false;
      this.ingestSource = 'none';
      this.log('info', 'Browser IRL ingest stream ended');
    }
  }

  private onIncomingLiveVideoFrame(source: IngestSourceType, frame: Buffer): void {
    if (this.simulatedThrottleKbps === 0) {
      return; // simulated drop
    }
    this.ingestSource = source;
    this.ingestConnected = true;
    this.disconnectedSinceMs = null;
    this.lastLiveFrameAt = Date.now();
    this.latestLiveVideoFrame = frame;
    if (source === 'srt') {
      // Estimate real ingest bytes for SRT if compressed stream stats aren't exposed directly
      this.ingestBytesWindow += 14000;
    }
  }

  private startPlaylistRunner(): void {
    const cfg = this.getConfig();
    const items = [...cfg.playlist.items].sort((a, b) => a.order - b.order);
    if (items.length === 0) {
      this.activePlaylistItemName = null;
      this.log('warn', '24/7 Playlist is empty — upload videos or images to broadcast');
      return;
    }

    // Optional background audio track for playlist
    if (cfg.playlist.backgroundAudioAssetId && !this.playlistBgAudioProc) {
      const bgPath = getMediaFilePath(cfg.playlist.backgroundAudioAssetId);
      if (bgPath) {
        const bgProc = spawn(
          'ffmpeg',
          [
            '-re',
            '-stream_loop',
            '-1',
            '-i',
            bgPath,
            '-vn',
            '-f',
            's16le',
            '-ar',
            '48000',
            '-ac',
            '2',
            'pipe:1',
          ],
          { stdio: ['ignore', 'pipe', 'ignore'] }
        );
        this.playlistBgAudioProc = bgProc;
        bgProc.stdout?.on('data', (chunk: Buffer) => {
          this.playlistAudioQueue.push(chunk);
        });
      }
    }

    const playIndex = (idx: number) => {
      if (this.status !== 'running' || this.getConfig().mode !== 'playlist_24_7') return;
      const currentItems = [...this.getConfig().playlist.items].sort((a, b) => a.order - b.order);
      if (currentItems.length === 0) return;

      const resolvedIdx = idx >= currentItems.length ? 0 : idx;
      if (idx >= currentItems.length && !this.getConfig().playlist.loop) {
        this.log('info', '24/7 Playlist finished all items (loop disabled)');
        void this.stop('Playlist completed');
        return;
      }

      const item: PlaylistItem = currentItems[resolvedIdx];
      const filePath = getMediaFilePath(item.assetId);
      if (!filePath) {
        setTimeout(() => playIndex(resolvedIdx + 1), 250);
        return;
      }

      this.activePlaylistIndex = resolvedIdx;
      this.activePlaylistItemName = item.originalName;
      this.log('info', `24/7 Playlist playing [${resolvedIdx + 1}/${currentItems.length}]: ${item.originalName}`);
      this.emit('telemetry', this.getTelemetry());

      const args: string[] = ['-re'];
      if (item.kind === 'image') {
        args.push('-loop', '1', '-t', String(Math.max(3, item.imageDurationSec || 15)));
      }
      args.push(
        '-i',
        filePath,
        '-map',
        '0:v',
        '-vf',
        `scale=${this.width}:${this.height}:force_original_aspect_ratio=decrease,pad=${this.width}:${this.height}:(ow-iw)/2:(oh-ih)/2:black,fps=${this.fps},format=yuv420p`,
        '-f',
        'rawvideo',
        '-pix_fmt',
        'yuv420p',
        'pipe:1'
      );

      // Extract audio from video if no background audio override is set
      if (item.kind === 'video' && !this.getConfig().playlist.backgroundAudioAssetId) {
        args.push('-map', '0:a?', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:3');
      }

      const proc = spawn('ffmpeg', args, {
        stdio: ['ignore', 'pipe', 'ignore', 'pipe'],
      });
      this.playlistProc = proc;

      this.attachRawVideoParser(proc.stdout, (frame) => {
        this.latestPlaylistVideoFrame = frame;
      });

      const aPipe = proc.stdio[3] as Readable | undefined;
      aPipe?.on('data', (chunk: Buffer) => {
        this.playlistAudioQueue.push(chunk);
      });

      proc.on('close', () => {
        this.playlistProc = null;
        if (this.status === 'running' && this.getConfig().mode === 'playlist_24_7') {
          playIndex(resolvedIdx + 1);
        }
      });
    };

    playIndex(0);
  }

  private attachRawVideoParser(
    stream: Readable | null,
    onFrame: (frame: Buffer) => void
  ): void {
    if (!stream) return;
    let acc = Buffer.alloc(0);
    stream.on('data', (chunk: Buffer) => {
      acc = Buffer.concat([acc, chunk]);
      while (acc.length >= this.frameBytes) {
        const frame = acc.subarray(0, this.frameBytes);
        acc = acc.subarray(this.frameBytes);
        onFrame(frame);
      }
    });
  }

  private startFrameTicker(): void {
    if (this.frameTicker) clearInterval(this.frameTicker);
    const intervalMs = Math.max(15, Math.round(1000 / this.fps));
    let nextTick = Date.now() + intervalMs;

    const tick = () => {
      if (this.status !== 'running') return;
      const now = Date.now();
      const videoPipe = this.masterProc?.stdin;
      const audioPipe = this.masterProc?.stdio[3] as Writable | undefined;

      if (videoPipe && !videoPipe.destroyed && !videoPipe.writableNeedDrain) {
        let frameToSend: Buffer | null = null;
        if (this.activeScene === 'live' && this.latestLiveVideoFrame) {
          frameToSend = this.latestLiveVideoFrame;
        } else if (this.activeScene === 'playlist' && this.latestPlaylistVideoFrame) {
          frameToSend = this.latestPlaylistVideoFrame;
        } else {
          frameToSend = this.latestBrbVideoFrame || this.brbStaticFrame;
        }

        if (frameToSend && frameToSend.length === this.frameBytes) {
          videoPipe.write(frameToSend);
        }
      }

      if (audioPipe && !audioPipe.destroyed && !audioPipe.writableNeedDrain) {
        let audioChunk: Buffer | null = null;
        if (this.activeScene === 'live') {
          audioChunk = this.liveAudioQueue.popExact(this.audioChunkBytes);
        } else if (this.activeScene === 'playlist') {
          audioChunk = this.playlistAudioQueue.popExact(this.audioChunkBytes);
        } else if (this.activeScene === 'brb') {
          audioChunk = this.brbAudioQueue.popExact(this.audioChunkBytes);
        }
        audioPipe.write(audioChunk || this.silenceBuffer);
      }

      nextTick += intervalMs;
      const drift = Math.max(1, nextTick - now);
      this.frameTicker = setTimeout(tick, drift) as unknown as NodeJS.Timeout;
    };

    this.frameTicker = setTimeout(tick, intervalMs) as unknown as NodeJS.Timeout;
  }

  private startWatchdog(): void {
    if (this.watchdogTicker) clearInterval(this.watchdogTicker);

    this.watchdogTicker = setInterval(() => {
      if (this.status !== 'running') return;
      const cfg = this.getConfig();
      const now = Date.now();

      // Calculate CPU usage %
      const cpuDelta = process.cpuUsage(this.lastCpuUsage);
      const timeDeltaMs = Math.max(1, now - this.lastCpuTime);
      const totalCpuMs = (cpuDelta.user + cpuDelta.system) / 1000;
      this.cpuPercent = Math.min(
        100,
        Math.round((totalCpuMs / (timeDeltaMs * os.cpus().length)) * 1000) / 10
      );
      this.lastCpuUsage = process.cpuUsage();
      this.lastCpuTime = now;

      // Measure ingest kbps over this 1-second window
      let measuredKbps = Math.round((this.ingestBytesWindow * 8) / 1000);
      this.ingestBytesWindow = 0;

      if (this.simulatedThrottleKbps !== null && this.ingestConnected) {
        measuredKbps = this.simulatedThrottleKbps;
      }
      this.ingestKbps = measuredKbps;

      // In IRL Relay mode, evaluate failover watchdog
      if (cfg.mode === 'irl_relay') {
        const frameAgeMs = this.lastLiveFrameAt ? now - this.lastLiveFrameAt : Infinity;
        const isStale = !this.ingestConnected || frameAgeMs > 2500;
        const isWeak = measuredKbps < cfg.failover.lowBitrateThresholdKbps;

        if (cfg.failover.forceBrb) {
          if (this.activeScene !== 'brb') {
            this.activeScene = 'brb';
            this.brbReason = 'Manual BRB override enabled';
            this.log('info', 'Switched output to BRB screen (Manual override)');
          }
        } else if (isStale || isWeak) {
          this.healthySinceMs = null;
          if (!this.lowBitrateSinceMs) this.lowBitrateSinceMs = now;
          const elapsedSec = (now - this.lowBitrateSinceMs) / 1000;

          if (elapsedSec >= cfg.failover.dropGraceSeconds && this.activeScene !== 'brb') {
            this.activeScene = 'brb';
            this.brbReason = isStale
              ? 'IRL signal lost — showing BRB screen'
              : `Weak network (${measuredKbps} kbps < ${cfg.failover.lowBitrateThresholdKbps} kbps)`;
            this.log('warn', `Auto-failover triggered -> ${this.brbReason}`);
          }

          // Check auto-stop on extended disconnect
          if (isStale) {
            if (!this.disconnectedSinceMs) this.disconnectedSinceMs = now;
            const disconnSec = (now - this.disconnectedSinceMs) / 1000;
            const anyChannelLive =
              (cfg.autoDetect.kick.enabled && cfg.autoDetect.kick.isLive) ||
              (cfg.autoDetect.youtube.enabled && cfg.autoDetect.youtube.isLive) ||
              (cfg.autoDetect.twitch.enabled && cfg.autoDetect.twitch.isLive);

            if (
              cfg.ingest.autoStopOnEnd &&
              !anyChannelLive &&
              disconnSec >= cfg.ingest.endGraceSeconds
            ) {
              void this.stop(`Ingest offline for ${cfg.ingest.endGraceSeconds}s (auto-sleep)`);
              return;
            }
          }
        } else {
          // Signal is healthy
          this.lowBitrateSinceMs = null;
          this.disconnectedSinceMs = null;
          if (!this.healthySinceMs) this.healthySinceMs = now;
          const healthySec = (now - this.healthySinceMs) / 1000;

          if (healthySec >= cfg.failover.recoverySeconds && this.activeScene !== 'live') {
            this.activeScene = 'live';
            this.brbReason = null;
            this.log('info', `IRL signal stabilized (${measuredKbps} kbps) — switched back to LIVE`);
          }
        }
      }

      this.history.push({
        ts: now,
        ingestKbps: this.ingestKbps,
        outputKbps: this.outputKbps || cfg.encoding.videoBitrateKbps,
        scene: this.activeScene,
      });
      if (this.history.length > 60) this.history.shift();

      this.emit('telemetry', this.getTelemetry());
    }, 1000);
  }
}
