import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Radio,
  RefreshCw,
  ShieldAlert,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import type { RelayMode, RelayTelemetry, ServerConfig, ServerInfo } from '../types';

interface OverviewTabProps {
  config: ServerConfig;
  telemetry: RelayTelemetry;
  serverInfo: ServerInfo | null;
  onStart: () => Promise<void>;
  onStop: () => Promise<void>;
  onModeChange: (mode: RelayMode) => Promise<void>;
  onForceBrb: (force: boolean) => Promise<void>;
  onSimulateThrottle: (kbps: number | null) => Promise<void>;
  onUpdateConfig: (next: ServerConfig) => Promise<void>;
  onPollChannels: () => Promise<void>;
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}

function formatTime(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function OverviewTab({
  config,
  telemetry,
  serverInfo,
  onModeChange,
  onForceBrb,
  onSimulateThrottle,
  onUpdateConfig,
  onPollChannels,
}: OverviewTabProps) {
  const [previewTick, setPreviewTick] = useState(Date.now());
  const [imgError, setImgError] = useState(false);
  const [audioUnmuted, setAudioUnmuted] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [isPollingChannels, setIsPollingChannels] = useState(false);

  // Browser / Phone live IRL ingest state
  const [browserStreaming, setBrowserStreaming] = useState(false);
  const [browserStatusText, setBrowserStatusText] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [kickInput, setKickInput] = useState(config.autoDetect.kick.identifier);
  const [ytInput, setYtInput] = useState(config.autoDetect.youtube.identifier);
  const [twitchInput, setTwitchInput] = useState(config.autoDetect.twitch.identifier);

  useEffect(() => {
    setKickInput(config.autoDetect.kick.identifier);
    setYtInput(config.autoDetect.youtube.identifier);
    setTwitchInput(config.autoDetect.twitch.identifier);
  }, [
    config.autoDetect.kick.identifier,
    config.autoDetect.youtube.identifier,
    config.autoDetect.twitch.identifier,
  ]);

  // Refresh live JPEG preview every 650ms while running
  useEffect(() => {
    if (telemetry.status !== 'running') return;
    const timer = setInterval(() => {
      setPreviewTick(Date.now());
      setImgError(false);
    }, 650);
    return () => clearInterval(timer);
  }, [telemetry.status]);

  // Cleanup browser ingest on unmount
  useEffect(() => {
    return () => {
      stopBrowserIngest();
    };
  }, []);

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // ignore
    }
  };

  const toggleAudioMonitor = () => {
    const next = !audioUnmuted;
    setAudioUnmuted(next);
    if (audioRef.current) {
      if (next) {
        audioRef.current.src = `/api/preview/audio.mp3?t=${Date.now()}`;
        void audioRef.current.play().catch(() => {});
      } else {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
    }
  };

  const startBrowserIngest = async () => {
    if (browserStreaming) {
      stopBrowserIngest();
      return;
    }

    setBrowserStatusText('Requesting camera/mic or creating fallback test feed...');
    let mediaStream: MediaStream | null = null;
    let usingSyntheticFeed = false;

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        audio: true,
      });
    } catch {
      // Fallback: synthetic live IRL canvas + gentle audio tone so users can test even without a webcam
      usingSyntheticFeed = true;
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      const ctx = canvas.getContext('2d');
      let frame = 0;

      const draw = () => {
        if (!ctx) return;
        frame++;
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // Moving horizon grid
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 2;
        const offset = (frame * 3) % 80;
        for (let x = offset; x < canvas.width; x += 80) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, canvas.height);
          ctx.stroke();
        }
        for (let y = 0; y < canvas.height; y += 80) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(canvas.width, y);
          ctx.stroke();
        }

        // Moving signal pulse ring
        const cx = 640 + Math.sin(frame * 0.04) * 260;
        const cy = 360 + Math.cos(frame * 0.03) * 110;
        ctx.fillStyle = '#2563eb';
        ctx.beginPath();
        ctx.arc(cx, cy, 44, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#f8fafc';
        ctx.font = '600 32px sans-serif';
        ctx.fillText('LIVE IRL CAMERA TEST FEED', 48, 72);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '500 22px monospace';
        ctx.fillText(new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC', 48, 114);
        ctx.fillText(`FRAME #${frame}`, 48, 672);

        animRef.current = requestAnimationFrame(draw);
      };
      draw();
      mediaStream = canvas.captureStream(30);
    }

    streamRef.current = mediaStream;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/ingest`);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    ws.onopen = () => {
      if (!mediaStream) return;
      const mimeTypes = [
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp8',
        'video/webm',
      ];
      const supportedMime = mimeTypes.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = new MediaRecorder(
        mediaStream,
        supportedMime
          ? { mimeType: supportedMime, videoBitsPerSecond: 2_500_000 }
          : { videoBitsPerSecond: 2_500_000 }
      );
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0 && ws.readyState === WebSocket.OPEN) {
          void ev.data.arrayBuffer().then((buf) => {
            if (ws.readyState === WebSocket.OPEN) ws.send(buf);
          });
        }
      };

      recorder.start(250);
      setBrowserStreaming(true);
      setBrowserStatusText(
        usingSyntheticFeed
          ? 'Streaming synthetic IRL test camera to server'
          : 'Streaming live camera & mic to cloud relay'
      );
    };

    ws.onerror = () => {
      setBrowserStatusText('WebSocket ingest connection error');
      stopBrowserIngest();
    };

    ws.onclose = () => {
      setBrowserStreaming(false);
    };
  };

  const stopBrowserIngest = () => {
    if (animRef.current) {
      cancelAnimationFrame(animRef.current);
      animRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setBrowserStreaming(false);
    setBrowserStatusText(null);
  };

  const saveChannelField = async (
    platform: 'kick' | 'youtube' | 'twitch',
    patch: Partial<ServerConfig['autoDetect']['kick']>
  ) => {
    await onUpdateConfig({
      ...config,
      autoDetect: {
        ...config.autoDetect,
        [platform]: {
          ...config.autoDetect[platform],
          ...patch,
        },
      },
    });
  };

  const handleManualPoll = async () => {
    setIsPollingChannels(true);
    try {
      await onPollChannels();
    } finally {
      setIsPollingChannels(false);
    }
  };

  // Build bitrate SVG polyline points
  const samples = telemetry.history;
  const maxKbps = Math.max(
    config.encoding.videoBitrateKbps + 1000,
    ...samples.map((s) => Math.max(s.ingestKbps, s.outputKbps)),
    1000
  );
  const svgW = 460;
  const svgH = 110;
  const thresholdY = svgH - (config.failover.lowBitrateThresholdKbps / maxKbps) * svgH;

  const ingestPoints = samples
    .map((s, idx) => {
      const x = samples.length > 1 ? (idx / (samples.length - 1)) * svgW : svgW;
      const y = svgH - Math.min(1, s.ingestKbps / maxKbps) * svgH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const outputPoints = samples
    .map((s, idx) => {
      const x = samples.length > 1 ? (idx / (samples.length - 1)) * svgW : svgW;
      const y = svgH - Math.min(1, s.outputKbps / maxKbps) * svgH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const sceneLabel =
    telemetry.activeScene === 'live'
      ? 'LIVE IRL FEED'
      : telemetry.activeScene === 'brb'
      ? 'BRB FAILOVER ACTIVE'
      : telemetry.activeScene === 'playlist'
      ? '24/7 PLAYLIST ACTIVE'
      : 'SERVER STANDBY';

  const sceneColor =
    telemetry.activeScene === 'live'
      ? 'text-emerald-400'
      : telemetry.activeScene === 'brb'
      ? 'text-amber-400'
      : telemetry.activeScene === 'playlist'
      ? 'text-blue-400'
      : 'text-slate-400';

  const previewSrc =
    telemetry.status === 'running'
      ? `/api/preview/live.jpg?t=${previewTick}`
      : '/src/assets/images/default_standby_slate_1797587659637.jpg';

  return (
    <div className="space-y-6">
      <audio ref={audioRef} className="hidden" />

      {/* 2-Column Hero Broadcast Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Live Broadcast Output Monitor */}
        <section className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-lg overflow-hidden flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-800">
            <div className="flex items-center gap-2.5 text-sm">
              {telemetry.status === 'running' && (
                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
              )}
              <span className={`font-semibold tracking-tight ${sceneColor}`}>{sceneLabel}</span>
              <span className="text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="text-xs text-slate-400 font-mono">
                {config.encoding.resolution} · {config.encoding.fps} fps ·{' '}
                {config.encoding.videoBitrateKbps} kbps CBR
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center p-0.5 bg-[#0b0f17] border border-slate-800 rounded-md">
                <button
                  type="button"
                  onClick={() => void onModeChange('irl_relay')}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    config.mode === 'irl_relay'
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  IRL Relay + BRB
                </button>
                <button
                  type="button"
                  onClick={() => void onModeChange('playlist_24_7')}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    config.mode === 'playlist_24_7'
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  24/7 Playlist
                </button>
              </div>

              <button
                type="button"
                onClick={toggleAudioMonitor}
                disabled={telemetry.status !== 'running'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-700 rounded-md text-slate-200 hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                {audioUnmuted ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                {audioUnmuted ? 'Mute' : 'Listen'}
              </button>
            </div>
          </div>

          {/* 16:9 Live FFmpeg Output Canvas */}
          <div className="relative aspect-video bg-black w-full overflow-hidden">
            {!imgError ? (
              <img
                src={previewSrc}
                alt="CloudRelay broadcast output monitor"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-slate-900 to-slate-950 flex flex-col items-center justify-center gap-2 text-slate-400">
                <Radio className="w-8 h-8 text-slate-500" />
                <span className="text-sm font-medium">{sceneLabel}</span>
              </div>
            )}

            {/* Measured bottom contrast scrim */}
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-4 py-3 flex items-end justify-between gap-4">
              <div className="text-xs text-slate-200">
                {telemetry.status === 'idle' ? (
                  <span>
                    Server in zero-CPU standby. Start relay or send IRL stream to wake automatically.
                  </span>
                ) : telemetry.brbReason ? (
                  <span className="text-amber-300 font-medium">{telemetry.brbReason}</span>
                ) : telemetry.activeScene === 'playlist' && telemetry.activePlaylistItemName ? (
                  <span>Now playing: {telemetry.activePlaylistItemName}</span>
                ) : (
                  <span>
                    Ingest: {telemetry.ingestSource.toUpperCase()} · {telemetry.ingestKbps} kbps
                  </span>
                )}
              </div>
              <div className="text-xs font-mono text-slate-300 whitespace-nowrap shrink-0">
                OUT {telemetry.outputKbps || (telemetry.status === 'running' ? config.encoding.videoBitrateKbps : 0)} kbps
              </div>
            </div>
          </div>

          {/* Real-Time Control & Network Cut Testing Strip */}
          <div className="p-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 mt-auto">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void startBrowserIngest()}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  browserStreaming
                    ? 'bg-red-600 hover:bg-red-700 text-white'
                    : 'bg-blue-600 hover:bg-blue-700 text-white'
                }`}
              >
                <Camera className="w-3.5 h-3.5" />
                {browserStreaming ? 'Stop Browser Camera' : 'Go Live from Browser'}
              </button>

              <button
                type="button"
                onClick={() => void onForceBrb(!config.failover.forceBrb)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  config.failover.forceBrb
                    ? 'bg-amber-600/20 border-amber-500/60 text-amber-300'
                    : 'border-slate-700 text-slate-300 hover:bg-slate-800'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                {config.failover.forceBrb ? 'Release Manual BRB' : 'Force BRB Screen'}
              </button>
            </div>

            {/* Network Cut / Low Bitrate Failover Test Controls */}
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-400 mr-1 whitespace-nowrap">Signal Test:</span>
              <button
                type="button"
                onClick={() => void onSimulateThrottle(null)}
                className={`px-2.5 py-1.5 text-xs rounded border transition-colors whitespace-nowrap ${
                  telemetry.simulatedThrottleKbps === null
                    ? 'bg-slate-800 border-slate-600 text-white'
                    : 'border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                Normal
              </button>
              <button
                type="button"
                onClick={() => void onSimulateThrottle(220)}
                className={`px-2.5 py-1.5 text-xs rounded border transition-colors whitespace-nowrap ${
                  telemetry.simulatedThrottleKbps === 220
                    ? 'bg-amber-600/20 border-amber-500/60 text-amber-300'
                    : 'border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                Weak 220k
              </button>
              <button
                type="button"
                onClick={() => void onSimulateThrottle(0)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded border transition-colors whitespace-nowrap ${
                  telemetry.simulatedThrottleKbps === 0
                    ? 'bg-red-600/20 border-red-500/60 text-red-300'
                    : 'border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <WifiOff className="w-3 h-3" />
                Cut 0k
              </button>
            </div>
          </div>

          {browserStatusText && (
            <div className="px-4 py-2 bg-[#0b0f17] border-t border-slate-800 text-xs text-slate-300">
              {browserStatusText}
            </div>
          )}
        </section>

        {/* Right: IRL Ingest, Auto-Detector & Bitrate Graph */}
        <section className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-lg flex flex-col divide-y divide-slate-800">
          {/* Ingest Endpoints */}
          <div className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">IRL Camera Ingest (SRT / Mobile)</h2>
              <span className="text-xs text-slate-400">IRL Pro · Larix · OBS</span>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 bg-[#0b0f17] border border-slate-800 rounded px-3 py-2">
                <div className="min-w-0">
                  <div className="text-xs text-slate-400">SRT Server URL (UDP {config.ingest.srtPort})</div>
                  <div className="text-xs font-mono text-slate-200 truncate">
                    {serverInfo?.srtIngestUrl || `srt://localhost:${config.ingest.srtPort}`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void copyValue(
                      'srt',
                      serverInfo?.srtIngestUrl || `srt://localhost:${config.ingest.srtPort}`
                    )
                  }
                  className="p-1.5 text-slate-400 hover:text-white shrink-0"
                  title="Copy SRT URL"
                >
                  {copiedField === 'srt' ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Kick / YouTube / Twitch Live Auto-Detector */}
          <div className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Channel Live Auto-Detector
                </h2>
                <p className="text-xs text-slate-400">
                  Detects when you go live & sleeps relay when stream ends
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleManualPoll()}
                disabled={isPollingChannels}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-700 rounded hover:bg-slate-800 text-slate-200 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isPollingChannels ? 'animate-spin' : ''}`} />
                Check Now
              </button>
            </div>

            <div className="space-y-2">
              {/* Kick Row */}
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={config.autoDetect.kick.enabled}
                  onChange={(e) => void saveChannelField('kick', { enabled: e.target.checked })}
                  className="rounded border-slate-700 bg-slate-900 text-blue-600"
                  aria-label="Enable Kick auto-detection"
                />
                <span className="w-16 text-xs font-medium text-slate-300 shrink-0">Kick</span>
                <input
                  type="text"
                  value={kickInput}
                  onChange={(e) => setKickInput(e.target.value)}
                  onBlur={() => void saveChannelField('kick', { identifier: kickInput.trim() })}
                  placeholder="channel slug"
                  className="flex-1 min-w-0 bg-[#0b0f17] border border-slate-800 rounded px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                />
                <span
                  className={`text-xs font-mono w-16 text-right shrink-0 ${
                    config.autoDetect.kick.isLive ? 'text-emerald-400 font-semibold' : 'text-slate-500'
                  }`}
                >
                  {config.autoDetect.kick.isLive ? 'LIVE' : 'Offline'}
                </span>
              </div>

              {/* YouTube Row */}
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={config.autoDetect.youtube.enabled}
                  onChange={(e) => void saveChannelField('youtube', { enabled: e.target.checked })}
                  className="rounded border-slate-700 bg-slate-900 text-blue-600"
                  aria-label="Enable YouTube auto-detection"
                />
                <span className="w-16 text-xs font-medium text-slate-300 shrink-0">YouTube</span>
                <input
                  type="text"
                  value={ytInput}
                  onChange={(e) => setYtInput(e.target.value)}
                  onBlur={() => void saveChannelField('youtube', { identifier: ytInput.trim() })}
                  placeholder="@handle or UC..."
                  className="flex-1 min-w-0 bg-[#0b0f17] border border-slate-800 rounded px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                />
                <span
                  className={`text-xs font-mono w-16 text-right shrink-0 ${
                    config.autoDetect.youtube.isLive ? 'text-emerald-400 font-semibold' : 'text-slate-500'
                  }`}
                >
                  {config.autoDetect.youtube.isLive ? 'LIVE' : 'Offline'}
                </span>
              </div>

              {/* Twitch Row */}
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={config.autoDetect.twitch.enabled}
                  onChange={(e) => void saveChannelField('twitch', { enabled: e.target.checked })}
                  className="rounded border-slate-700 bg-slate-900 text-blue-600"
                  aria-label="Enable Twitch auto-detection"
                />
                <span className="w-16 text-xs font-medium text-slate-300 shrink-0">Twitch</span>
                <input
                  type="text"
                  value={twitchInput}
                  onChange={(e) => setTwitchInput(e.target.value)}
                  onBlur={() => void saveChannelField('twitch', { identifier: twitchInput.trim() })}
                  placeholder="username"
                  className="flex-1 min-w-0 bg-[#0b0f17] border border-slate-800 rounded px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                />
                <span
                  className={`text-xs font-mono w-16 text-right shrink-0 ${
                    config.autoDetect.twitch.isLive ? 'text-emerald-400 font-semibold' : 'text-slate-500'
                  }`}
                >
                  {config.autoDetect.twitch.isLive ? 'LIVE' : 'Offline'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-400">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.autoDetect.autoStartOnChannelLive}
                  onChange={(e) =>
                    void onUpdateConfig({
                      ...config,
                      autoDetect: { ...config.autoDetect, autoStartOnChannelLive: e.target.checked },
                    })
                  }
                  className="rounded border-slate-700 bg-slate-900 text-blue-600"
                />
                Auto-wake when live
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.ingest.autoStopOnEnd}
                  onChange={(e) =>
                    void onUpdateConfig({
                      ...config,
                      ingest: { ...config.ingest, autoStopOnEnd: e.target.checked },
                    })
                  }
                  className="rounded border-slate-700 bg-slate-900 text-blue-600"
                />
                Sleep when stream ends
              </label>
            </div>
          </div>

          {/* Real-Time Bitrate Chart */}
          <div className="p-4 space-y-2 mt-auto">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-300">Bitrate Watchdog (60s)</span>
              <span className="font-mono text-slate-400">
                Threshold {config.failover.lowBitrateThresholdKbps} kbps · Drop {config.failover.dropGraceSeconds}s
              </span>
            </div>
            <div className="bg-[#0b0f17] border border-slate-800 rounded p-2">
              <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-24 overflow-visible">
                {/* Failover threshold dashed line */}
                <line
                  x1={0}
                  y1={thresholdY}
                  x2={svgW}
                  y2={thresholdY}
                  stroke="#d97706"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
                {samples.length > 1 && (
                  <>
                    <polyline
                      fill="none"
                      stroke="#3b82f6"
                      strokeWidth="2"
                      points={outputPoints}
                    />
                    <polyline
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="2"
                      points={ingestPoints}
                    />
                  </>
                )}
              </svg>
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 mt-1">
                <span>Ingest (Green): {telemetry.ingestKbps} kbps</span>
                <span>Output (Blue): {telemetry.outputKbps} kbps</span>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* 4-Column Telemetry Strip (Full-Width Row Below Hero) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-[#111827] border border-slate-800 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-800">
        <div className="p-4">
          <div className="text-xs text-slate-400">IRL Ingest Signal</div>
          <div className="mt-1 text-xl font-semibold font-mono text-white">
            {telemetry.ingestKbps} kbps
          </div>
          <div className="mt-0.5 text-xs text-slate-400">
            {telemetry.ingestConnected
              ? `Connected via ${telemetry.ingestSource.toUpperCase()}`
              : 'No active IRL source'}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-400">Broadcast Output</div>
          <div className="mt-1 text-xl font-semibold font-mono text-white">
            {telemetry.status === 'running'
              ? `${telemetry.outputKbps || config.encoding.videoBitrateKbps} kbps`
              : '0 kbps'}
          </div>
          <div className="mt-0.5 text-xs text-slate-400">
            {telemetry.activeDestinations} active destination(s)
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-400">Cloud Server Load</div>
          <div className="mt-1 text-xl font-semibold font-mono text-white">
            {telemetry.status === 'idle' ? '0.0%' : `${telemetry.cpuPercent}%`} · {telemetry.memoryMb} MB
          </div>
          <div className="mt-0.5 text-xs text-slate-400">
            {telemetry.ffmpegPid ? `Encoder PID ${telemetry.ffmpegPid}` : 'Laptop load: 0%'}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-400">Session Uptime</div>
          <div className="mt-1 text-xl font-semibold font-mono text-white">
            {formatDuration(telemetry.uptimeSeconds)}
          </div>
          <div className="mt-0.5 text-xs text-slate-400">
            Auto-check: {formatTime(config.autoDetect.kick.lastChecked || config.autoDetect.youtube.lastChecked)}
          </div>
        </div>
      </div>

      {/* Server Activity Log Table */}
      <section className="bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Relay Event Log</h2>
          <span className="text-xs text-slate-400 font-mono">{telemetry.logs.length} recent events</span>
        </div>
        <div className="max-h-56 overflow-y-auto divide-y divide-slate-800/70">
          {telemetry.logs.length === 0 ? (
            <div className="px-4 py-6 text-xs text-slate-500 text-center">
              No relay events recorded yet.
            </div>
          ) : (
            telemetry.logs.map((entry) => (
              <div
                key={entry.id}
                className="px-4 py-2 text-xs flex items-center gap-4 hover:bg-slate-800/30"
              >
                <span className="font-mono text-slate-500 shrink-0">
                  {new Date(entry.ts).toLocaleTimeString()}
                </span>
                <span
                  className={`font-mono w-12 shrink-0 ${
                    entry.level === 'error'
                      ? 'text-red-400'
                      : entry.level === 'warn'
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                  }`}
                >
                  {entry.level.toUpperCase()}
                </span>
                <span className="text-slate-200 truncate">{entry.message}</span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
