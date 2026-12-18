export type RelayMode = 'irl_relay' | 'playlist_24_7';
export type RelayStatus = 'idle' | 'starting' | 'running' | 'stopping' | 'error';
export type ActiveScene = 'offline' | 'live' | 'brb' | 'playlist';
export type IngestSourceType = 'none' | 'srt' | 'browser' | 'rtmp';
export type PlatformType = 'youtube' | 'kick' | 'twitch' | 'custom';

export interface WatchedChannelConfig {
  enabled: boolean;
  identifier: string;
  isLive: boolean;
  title: string;
  viewers: number;
  lastChecked: string | null;
  lastLiveAt: string | null;
  error: string | null;
}

export interface DestinationConfig {
  id: string;
  platform: PlatformType;
  name: string;
  rtmpUrl: string;
  streamKey: string;
  enabled: boolean;
}

export interface MediaAsset {
  id: string;
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'video' | 'audio';
  uploadedAt: string;
}

export interface PlaylistItem {
  id: string;
  assetId: string;
  filename: string;
  originalName: string;
  kind: 'video' | 'image';
  imageDurationSec: number;
  order: number;
}

export interface ServerConfig {
  ingest: {
    srtPort: number;
    rtmpPort: number;
    streamKey: string;
    autoStartOnIngest: boolean;
    autoStopOnEnd: boolean;
    endGraceSeconds: number;
  };
  autoDetect: {
    enabled: boolean;
    pollIntervalSeconds: number;
    autoStartOnChannelLive: boolean;
    autoStopOnChannelOffline: boolean;
    kick: WatchedChannelConfig;
    youtube: WatchedChannelConfig;
    twitch: WatchedChannelConfig;
  };
  failover: {
    lowBitrateThresholdKbps: number;
    dropGraceSeconds: number;
    recoverySeconds: number;
    forceBrb: boolean;
  };
  encoding: {
    resolution: '1920x1080' | '1280x720' | '854x480';
    fps: 30 | 60;
    videoBitrateKbps: number;
    audioBitrateKbps: number;
    preset: 'ultrafast' | 'superfast' | 'veryfast';
  };
  brb: {
    visualMode: 'default' | 'asset';
    visualAssetId: string | null;
    audioAssetId: string | null;
    audioLoop: boolean;
    audioVolume: number;
    overlayText: string;
    showClock: boolean;
  };
  playlist: {
    loop: boolean;
    backgroundAudioAssetId: string | null;
    items: PlaylistItem[];
  };
  destinations: DestinationConfig[];
  mode: RelayMode;
}

export interface BitrateSample {
  ts: number;
  ingestKbps: number;
  outputKbps: number;
  scene: ActiveScene;
}

export interface RelayEventLog {
  id: string;
  ts: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface RelayTelemetry {
  status: RelayStatus;
  mode: RelayMode;
  activeScene: ActiveScene;
  ingestSource: IngestSourceType;
  ingestConnected: boolean;
  ingestKbps: number;
  simulatedThrottleKbps: number | null;
  outputKbps: number;
  uptimeSeconds: number;
  brbReason: string | null;
  activePlaylistIndex: number;
  activePlaylistItemName: string | null;
  cpuPercent: number;
  memoryMb: number;
  ffmpegPid: number | null;
  activeDestinations: number;
  history: BitrateSample[];
  logs: RelayEventLog[];
}

export interface ServerInfo {
  hostname: string;
  appUrl: string;
  srtIngestUrl: string;
  rtmpIngestUrl: string;
  platform: string;
  cpus: number;
  totalMemMb: number;
}
