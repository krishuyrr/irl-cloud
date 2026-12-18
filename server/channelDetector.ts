import type { ServerConfig, WatchedChannelConfig } from './types.ts';

function cleanIdentifier(raw: string, platform: 'kick' | 'youtube' | 'twitch'): string {
  let val = raw.trim();
  if (!val) return '';
  if (platform === 'kick') {
    val = val.replace(/^https?:\/\/(www\.)?kick\.com\//i, '').split(/[/?#]/)[0];
    return val.replace(/^@/, '');
  }
  if (platform === 'twitch') {
    val = val.replace(/^https?:\/\/(www\.)?twitch\.tv\//i, '').split(/[/?#]/)[0];
    return val.replace(/^@/, '').toLowerCase();
  }
  // YouTube: support @handle, channel/UC..., or bare handle
  val = val.replace(/^https?:\/\/(www\.)?youtube\.com\//i, '').replace(/\/(live|streams|videos).*$/i, '');
  return val.replace(/\/+$/, '');
}

export async function probeKickChannel(identifier: string): Promise<Partial<WatchedChannelConfig>> {
  const slug = cleanIdentifier(identifier, 'kick');
  if (!slug) {
    return { isLive: false, title: '', viewers: 0, error: 'Channel name required' };
  }

  try {
    const res = await fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (res.status === 404) {
      return { isLive: false, title: '', viewers: 0, error: `Kick channel "${slug}" not found` };
    }

    if (!res.ok) {
      // Fallback: check HTML page
      const htmlRes = await fetch(`https://kick.com/${encodeURIComponent(slug)}`, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (!htmlRes.ok) {
        return { isLive: false, title: '', viewers: 0, error: `HTTP ${res.status} from Kick` };
      }
      const html = await htmlRes.text();
      const isLive = /"is_live"\s*:\s*true/i.test(html);
      return { isLive, title: isLive ? `${slug} Live on Kick` : '', viewers: 0, error: null };
    }

    const data = (await res.json()) as {
      livestream?: {
        id?: number;
        is_live?: boolean;
        session_title?: string;
        viewer_count?: number;
      } | null;
    };

    const live = Boolean(data.livestream && (data.livestream.is_live !== false));
    return {
      isLive: live,
      title: live ? data.livestream?.session_title || `${slug} Live` : '',
      viewers: live ? Number(data.livestream?.viewer_count || 0) : 0,
      error: null,
    };
  } catch (err) {
    return {
      isLive: false,
      title: '',
      viewers: 0,
      error: err instanceof Error ? err.message : 'Kick check failed',
    };
  }
}

export async function probeYouTubeChannel(identifier: string): Promise<Partial<WatchedChannelConfig>> {
  const cleaned = cleanIdentifier(identifier, 'youtube');
  if (!cleaned) {
    return { isLive: false, title: '', viewers: 0, error: 'YouTube @handle or UC ID required' };
  }

  let liveUrl = '';
  if (cleaned.startsWith('UC') && cleaned.length >= 20) {
    liveUrl = `https://www.youtube.com/channel/${encodeURIComponent(cleaned)}/live`;
  } else if (cleaned.startsWith('channel/')) {
    liveUrl = `https://www.youtube.com/${cleaned}/live`;
  } else if (cleaned.startsWith('@')) {
    liveUrl = `https://www.youtube.com/${cleaned}/live`;
  } else {
    liveUrl = `https://www.youtube.com/@${encodeURIComponent(cleaned)}/live`;
  }

  try {
    const res = await fetch(liveUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(9000),
    });

    if (res.status === 404) {
      return { isLive: false, title: '', viewers: 0, error: 'YouTube channel not found' };
    }

    const html = await res.text();
    const isLiveNow =
      /"isLiveNow"\s*:\s*true/.test(html) ||
      /"isLive"\s*:\s*true/.test(html) ||
      /hlsManifestUrl/.test(html);

    let title = '';
    let viewers = 0;

    if (isLiveNow) {
      const titleMatch = html.match(/<meta\s+name="title"\s+content="([^"]+)"/i) ||
        html.match(/"title"\s*:\s*"([^"]{2,140})"/);
      if (titleMatch) {
        title = titleMatch[1].replace(/\\u0026/g, '&');
      }
      const viewerMatch = html.match(/"concurrentViewers"\s*:\s*"(\d+)"/);
      if (viewerMatch) {
        viewers = Number(viewerMatch[1]);
      }
    }

    return {
      isLive: isLiveNow,
      title: isLiveNow ? title || 'YouTube Live Broadcast' : '',
      viewers,
      error: null,
    };
  } catch (err) {
    return {
      isLive: false,
      title: '',
      viewers: 0,
      error: err instanceof Error ? err.message : 'YouTube check failed',
    };
  }
}

export async function probeTwitchChannel(identifier: string): Promise<Partial<WatchedChannelConfig>> {
  const login = cleanIdentifier(identifier, 'twitch');
  if (!login) {
    return { isLive: false, title: '', viewers: 0, error: 'Twitch username required' };
  }

  try {
    const gqlRes = await fetch('https://gql.twitch.tv/gql', {
      method: 'POST',
      headers: {
        'Client-Id': 'kimne78kx3ncx6brgo4mv6wki5h1ko',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: `query { user(login: "${login.replace(/[^a-z0-9_]/gi, '')}") { id stream { id title viewersCount } } }`,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (gqlRes.ok) {
      const json = (await gqlRes.json()) as {
        data?: {
          user?: {
            id?: string;
            stream?: { id?: string; title?: string; viewersCount?: number } | null;
          } | null;
        };
      };

      if (json.data?.user === null) {
        return { isLive: false, title: '', viewers: 0, error: `Twitch user "${login}" not found` };
      }

      const stream = json.data?.user?.stream;
      const isLive = Boolean(stream && stream.id);
      return {
        isLive,
        title: isLive ? stream?.title || `${login} Live on Twitch` : '',
        viewers: isLive ? Number(stream?.viewersCount || 0) : 0,
        error: null,
      };
    }

    // Fallback to public HTML metadata check
    const htmlRes = await fetch(`https://www.twitch.tv/${encodeURIComponent(login)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(8000),
    });
    const html = await htmlRes.text();
    const isLive = /"isLiveBroadcast"\s*:\s*true/i.test(html);
    return { isLive, title: isLive ? `${login} Live` : '', viewers: 0, error: null };
  } catch (err) {
    return {
      isLive: false,
      title: '',
      viewers: 0,
      error: err instanceof Error ? err.message : 'Twitch check failed',
    };
  }
}

export class ChannelDetector {
  private timer: NodeJS.Timeout | null = null;
  private isPolling = false;
  private getConfig: () => ServerConfig;
  private updateConfig: (next: ServerConfig) => void;
  private onChannelStateChange: (anyLive: boolean, summary: string) => void;
  private onLog: (level: 'info' | 'warn' | 'error', msg: string) => void;

  constructor(opts: {
    getConfig: () => ServerConfig;
    updateConfig: (next: ServerConfig) => void;
    onChannelStateChange: (anyLive: boolean, summary: string) => void;
    onLog: (level: 'info' | 'warn' | 'error', msg: string) => void;
  }) {
    this.getConfig = opts.getConfig;
    this.updateConfig = opts.updateConfig;
    this.onChannelStateChange = opts.onChannelStateChange;
    this.onLog = opts.onLog;
  }

  start(): void {
    this.stop();
    const intervalMs = Math.max(10, this.getConfig().autoDetect.pollIntervalSeconds || 20) * 1000;
    this.timer = setInterval(() => {
      void this.pollNow();
    }, intervalMs);
    // Run initial poll slightly after startup
    setTimeout(() => {
      void this.pollNow();
    }, 2500);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  restart(): void {
    this.start();
  }

  async pollNow(): Promise<ServerConfig['autoDetect']> {
    const cfg = this.getConfig();
    if (this.isPolling) return cfg.autoDetect;
    if (!cfg.autoDetect.enabled) return cfg.autoDetect;

    this.isPolling = true;
    try {
      const now = new Date().toISOString();
      const prevKickLive = cfg.autoDetect.kick.isLive;
      const prevYtLive = cfg.autoDetect.youtube.isLive;
      const prevTwitchLive = cfg.autoDetect.twitch.isLive;

      const [kickRes, ytRes, twitchRes] = await Promise.all([
        cfg.autoDetect.kick.enabled && cfg.autoDetect.kick.identifier
          ? probeKickChannel(cfg.autoDetect.kick.identifier)
          : Promise.resolve(null),
        cfg.autoDetect.youtube.enabled && cfg.autoDetect.youtube.identifier
          ? probeYouTubeChannel(cfg.autoDetect.youtube.identifier)
          : Promise.resolve(null),
        cfg.autoDetect.twitch.enabled && cfg.autoDetect.twitch.identifier
          ? probeTwitchChannel(cfg.autoDetect.twitch.identifier)
          : Promise.resolve(null),
      ]);

      const nextCfg = this.getConfig();
      const nextDetect = { ...nextCfg.autoDetect };

      if (kickRes) {
        nextDetect.kick = {
          ...nextDetect.kick,
          ...kickRes,
          lastChecked: now,
          lastLiveAt: kickRes.isLive ? now : nextDetect.kick.lastLiveAt,
        };
      }
      if (ytRes) {
        nextDetect.youtube = {
          ...nextDetect.youtube,
          ...ytRes,
          lastChecked: now,
          lastLiveAt: ytRes.isLive ? now : nextDetect.youtube.lastLiveAt,
        };
      }
      if (twitchRes) {
        nextDetect.twitch = {
          ...nextDetect.twitch,
          ...twitchRes,
          lastChecked: now,
          lastLiveAt: twitchRes.isLive ? now : nextDetect.twitch.lastLiveAt,
        };
      }

      this.updateConfig({ ...nextCfg, autoDetect: nextDetect });

      // Log transitions
      const transitions: string[] = [];
      if (kickRes && kickRes.isLive !== prevKickLive) {
        transitions.push(`Kick (${nextDetect.kick.identifier}) -> ${kickRes.isLive ? 'LIVE' : 'OFFLINE'}`);
      }
      if (ytRes && ytRes.isLive !== prevYtLive) {
        transitions.push(`YouTube (${nextDetect.youtube.identifier}) -> ${ytRes.isLive ? 'LIVE' : 'OFFLINE'}`);
      }
      if (twitchRes && twitchRes.isLive !== prevTwitchLive) {
        transitions.push(`Twitch (${nextDetect.twitch.identifier}) -> ${twitchRes.isLive ? 'LIVE' : 'OFFLINE'}`);
      }

      if (transitions.length > 0) {
        const anyLive =
          (nextDetect.kick.enabled && nextDetect.kick.isLive) ||
          (nextDetect.youtube.enabled && nextDetect.youtube.isLive) ||
          (nextDetect.twitch.enabled && nextDetect.twitch.isLive);
        const summary = transitions.join(' · ');
        this.onLog('info', `Channel detector: ${summary}`);
        this.onChannelStateChange(anyLive, summary);
      }

      return nextDetect;
    } finally {
      this.isPolling = false;
    }
  }
}
