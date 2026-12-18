import { useCallback, useEffect, useState } from 'react';
import BrbMediaTab from './components/BrbMediaTab';
import DeployTab from './components/DeployTab';
import DestinationsTab from './components/DestinationsTab';
import OverviewTab from './components/OverviewTab';
import PlaylistTab from './components/PlaylistTab';
import type { MediaAsset, RelayMode, RelayTelemetry, ServerConfig, ServerInfo } from './types';

type TabKey = 'overview' | 'brb' | 'playlist' | 'destinations' | 'deploy';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const [telemetry, setTelemetry] = useState<RelayTelemetry | null>(null);
  const [mediaAssets, setMediaAssets] = useState<MediaAsset[]>([]);
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const fetchInitialState = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        config: ServerConfig;
        telemetry: RelayTelemetry;
        mediaAssets: MediaAsset[];
        serverInfo: ServerInfo;
      };
      setConfig(data.config);
      setTelemetry(data.telemetry);
      setMediaAssets(data.mediaAssets);
      setServerInfo(data.serverInfo);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach CloudRelay backend');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchInitialState();
    const sse = new EventSource('/api/events');
    sse.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data) as {
          config: ServerConfig;
          telemetry: RelayTelemetry;
          mediaAssets: MediaAsset[];
        };
        setConfig(data.config);
        setTelemetry(data.telemetry);
        setMediaAssets(data.mediaAssets);
      } catch {
        // ignore malformed packet
      }
    };
    return () => {
      sse.close();
    };
  }, [fetchInitialState]);

  const handleStart = async () => {
    setBusyAction(true);
    try {
      await fetch('/api/relay/start', { method: 'POST' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleStop = async () => {
    setBusyAction(true);
    try {
      await fetch('/api/relay/stop', { method: 'POST' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleModeChange = async (mode: RelayMode) => {
    await fetch('/api/relay/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    });
  };

  const handleForceBrb = async (forceBrb: boolean) => {
    await fetch('/api/relay/force-brb', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ forceBrb }),
    });
  };

  const handleSimulateThrottle = async (kbps: number | null) => {
    await fetch('/api/relay/simulate-throttle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kbps }),
    });
  };

  const handleUpdateConfig = async (next: ServerConfig) => {
    const res = await fetch('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    if (res.ok) {
      const json = (await res.json()) as { config: ServerConfig };
      setConfig(json.config);
    }
  };

  const handlePollChannels = async () => {
    await fetch('/api/detect/poll', { method: 'POST' });
  };

  const handleUploadFiles = async (files: FileList) => {
    const form = new FormData();
    Array.from(files).forEach((f) => form.append('files', f));
    const res = await fetch('/api/media/upload', {
      method: 'POST',
      body: form,
    });
    if (res.ok) {
      const json = (await res.json()) as { mediaAssets: MediaAsset[] };
      setMediaAssets(json.mediaAssets);
    }
  };

  const handleDeleteAsset = async (id: string) => {
    const res = await fetch(`/api/media/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) {
      const json = (await res.json()) as { mediaAssets: MediaAsset[]; config: ServerConfig };
      setMediaAssets(json.mediaAssets);
      setConfig(json.config);
    }
  };

  const handleStartPlaylist = async () => {
    await handleModeChange('playlist_24_7');
    if (telemetry?.status !== 'running') {
      await handleStart();
    }
    setActiveTab('overview');
  };

  const isRunning = telemetry?.status === 'running' || telemetry?.status === 'starting';

  return (
    <div className="min-h-screen bg-[#0b0f17] text-slate-100 flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="border-b border-slate-800 bg-[#0b0f17] sticky top-0 z-30">
        <div className="max-w-[1380px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Wordmark */}
          <a
            href="#overview"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('overview');
            }}
            className="text-lg font-semibold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            CloudRelay
          </a>

          {/* Zone 2: 5 Single-Line Navigation Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {(
              [
                ['overview', 'Overview'],
                ['brb', 'BRB & Media'],
                ['playlist', '24/7 Playlist'],
                ['destinations', 'Destinations'],
                ['deploy', 'Cloud Deploy'],
              ] as [TabKey, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === key
                    ? 'border-blue-500 text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              disabled={busyAction || loading}
              onClick={() => void (isRunning ? handleStop() : handleStart())}
              className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                isRunning
                  ? 'bg-red-600 hover:bg-red-700 text-white'
                  : 'bg-blue-600 hover:bg-blue-700 text-white'
              } disabled:opacity-50`}
            >
              {isRunning ? 'Stop Relay' : 'Start Relay'}
            </button>
          </div>
        </div>

        {/* Mobile Tab Selector */}
        <div className="md:hidden border-t border-slate-800 px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs">
          {(
            [
              ['overview', 'Overview'],
              ['brb', 'BRB & Media'],
              ['playlist', '24/7 Playlist'],
              ['destinations', 'Destinations'],
              ['deploy', 'Cloud Deploy'],
            ] as [TabKey, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`py-1 whitespace-nowrap shrink-0 ${
                activeTab === key ? 'text-white font-semibold' : 'text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Content Viewport */}
      <main className="flex-1 max-w-[1380px] w-full mx-auto px-6 py-6">
        {loading ? (
          <div className="space-y-4">
            <div className="h-10 bg-slate-900 border border-slate-800 rounded animate-pulse" />
            <div className="h-80 bg-slate-900 border border-slate-800 rounded animate-pulse" />
          </div>
        ) : errorMsg || !config || !telemetry ? (
          <div className="bg-[#111827] border border-slate-800 rounded-lg p-8 text-center space-y-3">
            <p className="text-sm font-medium text-red-400">
              {errorMsg || 'Failed to load server state'}
            </p>
            <button
              type="button"
              onClick={() => void fetchInitialState()}
              className="px-4 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md"
            >
              Retry Connection
            </button>
          </div>
        ) : (
          <>
            {activeTab === 'overview' && (
              <OverviewTab
                config={config}
                telemetry={telemetry}
                serverInfo={serverInfo}
                onStart={handleStart}
                onStop={handleStop}
                onModeChange={handleModeChange}
                onForceBrb={handleForceBrb}
                onSimulateThrottle={handleSimulateThrottle}
                onUpdateConfig={handleUpdateConfig}
                onPollChannels={handlePollChannels}
              />
            )}
            {activeTab === 'brb' && (
              <BrbMediaTab
                config={config}
                mediaAssets={mediaAssets}
                onUploadFiles={handleUploadFiles}
                onDeleteAsset={handleDeleteAsset}
                onUpdateConfig={handleUpdateConfig}
              />
            )}
            {activeTab === 'playlist' && (
              <PlaylistTab
                config={config}
                telemetry={telemetry}
                mediaAssets={mediaAssets}
                onUploadFiles={handleUploadFiles}
                onUpdateConfig={handleUpdateConfig}
                onStartPlaylist={handleStartPlaylist}
              />
            )}
            {activeTab === 'destinations' && (
              <DestinationsTab config={config} onUpdateConfig={handleUpdateConfig} />
            )}
            {activeTab === 'deploy' && <DeployTab serverInfo={serverInfo} />}
          </>
        )}
      </main>
    </div>
  );
}
