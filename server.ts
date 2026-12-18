import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';
import { WebSocketServer } from 'ws';
import { ChannelDetector } from './server/channelDetector.ts';
import { RelayEngine } from './server/relayEngine.ts';
import {
  getDefaultBrbImagePath,
  getUploadsDir,
  loadConfig,
  loadMediaAssets,
  saveConfig,
  saveMediaAssets,
} from './server/storage.ts';
import type { MediaAsset, ServerConfig } from './server/types.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

let currentConfig: ServerConfig = loadConfig();
const relay = new RelayEngine(() => currentConfig);

const detector = new ChannelDetector({
  getConfig: () => currentConfig,
  updateConfig: (next) => {
    currentConfig = saveConfig(next);
    broadcastState();
  },
  onChannelStateChange: (anyLive, summary) => {
    const cfg = currentConfig;
    const telemetry = relay.getTelemetry();
    if (anyLive && cfg.autoDetect.autoStartOnChannelLive && telemetry.status === 'idle') {
      void relay.start(`Auto-detected live channel (${summary})`);
    } else if (
      !anyLive &&
      cfg.autoDetect.autoStopOnChannelOffline &&
      telemetry.status === 'running' &&
      !telemetry.ingestConnected &&
      cfg.mode === 'irl_relay'
    ) {
      void relay.stop('All watched channels went offline (auto-sleep)');
    }
  },
  onLog: (level, msg) => relay.log(level, msg),
});

detector.start();

const app = express();
app.use(express.json({ limit: '5mb' }));

// SSE subscribers
const sseClients = new Set<express.Response>();

function broadcastState(): void {
  const payload = JSON.stringify({
    config: currentConfig,
    telemetry: relay.getTelemetry(),
    mediaAssets: loadMediaAssets(),
  });
  for (const res of sseClients) {
    try {
      res.write(`data: ${payload}\n\n`);
    } catch {
      sseClients.delete(res);
    }
  }
}

relay.on('telemetry', () => {
  broadcastState();
});

// Media uploads configuration
const uploadsDir = getUploadsDir();
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.bin';
    const safeBase = path
      .basename(file.originalname, ext)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 40);
    cb(null, `${Date.now()}-${safeBase}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 * 1024 }, // up to 500MB local media files
});

function inferAssetKind(mime: string, filename: string): MediaAsset['kind'] {
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(filename)) {
    return 'image';
  }
  if (mime.startsWith('audio/') || /\.(mp3|wav|ogg|aac|m4a|flac)$/i.test(filename)) {
    return 'audio';
  }
  return 'video';
}

function getServerInfo(req: express.Request) {
  const hostHeader = req.get('host') || `localhost:${PORT}`;
  const hostname = hostHeader.split(':')[0];
  return {
    hostname,
    appUrl: process.env.APP_URL || `${req.protocol}://${hostHeader}`,
    srtIngestUrl: `srt://${hostname}:${currentConfig.ingest.srtPort}?streamid=publish:${currentConfig.ingest.streamKey}`,
    rtmpIngestUrl: `rtmp://${hostname}:${currentConfig.ingest.rtmpPort}/live/${currentConfig.ingest.streamKey}`,
    platform: `${os.platform()} ${os.arch()}`,
    cpus: os.cpus().length,
    totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
  };
}

// API Routes
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, status: relay.getTelemetry().status });
});

app.get('/api/state', (req, res) => {
  res.json({
    config: currentConfig,
    telemetry: relay.getTelemetry(),
    mediaAssets: loadMediaAssets(),
    serverInfo: getServerInfo(req),
  });
});

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  sseClients.add(res);
  res.write(
    `data: ${JSON.stringify({
      config: currentConfig,
      telemetry: relay.getTelemetry(),
      mediaAssets: loadMediaAssets(),
    })}\n\n`
  );

  req.on('close', () => {
    sseClients.delete(res);
  });
});

app.get('/api/preview/live.jpg', (_req, res) => {
  const frame = relay.getLatestPreviewJpeg();
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (frame) {
    res.setHeader('Content-Type', 'image/jpeg');
    res.send(frame);
    return;
  }

  // Fallback to standby or default BRB image when idle
  const standbyImg = path.resolve(
    process.cwd(),
    'src/assets/images/default_standby_slate_1797587659637.jpg'
  );
  const brbImg = getDefaultBrbImagePath();
  const target = relay.getTelemetry().status === 'idle' ? standbyImg : brbImg;
  if (fs.existsSync(target)) {
    res.setHeader('Content-Type', 'image/jpeg');
    res.sendFile(target);
    return;
  }
  res.status(204).end();
});

app.get('/api/preview/audio.mp3', (req, res) => {
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Connection', 'keep-alive');
  const unsub = relay.addAudioSubscriber((chunk) => {
    if (!res.writableEnded) {
      res.write(chunk);
    }
  });
  req.on('close', unsub);
});

app.post('/api/relay/start', async (_req, res) => {
  await relay.start('Manual start from dashboard');
  res.json({ ok: true, telemetry: relay.getTelemetry() });
});

app.post('/api/relay/stop', async (_req, res) => {
  await relay.stop('Manual stop from dashboard');
  res.json({ ok: true, telemetry: relay.getTelemetry() });
});

app.post('/api/relay/mode', async (req, res) => {
  const mode = req.body?.mode === 'playlist_24_7' ? 'playlist_24_7' : 'irl_relay';
  const wasRunning = relay.getTelemetry().status === 'running';
  currentConfig = saveConfig({ ...currentConfig, mode });
  if (wasRunning) {
    await relay.reloadConfig(true);
  }
  broadcastState();
  res.json({ ok: true, config: currentConfig });
});

app.post('/api/relay/force-brb', async (req, res) => {
  const forceBrb = Boolean(req.body?.forceBrb);
  currentConfig = saveConfig({
    ...currentConfig,
    failover: { ...currentConfig.failover, forceBrb },
  });
  relay.log('info', forceBrb ? 'Manual BRB screen enabled' : 'Manual BRB override cleared');
  broadcastState();
  res.json({ ok: true, config: currentConfig });
});

app.post('/api/relay/simulate-throttle', (req, res) => {
  const raw = req.body?.kbps;
  const kbps = raw === null || raw === undefined || raw === '' ? null : Number(raw);
  relay.setSimulatedThrottle(kbps !== null && Number.isFinite(kbps) ? Math.max(0, kbps) : null);
  res.json({ ok: true, telemetry: relay.getTelemetry() });
});

app.put('/api/config', async (req, res) => {
  const incoming = req.body as Partial<ServerConfig>;
  const prev = currentConfig;

  const next: ServerConfig = {
    ...prev,
    ...incoming,
    ingest: { ...prev.ingest, ...(incoming.ingest || {}) },
    autoDetect: {
      ...prev.autoDetect,
      ...(incoming.autoDetect || {}),
      kick: { ...prev.autoDetect.kick, ...(incoming.autoDetect?.kick || {}) },
      youtube: { ...prev.autoDetect.youtube, ...(incoming.autoDetect?.youtube || {}) },
      twitch: { ...prev.autoDetect.twitch, ...(incoming.autoDetect?.twitch || {}) },
    },
    failover: { ...prev.failover, ...(incoming.failover || {}) },
    encoding: { ...prev.encoding, ...(incoming.encoding || {}) },
    brb: { ...prev.brb, ...(incoming.brb || {}) },
    playlist: { ...prev.playlist, ...(incoming.playlist || {}) },
    destinations: Array.isArray(incoming.destinations) ? incoming.destinations : prev.destinations,
  };

  currentConfig = saveConfig(next);

  const encodingChanged =
    JSON.stringify(prev.encoding) !== JSON.stringify(next.encoding) ||
    JSON.stringify(prev.destinations) !== JSON.stringify(next.destinations) ||
    prev.mode !== next.mode;

  const pollChanged =
    prev.autoDetect.pollIntervalSeconds !== next.autoDetect.pollIntervalSeconds ||
    prev.autoDetect.enabled !== next.autoDetect.enabled;

  if (pollChanged) {
    detector.restart();
  }

  await relay.reloadConfig(encodingChanged);
  broadcastState();
  res.json({ ok: true, config: currentConfig });
});

app.post('/api/detect/poll', async (_req, res) => {
  const result = await detector.pollNow();
  broadcastState();
  res.json({ ok: true, autoDetect: result });
});

app.post('/api/media/upload', upload.array('files', 20), (req, res) => {
  const files = (req.files as Express.Multer.File[]) || [];
  const existing = loadMediaAssets();
  const added: MediaAsset[] = files.map((file) => ({
    id: crypto.randomBytes(6).toString('hex'),
    filename: file.filename,
    originalName: file.originalname,
    mimeType: file.mimetype,
    sizeBytes: file.size,
    kind: inferAssetKind(file.mimetype, file.originalname),
    uploadedAt: new Date().toISOString(),
  }));

  const merged = [...added, ...existing];
  saveMediaAssets(merged);
  relay.log('info', `Uploaded ${added.length} media file(s) to cloud storage`);
  broadcastState();
  res.json({ ok: true, added, mediaAssets: merged });
});

app.get('/api/media/file/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const fullPath = path.join(uploadsDir, safeName);
  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  res.sendFile(fullPath);
});

app.delete('/api/media/:id', async (req, res) => {
  const id = req.params.id;
  const assets = loadMediaAssets();
  const target = assets.find((a) => a.id === id);
  if (!target) {
    res.status(404).json({ error: 'Media asset not found' });
    return;
  }

  const fullPath = path.join(uploadsDir, target.filename);
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }

  const remaining = assets.filter((a) => a.id !== id);
  saveMediaAssets(remaining);

  // Clean references in config
  const nextCfg: ServerConfig = {
    ...currentConfig,
    brb: {
      ...currentConfig.brb,
      visualAssetId: currentConfig.brb.visualAssetId === id ? null : currentConfig.brb.visualAssetId,
      visualMode: currentConfig.brb.visualAssetId === id ? 'default' : currentConfig.brb.visualMode,
      audioAssetId: currentConfig.brb.audioAssetId === id ? null : currentConfig.brb.audioAssetId,
    },
    playlist: {
      ...currentConfig.playlist,
      backgroundAudioAssetId:
        currentConfig.playlist.backgroundAudioAssetId === id
          ? null
          : currentConfig.playlist.backgroundAudioAssetId,
      items: currentConfig.playlist.items.filter((item) => item.assetId !== id),
    },
  };
  currentConfig = saveConfig(nextCfg);
  await relay.reloadConfig(false);
  broadcastState();
  res.json({ ok: true, mediaAssets: remaining, config: currentConfig });
});

async function bootstrap() {
  const httpServer = http.createServer(app);

  // WebSocket server for Browser/Phone IRL Live Ingest (/ws/ingest)
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/ingest' });
  wss.on('connection', async (ws) => {
    await relay.openBrowserIngestStream();

    ws.on('message', (data, isBinary) => {
      if (isBinary && Buffer.isBuffer(data)) {
        relay.pushBrowserIngestChunk(data);
      } else if (Array.isArray(data)) {
        relay.pushBrowserIngestChunk(Buffer.concat(data));
      } else if (data instanceof ArrayBuffer) {
        relay.pushBrowserIngestChunk(Buffer.from(data));
      }
    });

    ws.on('close', () => {
      relay.closeBrowserIngestStream();
    });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`CloudRelay Studio listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = async () => {
    detector.stop();
    await relay.stop('Server shutting down');
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void bootstrap();
