import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MediaAsset, ServerConfig } from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const MEDIA_INDEX_PATH = path.join(DATA_DIR, 'media.json');

export function ensureDataDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

export function getUploadsDir(): string {
  ensureDataDirs();
  return UPLOADS_DIR;
}

export function getDefaultConfig(): ServerConfig {
  return {
    ingest: {
      srtPort: Number(process.env.SRT_PORT || 9000),
      rtmpPort: Number(process.env.RTMP_PORT || 1935),
      streamKey: crypto.randomBytes(10).toString('hex'),
      autoStartOnIngest: true,
      autoStopOnEnd: true,
      endGraceSeconds: 45,
    },
    autoDetect: {
      enabled: true,
      pollIntervalSeconds: 20,
      autoStartOnChannelLive: true,
      autoStopOnChannelOffline: true,
      kick: {
        enabled: false,
        identifier: '',
        isLive: false,
        title: '',
        viewers: 0,
        lastChecked: null,
        lastLiveAt: null,
        error: null,
      },
      youtube: {
        enabled: false,
        identifier: '',
        isLive: false,
        title: '',
        viewers: 0,
        lastChecked: null,
        lastLiveAt: null,
        error: null,
      },
      twitch: {
        enabled: false,
        identifier: '',
        isLive: false,
        title: '',
        viewers: 0,
        lastChecked: null,
        lastLiveAt: null,
        error: null,
      },
    },
    failover: {
      lowBitrateThresholdKbps: 450,
      dropGraceSeconds: 4,
      recoverySeconds: 3,
      forceBrb: false,
    },
    encoding: {
      resolution: '1280x720',
      fps: 30,
      videoBitrateKbps: 4500,
      audioBitrateKbps: 128,
      preset: 'veryfast',
    },
    brb: {
      visualMode: 'default',
      visualAssetId: null,
      audioAssetId: null,
      audioLoop: true,
      audioVolume: 0.85,
      overlayText: 'BE RIGHT BACK — RECONNECTING IRL SIGNAL',
      showClock: true,
    },
    playlist: {
      loop: true,
      backgroundAudioAssetId: null,
      items: [],
    },
    destinations: [
      {
        id: 'yt-primary',
        platform: 'youtube',
        name: 'YouTube Live',
        rtmpUrl: 'rtmp://a.rtmp.youtube.com/live2',
        streamKey: '',
        enabled: false,
      },
      {
        id: 'kick-primary',
        platform: 'kick',
        name: 'Kick Channel',
        rtmpUrl: 'rtmps://fa723fc1b171.global-contribute.live-video.net/app',
        streamKey: '',
        enabled: false,
      },
      {
        id: 'twitch-primary',
        platform: 'twitch',
        name: 'Twitch Channel',
        rtmpUrl: 'rtmp://live.twitch.tv/app',
        streamKey: '',
        enabled: false,
      },
    ],
    mode: 'irl_relay',
  };
}

export function loadConfig(): ServerConfig {
  ensureDataDirs();
  const fallback = getDefaultConfig();
  if (!fs.existsSync(CONFIG_PATH)) {
    saveConfig(fallback);
    return fallback;
  }
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ServerConfig>;
    return {
      ...fallback,
      ...parsed,
      ingest: { ...fallback.ingest, ...(parsed.ingest || {}) },
      autoDetect: {
        ...fallback.autoDetect,
        ...(parsed.autoDetect || {}),
        kick: { ...fallback.autoDetect.kick, ...(parsed.autoDetect?.kick || {}) },
        youtube: { ...fallback.autoDetect.youtube, ...(parsed.autoDetect?.youtube || {}) },
        twitch: { ...fallback.autoDetect.twitch, ...(parsed.autoDetect?.twitch || {}) },
      },
      failover: { ...fallback.failover, ...(parsed.failover || {}) },
      encoding: { ...fallback.encoding, ...(parsed.encoding || {}) },
      brb: { ...fallback.brb, ...(parsed.brb || {}) },
      playlist: { ...fallback.playlist, ...(parsed.playlist || {}) },
      destinations: Array.isArray(parsed.destinations) && parsed.destinations.length > 0
        ? parsed.destinations
        : fallback.destinations,
    };
  } catch {
    saveConfig(fallback);
    return fallback;
  }
}

export function saveConfig(config: ServerConfig): ServerConfig {
  ensureDataDirs();
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
  return config;
}

export function loadMediaAssets(): MediaAsset[] {
  ensureDataDirs();
  if (!fs.existsSync(MEDIA_INDEX_PATH)) {
    fs.writeFileSync(MEDIA_INDEX_PATH, '[]', 'utf8');
    return [];
  }
  try {
    const raw = fs.readFileSync(MEDIA_INDEX_PATH, 'utf8');
    const list = JSON.parse(raw) as MediaAsset[];
    // Prune entries whose files no longer exist on disk
    const existing = list.filter((item) => fs.existsSync(path.join(UPLOADS_DIR, item.filename)));
    if (existing.length !== list.length) {
      fs.writeFileSync(MEDIA_INDEX_PATH, JSON.stringify(existing, null, 2), 'utf8');
    }
    return existing;
  } catch {
    return [];
  }
}

export function saveMediaAssets(assets: MediaAsset[]): void {
  ensureDataDirs();
  fs.writeFileSync(MEDIA_INDEX_PATH, JSON.stringify(assets, null, 2), 'utf8');
}

export function getMediaFilePath(assetId: string | null): string | null {
  if (!assetId) return null;
  const assets = loadMediaAssets();
  const found = assets.find((a) => a.id === assetId);
  if (!found) return null;
  const fullPath = path.join(UPLOADS_DIR, found.filename);
  return fs.existsSync(fullPath) ? fullPath : null;
}

export function getDefaultBrbImagePath(): string {
  const generated = path.resolve(
    process.cwd(),
    'src/assets/images/default_brb_backdrop_1797587659842.jpg'
  );
  return generated;
}
