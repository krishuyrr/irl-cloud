import { useState, type ChangeEvent } from 'react';
import { Check, Image, Music, Trash2, Upload, Video } from 'lucide-react';
import type { MediaAsset, ServerConfig } from '../types';

interface BrbMediaTabProps {
  config: ServerConfig;
  mediaAssets: MediaAsset[];
  onUploadFiles: (files: FileList) => Promise<void>;
  onDeleteAsset: (id: string) => Promise<void>;
  onUpdateConfig: (next: ServerConfig) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function BrbMediaTab({
  config,
  mediaAssets,
  onUploadFiles,
  onDeleteAsset,
  onUpdateConfig,
}: BrbMediaTabProps) {
  const [uploading, setUploading] = useState(false);
  const [overlayText, setOverlayText] = useState(config.brb.overlayText);
  const [thresholdKbps, setThresholdKbps] = useState(config.failover.lowBitrateThresholdKbps);
  const [dropGrace, setDropGrace] = useState(config.failover.dropGraceSeconds);
  const [recoverySec, setRecoverySec] = useState(config.failover.recoverySeconds);
  const [savedNotice, setSavedNotice] = useState(false);

  const visualAssets = mediaAssets.filter((a) => a.kind === 'image' || a.kind === 'video');
  const audioAssets = mediaAssets.filter((a) => a.kind === 'audio');

  const selectedVisual = mediaAssets.find((a) => a.id === config.brb.visualAssetId) || null;
  const selectedAudio = mediaAssets.find((a) => a.id === config.brb.audioAssetId) || null;

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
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

  const handleSaveSettings = async () => {
    await onUpdateConfig({
      ...config,
      brb: {
        ...config.brb,
        overlayText: overlayText.trim(),
      },
      failover: {
        ...config.failover,
        lowBitrateThresholdKbps: Math.max(50, Number(thresholdKbps) || 450),
        dropGraceSeconds: Math.max(1, Number(dropGrace) || 4),
        recoverySeconds: Math.max(1, Number(recoverySec) || 3),
      },
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Active BRB Preview & Threshold Settings */}
        <section className="lg:col-span-6 bg-[#111827] border border-slate-800 rounded-lg overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Active BRB Screen Preview</h2>
            <span className="text-xs text-slate-400">
              {config.brb.visualMode === 'default' || !selectedVisual
                ? 'Default Studio Slate'
                : selectedVisual.originalName}
            </span>
          </div>

          <div className="relative aspect-video bg-black overflow-hidden">
            {config.brb.visualMode === 'asset' && selectedVisual ? (
              selectedVisual.kind === 'video' ? (
                <video
                  src={`/api/media/file/${encodeURIComponent(selectedVisual.filename)}`}
                  autoPlay
                  loop
                  muted
                  playsInline
                  className="w-full h-full object-contain bg-black"
                />
              ) : (
                <img
                  src={`/api/media/file/${encodeURIComponent(selectedVisual.filename)}`}
                  alt={selectedVisual.originalName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain bg-black"
                />
              )
            ) : (
              <img
                src="/src/assets/images/default_brb_backdrop_1797587659842.jpg"
                alt="Default BRB backdrop"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            )}

            {overlayText.trim() && (
              <div className="absolute inset-x-0 bottom-0 bg-black/75 px-4 py-3 text-sm font-medium text-white">
                {overlayText}
              </div>
            )}
          </div>

          <div className="p-4 space-y-4 border-t border-slate-800 mt-auto">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                BRB Banner Text
              </label>
              <input
                type="text"
                value={overlayText}
                onChange={(e) => setOverlayText(e.target.value)}
                placeholder="Leave blank for clean photo/video without text"
                className="w-full bg-[#0b0f17] border border-slate-800 rounded px-3 py-2 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Min Bitrate (kbps)
                </label>
                <input
                  type="number"
                  min={50}
                  max={5000}
                  value={thresholdKbps}
                  onChange={(e) => setThresholdKbps(Number(e.target.value))}
                  className="w-full bg-[#0b0f17] border border-slate-800 rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Drop Grace (sec)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={dropGrace}
                  onChange={(e) => setDropGrace(Number(e.target.value))}
                  className="w-full bg-[#0b0f17] border border-slate-800 rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Recovery (sec)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={recoverySec}
                  onChange={(e) => setRecoverySec(Number(e.target.value))}
                  className="w-full bg-[#0b0f17] border border-slate-800 rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-xs text-slate-400">
                Hot-reloads without disconnecting viewers
              </span>
              <button
                type="button"
                onClick={() => void handleSaveSettings()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md transition-colors whitespace-nowrap"
              >
                {savedNotice && <Check className="w-3.5 h-3.5" />}
                {savedNotice ? 'Applied Live' : 'Apply BRB Settings'}
              </button>
            </div>
          </div>
        </section>

        {/* Right: BRB Audio Mixer & Media Upload */}
        <section className="lg:col-span-6 bg-[#111827] border border-slate-800 rounded-lg p-4 flex flex-col space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Upload Photos, Videos &amp; Audio</h2>
              <p className="text-xs text-slate-400">
                Stored on your cloud server so BRB &amp; 24/7 media play even when laptop is off
              </p>
            </div>
            <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md cursor-pointer transition-colors whitespace-nowrap shrink-0">
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'Uploading...' : 'Upload Files'}
              <input
                type="file"
                multiple
                accept="image/*,video/*,audio/*"
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
              />
            </label>
          </div>

          {/* Select BRB Visual */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-300">
              Select BRB Photo or Looping Video
            </label>
            <select
              value={config.brb.visualMode === 'default' ? 'default' : config.brb.visualAssetId || 'default'}
              onChange={(e) => {
                const val = e.target.value;
                void onUpdateConfig({
                  ...config,
                  brb: {
                    ...config.brb,
                    visualMode: val === 'default' ? 'default' : 'asset',
                    visualAssetId: val === 'default' ? null : val,
                  },
                });
              }}
              className="w-full bg-[#0b0f17] border border-slate-800 rounded px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
            >
              <option value="default">Default Broadcast Studio Slate</option>
              {visualAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  [{a.kind.toUpperCase()}] {a.originalName} ({formatBytes(a.sizeBytes)})
                </option>
              ))}
            </select>
          </div>

          {/* Select BRB Audio */}
          <div className="space-y-3 pt-2 border-t border-slate-800">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-300">
                Select BRB Background Audio / Music
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.brb.audioLoop}
                  onChange={(e) =>
                    void onUpdateConfig({
                      ...config,
                      brb: { ...config.brb, audioLoop: e.target.checked },
                    })
                  }
                  className="rounded border-slate-700 bg-slate-900 text-blue-600"
                />
                Loop Audio
              </label>
            </div>

            <select
              value={config.brb.audioAssetId || ''}
              onChange={(e) =>
                void onUpdateConfig({
                  ...config,
                  brb: { ...config.brb, audioAssetId: e.target.value || null },
                })
              }
              className="w-full bg-[#0b0f17] border border-slate-800 rounded px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
            >
              <option value="">
                Use BRB video audio (if video selected) or silent
              </option>
              {audioAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  [AUDIO] {a.originalName} ({formatBytes(a.sizeBytes)})
                </option>
              ))}
            </select>

            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-400 w-24 shrink-0">
                Audio Volume ({Math.round(config.brb.audioVolume * 100)}%)
              </span>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={config.brb.audioVolume}
                onChange={(e) =>
                  void onUpdateConfig({
                    ...config,
                    brb: { ...config.brb, audioVolume: Number(e.target.value) },
                  })
                }
                className="flex-1 accent-blue-600"
              />
            </div>

            {selectedAudio && (
              <audio
                controls
                src={`/api/media/file/${encodeURIComponent(selectedAudio.filename)}`}
                className="w-full h-9"
              />
            )}
          </div>
        </section>
      </div>

      {/* Media Library Table */}
      <section className="bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Cloud Media Library</h2>
          <span className="text-xs text-slate-400 font-mono">{mediaAssets.length} file(s)</span>
        </div>

        {mediaAssets.length === 0 ? (
          <div className="px-4 py-10 text-center space-y-2">
            <p className="text-sm text-slate-300">No media files uploaded yet</p>
            <p className="text-xs text-slate-500">
              Upload a photo, MP4 video, or MP3 music track above for your BRB screen or 24/7 playlist.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {mediaAssets.map((asset) => (
              <div
                key={asset.id}
                className="px-4 py-2.5 flex items-center justify-between gap-4 hover:bg-slate-800/30"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {asset.kind === 'image' ? (
                    <Image className="w-4 h-4 text-blue-400 shrink-0" />
                  ) : asset.kind === 'video' ? (
                    <Video className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <Music className="w-4 h-4 text-amber-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-white truncate">
                      {asset.originalName}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono">
                      {asset.kind.toUpperCase()} · {formatBytes(asset.sizeBytes)} ·{' '}
                      {new Date(asset.uploadedAt).toLocaleDateString()}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {(asset.kind === 'image' || asset.kind === 'video') && (
                    <button
                      type="button"
                      onClick={() =>
                        void onUpdateConfig({
                          ...config,
                          brb: {
                            ...config.brb,
                            visualMode: 'asset',
                            visualAssetId: asset.id,
                          },
                        })
                      }
                      className={`px-2.5 py-1 text-xs rounded border transition-colors ${
                        config.brb.visualMode === 'asset' && config.brb.visualAssetId === asset.id
                          ? 'bg-blue-600/20 border-blue-500/60 text-blue-300'
                          : 'border-slate-700 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      {config.brb.visualMode === 'asset' && config.brb.visualAssetId === asset.id
                        ? 'Active BRB'
                        : 'Set BRB'}
                    </button>
                  )}

                  {asset.kind === 'audio' && (
                    <button
                      type="button"
                      onClick={() =>
                        void onUpdateConfig({
                          ...config,
                          brb: { ...config.brb, audioAssetId: asset.id },
                        })
                      }
                      className={`px-2.5 py-1 text-xs rounded border transition-colors ${
                        config.brb.audioAssetId === asset.id
                          ? 'bg-amber-600/20 border-amber-500/60 text-amber-300'
                          : 'border-slate-700 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      {config.brb.audioAssetId === asset.id ? 'Active Audio' : 'Set BRB Audio'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void onDeleteAsset(asset.id)}
                    className="p-1.5 text-slate-400 hover:text-red-400"
                    title="Delete file"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
