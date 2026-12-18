import { Check, Copy, Server, Terminal } from 'lucide-react';
import { useState } from 'react';
import type { ServerInfo } from '../types';

interface DeployTabProps {
  serverInfo: ServerInfo | null;
}

export default function DeployTab({ serverInfo }: DeployTabProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore
    }
  };

  const installCmd = `git clone https://github.com/YOUR_USERNAME/cloudrelay-studio.git && cd cloudrelay-studio && bash install.sh`;
  const dockerCmd = `docker compose up -d --build`;

  return (
    <div className="space-y-6">
      {/* Free Cloud Hosting Guide */}
      <section className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              Lifetime Free Cloud Server Setup ($0/month, Laptop Off 24/7)
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Run CloudRelay on your own free cloud VM so your IRL stream relay, BRB failover, and 24/7 playlist keep running even when your laptop is completely shut down.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400 shrink-0">
            Host: {serverInfo?.platform || 'Linux x64'} · {serverInfo?.cpus || 2} CPU
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <div className="bg-[#0b0f17] border border-slate-800 rounded-md p-4 space-y-2">
            <div className="text-xs font-semibold text-emerald-400">
              Option 1 · Oracle Cloud Always Free (Best)
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              4 ARM OCPUs + 24 GB RAM + 200 GB storage free forever ($0/month). Easily handles 1080p60 CBR relay + multi-stream to YouTube, Kick, and Twitch simultaneously.
            </p>
          </div>

          <div className="bg-[#0b0f17] border border-slate-800 rounded-md p-4 space-y-2">
            <div className="text-xs font-semibold text-blue-400">
              Option 2 · Google Cloud e2-micro Free Tier
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Always-free Ubuntu VM in US regions. Select 720p or 480p with <span className="font-mono">ultrafast</span> preset for smooth zero-cost 24/7 operation.
            </p>
          </div>

          <div className="bg-[#0b0f17] border border-slate-800 rounded-md p-4 space-y-2">
            <div className="text-xs font-semibold text-slate-200">
              Option 3 · Any Docker / Ubuntu VPS
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Includes <span className="font-mono">Dockerfile</span>, <span className="font-mono">docker-compose.yml</span>, and <span className="font-mono">install.sh</span> for 1-command GitHub deployment.
            </p>
          </div>
        </div>
      </section>

      {/* 1-Command Installer */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Terminal className="w-4 h-4 text-blue-400" />
            1. One-Command Ubuntu / Cloud Setup
          </div>
          <p className="text-xs text-slate-400">
            Push this repo to GitHub, SSH into your free Ubuntu VM, and run:
          </p>
          <div className="bg-[#0b0f17] border border-slate-800 rounded p-3 flex items-center justify-between gap-2">
            <code className="text-xs font-mono text-emerald-400 break-all">{installCmd}</code>
            <button
              type="button"
              onClick={() => void copyText('install', installCmd)}
              className="p-1.5 text-slate-400 hover:text-white shrink-0"
              title="Copy command"
            >
              {copiedId === 'install' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>
          <p className="text-xs text-slate-400">
            Automatically installs Node.js 22, FFmpeg, builds the dashboard, and keeps the server running 24/7 with PM2 auto-restart on reboot.
          </p>
        </section>

        <section className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Server className="w-4 h-4 text-blue-400" />
            2. Or Run via Docker Compose
          </div>
          <p className="text-xs text-slate-400">
            Pull from GitHub and launch in an isolated container with persistent <span className="font-mono">./data</span> storage:
          </p>
          <div className="bg-[#0b0f17] border border-slate-800 rounded p-3 flex items-center justify-between gap-2">
            <code className="text-xs font-mono text-blue-300 break-all">{dockerCmd}</code>
            <button
              type="button"
              onClick={() => void copyText('docker', dockerCmd)}
              className="p-1.5 text-slate-400 hover:text-white shrink-0"
              title="Copy command"
            >
              {copiedId === 'docker' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>
          <div className="text-xs text-slate-400 pt-1">
            Required Firewall Ports: <span className="font-mono text-slate-200">3000/TCP</span> (Dashboard) ·{' '}
            <span className="font-mono text-slate-200">9000/UDP</span> (SRT IRL Ingest)
          </div>
        </section>
      </div>

      {/* Mobile IRL Pro / Larix Quick Setup */}
      <section className="bg-[#111827] border border-slate-800 rounded-lg p-5 space-y-3">
        <h3 className="text-sm font-semibold text-white">
          Mobile IRL Setup (IRL Pro / Larix Broadcaster — Zero Laptop Needed)
        </h3>
        <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-300">
          <li>Open IRL Pro or Larix Broadcaster on your Android/iPhone.</li>
          <li>
            Add a new SRT connection using the URL shown on the Overview tab:{' '}
            <span className="font-mono text-slate-100">{serverInfo?.srtIngestUrl || 'srt://YOUR_SERVER_IP:9000'}</span>
          </li>
          <li>Set Latency to <span className="font-mono">2000 ms</span> (absorbs mobile 4G/5G jitter smoothly).</li>
          <li>Add your YouTube / Kick / Twitch stream keys in the Destinations tab.</li>
          <li>
            Start streaming from your phone! If your signal drops or weakens, your CloudRelay server automatically displays your custom BRB photo/video + audio and switches back when signal returns.
          </li>
        </ol>
      </section>
    </div>
  );
}
