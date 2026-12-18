import { ArrowDown, ArrowUp, Play, Plus, Trash2, Upload } from 'lucide-react';
import { useState, type ChangeEvent } from 'react';
import type { MediaAsset, PlaylistItem, RelayTelemetry, ServerConfig } from '../types';

interface PlaylistTabProps {
  config: ServerConfig;
  telemetry: RelayTelemetry;
  mediaAssets: MediaAsset[];
  onUploadFiles: (files: FileList) => Promise<void>;
  onUpdateConfig: (next: ServerConfig) => Promise<void>;
  onStartPlaylist: () => Promise<void>;
}

export default function PlaylistTab({
  config,
  telemetry,
  mediaAssets,
  onUploadFiles,
  onUpdateConfig,
  onStartPlaylist,
}: PlaylistTabProps) {
  const [uploading, setUploading] = useState(false);

  const playableAssets = mediaAssets.filter((a) => a.kind === 'video' || a.kind === 'image');
  const audioAssets = mediaAssets.filter((a) => a.kind === 'audio');
  const items = [...config.playlist.items].sort((a, b) => a.order - b.order);

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      await onUploadFiles(files);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const addToPlaylist = async (asset: MediaAsset) => {
    if (asset.kind === 'audio') return;
    const nextItem: PlaylistItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      assetId: asset.id,
      filename: asset.filename,
      originalName: asset.originalName,
      kind: asset.kind,
      imageDurationSec: 15,
      order: items.length,
    };
    await onUpdateConfig({
      ...config,
      playlist: {
        ...config.playlist,
        items: [...items, nextItem],
      },
    });
  };

  const moveItem = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= items.length) return;
    const copy = [...items];
    const [removed] = copy.splice(idx, 1);
    copy.splice(target, 0, removed);
    const reordered = copy.map((it, i) => ({ ...it, order: i }));
    await onUpdateConfig({
      ...config,
      playlist: { ...config.playlist, items: reordered },
    });
  };

  const removeItem = async (id: string) => {
    const remaining = items.filter((it) => it.id !== id).map((it, i) => ({ ...it, order: i }));
    await onUpdateConfig({
      ...config,
      playlist: { ...config.playlist, items: remaining },
    });
  };

  const updateDuration = async (id: string, sec: number) => {
    const updated = items.map((it) =>
      it.id === id ? { ...it, imageDurationSec: Math.max(3, sec || 15) } : it
    );
    await onUpdateConfig({
      ...config,
      playlist: { ...config.playlist, items: updated },
    });
  };

  return (
    <div className="space-y-6">
      {/* Header action bar */}
      <div className="bg-[#111827] border border-slate-800 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-white">
            Automated 24/7 Local Media Playlist
          </h2>
          <p className="text-xs text-slate-400">
            Streams uploaded videos &amp; slideshows continuously to YouTube, Kick, or Twitch with zero laptop load.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-slate-700 rounded-md text-slate-200 hover:bg-slate-800 cursor-pointer whitespace-nowrap">
            <Upload className="w-3.5 h-3.5" />
            {uploading ? 'Uploading...' : 'Upload Videos / Photos'}
            <input
              type="file"
              multiple
              accept="video/*,image/*,audio/*"
              onChange={(e) => void handleUpload(e)}
              className="hidden"
            />
          </label>

          <button
            type="button"
            onClick={() => void onStartPlaylist()}
            disabled={items.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white rounded-md transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            {telemetry.status === 'running' && config.mode === 'playlist_24_7'
              ? '24/7 Playlist Running'
              : 'Launch 24/7 Broadcast'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Active Playlist Queue */}
        <section className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm font-semibold text-white">
              Broadcast Queue ({items.length})
            </span>

            <div className="flex items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.playlist.loop}
                  onChange={(e) =>
                    void onUpdateConfig({
                      ...config,
                      playlist: { ...config.playlist, loop: e.target.checked },
                    })
                  }
                  className="rounded border-slate-700 bg-slate-900 text-blue-600"
                />
                Loop 24/7 Forever
              </label>

              <select
                value={config.playlist.backgroundAudioAssetId || ''}
                onChange={(e) =>
                  void onUpdateConfig({
                    ...config,
                    playlist: {
                      ...config.playlist,
                      backgroundAudioAssetId: e.target.value || null,
                    },
                  })
                }
                className="bg-[#0b0f17] border border-slate-800 rounded px-2.5 py-1 text-xs text-slate-200 max-w-[200px]"
              >
                <option value="">Use Video Native Audio</option>
                {audioAssets.map((a) => (
                  <option key={a.id} value={a.id}>
                    BG Music: {a.originalName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {items.length === 0 ? (
            <div className="px-4 py-12 text-center space-y-2">
              <p className="text-sm text-slate-300">Playlist queue is empty</p>
              <p className="text-xs text-slate-500">
                Add videos or photos from the library on the right to build your 24/7 stream rotation.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-800">
              {items.map((item, idx) => {
                const isActive =
                  telemetry.status === 'running' &&
                  config.mode === 'playlist_24_7' &&
                  telemetry.activePlaylistIndex === idx;
                return (
                  <div
                    key={item.id}
                    className={`px-4 py-2.5 flex items-center justify-between gap-3 ${
                      isActive ? 'bg-blue-950/30' : 'hover:bg-slate-800/30'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-xs font-mono text-slate-500 w-5 shrink-0">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-white truncate">
                          {item.originalName}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          {item.kind.toUpperCase()}
                          {isActive ? ' · PLAYING NOW' : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.kind === 'image' && (
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={3}
                            max={3600}
                            value={item.imageDurationSec}
                            onChange={(e) => void updateDuration(item.id, Number(e.target.value))}
                            className="w-14 bg-[#0b0f17] border border-slate-800 rounded px-2 py-1 text-xs font-mono text-white"
                          />
                          <span className="text-xs text-slate-500">s</span>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => void moveItem(idx, -1)}
                        disabled={idx === 0}
                        className="p-1 text-slate-400 hover:text-white disabled:opacity-30"
                        title="Move up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void moveItem(idx, 1)}
                        disabled={idx === items.length - 1}
                        className="p-1 text-slate-400 hover:text-white disabled:opacity-30"
                        title="Move down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeItem(item.id)}
                        className="p-1 text-slate-400 hover:text-red-400"
                        title="Remove from queue"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Available Local Media to Add */}
        <section className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Available Media</h3>
            <span className="text-xs text-slate-400">{playableAssets.length} ready</span>
          </div>

          {playableAssets.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-500">
              Upload MP4/MKV videos or PNG/JPG slides first.
            </div>
          ) : (
            <div className="divide-y divide-slate-800 max-h-96 overflow-y-auto">
              {playableAssets.map((asset) => (
                <div
                  key={asset.id}
                  className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-800/30"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-200 truncate">
                      {asset.originalName}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {asset.kind.toUpperCase()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void addToPlaylist(asset)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-700 rounded text-slate-200 hover:bg-slate-800 shrink-0"
                  >
                    <Plus className="w-3 h-3" />
                    Add
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
