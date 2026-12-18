# CloudRelay Studio

Open-source **24/7 Cloud IRL Stream Relay, Automatic BRB Failover Server, Multi-Platform Channel Detector (Kick, YouTube, Twitch), and Automated Local Media Broadcaster**.

Runs continuously on a free cloud server even when your laptop is completely turned off, with zero laptop CPU load.

## Key Features
- **Zero Laptop Load**: Runs on your cloud server (Oracle Cloud Always Free, Google Cloud Free Tier, or Docker).
- **Auto-Detect Live Channels (Kick, YouTube, Twitch)**: Automatically wakes up the relay when you go live and sleeps to 0% CPU when your stream ends.
- **Instant Zero-Drop BRB Failover**: Monitors incoming SRT / Browser IRL bitrate every second. When network cuts or drops below your kbps threshold, seamlessly switches to your uploaded **BRB Photo / Video + Audio** without dropping your YouTube, Kick, or Twitch broadcast.
- **Constant Bitrate Cloud Output**: Keeps a clean CBR H.264 + AAC stream going to YouTube, Kick, Twitch, and custom RTMP targets simultaneously.
- **24/7 Local Media Playlist Mode**: Upload videos, photos, and background audio to run an automated 24/7 channel with zero local computer resources.
- **Real-Time Web Control Dashboard**: Live server preview monitor, live audio monitor, browser/phone camera test ingest, network cut simulator, and event log.

## Lifetime Free Cloud Setup ($0/month)

### 1. Create a Free Cloud VM
- **Oracle Cloud Always Free** (Recommended): 4 ARM OCPUs + 24 GB RAM + 200 GB storage free forever.
- **Google Cloud Free Tier**: `e2-micro` Ubuntu VM.
- Open firewall ports: `3000/TCP` (Web Dashboard) and `9000/UDP` (SRT IRL Ingest).

### 2. Clone from GitHub & Run (1 Command)
```bash
git clone https://github.com/YOUR_USERNAME/cloudrelay-studio.git
cd cloudrelay-studio
bash install.sh
```

Or run with Docker Compose:
```bash
docker compose up -d --build
```

Then open `http://YOUR_SERVER_IP:3000` from your phone or browser.
