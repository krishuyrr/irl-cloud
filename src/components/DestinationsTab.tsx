import { useState } from 'react';
import { Check, Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import type { DestinationConfig, ServerConfig } from '../types';

interface DestinationsTabProps {
  config: ServerConfig;
  onUpdateConfig: (next: ServerConfig) => Promise<void>;
}

export default function DestinationsTab({ config, onUpdateConfig }: DestinationsTabProps) {
  const [destinations, setDestinations] = useState<DestinationConfig[]>(config.destinations);
  const [encoding, setEncoding] = useState(config.encoding);
  const [endGrace, setEndGrace] = useState(config.ingest.endGraceSeconds);
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
  const [saved, setSaved] = useState(false);

  const toggleReveal = (id: string) => {
    setRevealedKeys((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const updateDest = (id: string, patch: Partial<DestinationConfig>) => {
    setDestinations((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  const addCustomDestination = () => {
    setDestinations((prev) => [
      ...prev,
      {
        id: `custom-${Date.now()}`,
        platform: 'custom',
        name: 'Custom RTMP',
        rtmpUrl: 'rtmp://',
        streamKey: '',
        enabled: false,
      },
    ]);
  };

  const removeDestination = (id: string) => {
    setDestinations((prev) => prev.filter((d) => d.id !== id));
  };

  const saveAll = async () => {
    await onUpdateConfig({
      ...config,
      destinations,
      encoding,
      ingest: {
        ...config.ingest,
        endGraceSeconds: Math.max(10, Number(endGrace) || 45),
      },
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 1800);
  };

  return (
    <div className="space-y-6">
      {/* Multi-Platform Stream Keys */}
      <section className="bg-[#111827] border border-slate-800 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Multi-Stream Destinations (YouTube · Kick · Twitch)
            </h2>
            <p className="text-xs text-slate-400">
              Single cloud encode fans out to all enabled channels simultaneously with constant bitrate.
            </p>
          </div>
          <button
            type="button"
            onClick={addCustomDestination}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-700 rounded-md text-slate-200 hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Custom RTMP
          </button>
        </div>

        <div className="divide-y divide-slate-800">
          {destinations.map((dest) => (
            <div key={dest.id} className="p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
              <div className="md:col-span-3 flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={dest.enabled}
                  onChange={(e) => updateDest(dest.id, { enabled: e.target.checked })}
                  className="rounded border-slate-700 bg-slate-900 text-blue-600"
                  aria-label={`Enable ${dest.name}`}
                />
                <input
                  type="text"
                  value={dest.name}
                  onChange={(e) => updateDest(dest.id, { name: e.target.value })}
                  className="w-full bg-transparent text-xs font-semibold text-white focus:outline-none border-b border-transparent focus:border-slate-700 py-1"
                />
              </div>

              <div className="md:col-span-4">
                <input
                  type="text"
                  value={dest.rtmpUrl}
                  onChange={(e) => updateDest(dest.id, { rtmpUrl: e.target.value })}
                  placeholder="rtmp://..."
                  className="w-full bg-[#0b0f17] border border-slate-800 rounded px-2.5 py-1.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="md:col-span-4 relative flex items-center">
                <input
                  type={revealedKeys[dest.id] ? 'text' : 'password'}
                  value={dest.streamKey}
                  onChange={(e) => updateDest(dest.id, { streamKey: e.target.value })}
                  placeholder="Paste stream key"
                  className="w-full bg-[#0b0f17] border border-slate-800 rounded pl-2.5 pr-8 py-1.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={() => toggleReveal(dest.id)}
                  className="absolute right-2 text-slate-500 hover:text-slate-300"
                  title="Show/Hide key"
                >
                  {revealedKeys[dest.id] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>

              <div className="md:col-span-1 flex justify-end">
                {dest.platform === 'custom' && (
                  <button
                    type="button"
                    onClick={() => removeDestination(dest.id)}
                    className="p-1.5 text-slate-500 hover:text-red-400"
                    title="Remove destination"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Cloud Upscaling / Quality & Auto-Sleep Configuration */}
      <section className="bg-[#111827] border border-slate-800 rounded-lg p-4 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-white">
            Cloud Output Quality &amp; Auto-Sleep
          </h2>
          <p className="text-xs text-slate-400">
            Maintains clean CBR output quality even when your mobile IRL connection fluctuates.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Output Resolution</label>
            <select
              value={encoding.resolution}
              onChange={(e) =>
                setEncoding({
                  ...encoding,
                  resolution: e.target.value as ServerConfig['encoding']['resolution'],
                })
              }
              className="w-full bg-[#0b0f17] border border-slate-800 rounded px-2.5 py-2 text-xs text-white"
            >
              <option value="1920x1080">1920x1080 (1080p HD)</option>
              <option value="1280x720">1280x720 (720p Recommended)</option>
              <option value="854x480">854x480 (480p Low-CPU)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Frame Rate</label>
            <select
              value={encoding.fps}
              onChange={(e) =>
                setEncoding({ ...encoding, fps: Number(e.target.value) as 30 | 60 })
              }
              className="w-full bg-[#0b0f17] border border-slate-800 rounded px-2.5 py-2 text-xs text-white"
            >
              <option value={30}>30 fps</option>
              <option value={60}>60 fps</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">CBR Video Bitrate (kbps)</label>
            <input
              type="number"
              min={800}
              max={10000}
              step={250}
              value={encoding.videoBitrateKbps}
              onChange={(e) =>
                setEncoding({ ...encoding, videoBitrateKbps: Number(e.target.value) })
              }
              className="w-full bg-[#0b0f17] border border-slate-800 rounded px-2.5 py-2 text-xs font-mono text-white"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">CPU Encoder Preset</label>
            <select
              value={encoding.preset}
              onChange={(e) =>
                setEncoding({
                  ...encoding,
                  preset: e.target.value as ServerConfig['encoding']['preset'],
                })
              }
              className="w-full bg-[#0b0f17] border border-slate-800 rounded px-2.5 py-2 text-xs text-white"
            >
              <option value="ultrafast">ultrafast (Free 1-vCPU VPS)</option>
              <option value="superfast">superfast (Balanced)</option>
              <option value="veryfast">veryfast (Best Quality)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Auto-Sleep Grace (sec)</label>
            <input
              type="number"
              min={10}
              max={600}
              value={endGrace}
              onChange={(e) => setEndGrace(Number(e.target.value))}
              className="w-full bg-[#0b0f17] border border-slate-800 rounded px-2.5 py-2 text-xs font-mono text-white"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="button"
            onClick={() => void saveAll()}
            className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-md transition-colors"
          >
            {saved && <Check className="w-3.5 h-3.5" />}
            {saved ? 'Saved & Reloaded' : 'Save Destinations & Encoding'}
          </button>
        </div>
      </section>
    </div>
  );
}
