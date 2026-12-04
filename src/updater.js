// Automatic updates from the GitHub Releases of this app.
// - Checks quietly a few seconds after start and every 6 hours; with no internet it just does nothing.
// - Downloads the new version in the background, verifies its size and SHA-256.
// - Installs when the user presses "Restart & update", or automatically when the app is closed.
// Windows: runs the NSIS installer silently. macOS: swaps the .app bundle in place (no Apple account needed).
const { app, net } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const REPO = 'mariammaged981-eng/mkhalaf-warehouse';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

function newer(a, b) { // is version a newer than b?
  const pa = String(a).replace(/^v/, '').split('.').map(Number);
  const pb = String(b).replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

class Updater {
  constructor({ send, isEnabled }) {
    this.send = send; // (status) => void, pushes state to the window
    this.isEnabled = isEnabled;
    this.state = { status: 'idle', current: app.getVersion() };
    this.ready = null; // { version, file, kind }
    this.busy = false;
  }

  supported() {
    if (!app.isPackaged) return 'dev';
    if (process.env.PORTABLE_EXECUTABLE_FILE) return 'portable';
    if (process.platform === 'darwin') {
      const bundle = this.macBundle();
      if (!bundle || bundle.includes('/AppTranslocation/') || bundle.startsWith('/Volumes/')) return 'mac-location';
      return true;
    }
    if (process.platform === 'win32') return true;
    return 'platform';
  }
  macBundle() { const m = process.execPath.match(/^(.*?\.app)\//); return m ? m[1] : null; }

  set(patch) { this.state = { ...this.state, ...patch }; this.send(this.state); }

  start() {
    setTimeout(() => this.check(false), 8000);
    setInterval(() => this.check(false), CHECK_EVERY_MS);
  }

  async check(manual) {
    if (this.busy || this.ready) { if (manual) this.send(this.state); return this.state; }
    if (!manual && !this.isEnabled()) return this.state;
    const sup = this.supported();
    if (sup !== true) { if (manual) this.set({ status: 'unsupported', reason: sup }); return this.state; }
    this.busy = true;
    try {
      if (manual) this.set({ status: 'checking' });
      const res = await net.fetch(API, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'warehouse-app-updater' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const rel = await res.json();
      const version = String(rel.tag_name || '').replace(/^v/, '');
      if (!newer(version, app.getVersion())) { this.set({ status: 'latest', checkedAt: Date.now() }); return this.state; }
      const asset = (rel.assets || []).find((a) => (process.platform === 'darwin'
        ? /-mac-universal\.zip$/.test(a.name)
        : /^MKhalafWarehouse-Setup-.*\.exe$/.test(a.name)));
      if (!asset) { this.set({ status: 'latest', checkedAt: Date.now() }); return this.state; }
      await this.download(asset, version);
    } catch (e) {
      // Offline or GitHub unreachable: stay quiet unless the user pressed the button.
      this.set({ status: manual ? 'error' : 'idle', error: manual ? String(e.message || e) : undefined });
    } finally { this.busy = false; }
    return this.state;
  }

  async download(asset, version) {
    const dir = path.join(app.getPath('userData'), 'updates');
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) { try { fs.rmSync(path.join(dir, f), { recursive: true, force: true }); } catch (e) { /* ignore */ } }
    const file = path.join(dir, asset.name);
    this.set({ status: 'downloading', version, percent: 0 });
    const res = await net.fetch(asset.browser_download_url, { headers: { 'User-Agent': 'warehouse-app-updater' } });
    if (!res.ok || !res.body) throw new Error('download HTTP ' + res.status);
    const total = Number(asset.size) || Number(res.headers.get('content-length')) || 0;
    let got = 0; let lastPct = -1;
    const hash = crypto.createHash('sha256');
    const src = Readable.fromWeb(res.body);
    src.on('data', (chunk) => {
      got += chunk.length; hash.update(chunk);
      const pct = total ? Math.floor((got / total) * 100) : 0;
      if (pct !== lastPct && pct % 5 === 0) { lastPct = pct; this.set({ percent: pct }); }
    });
    await pipeline(src, fs.createWriteStream(file));
    if (total && got !== total) throw new Error('incomplete download');
    if (asset.digest && asset.digest.startsWith('sha256:') && asset.digest.slice(7) !== hash.digest('hex')) throw new Error('checksum mismatch');

    if (process.platform === 'darwin') {
      const out = path.join(dir, 'extracted');
      fs.mkdirSync(out, { recursive: true });
      await new Promise((resolve, reject) => execFile('/usr/bin/ditto', ['-x', '-k', file, out], (err) => (err ? reject(err) : resolve())));
      const appDir = fs.readdirSync(out).find((f) => f.endsWith('.app'));
      if (!appDir) throw new Error('no .app in update');
      this.ready = { version, file: path.join(out, appDir), kind: 'mac' };
    } else {
      this.ready = { version, file, kind: 'win' };
    }
    this.set({ status: 'ready', version, percent: 100 });
  }

  // Apply the downloaded update. relaunch=true restarts the app afterwards.
  install(relaunch) {
    if (!this.ready || this.installing) return false;
    this.installing = true;
    const { file, kind } = this.ready;
    if (kind === 'win') {
      const args = ['/S'];
      if (relaunch) args.push('--force-run');
      spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else {
      const bundle = this.macBundle();
      const script = path.join(os.tmpdir(), `mkw-update-${Date.now()}.sh`);
      fs.writeFileSync(script, `#!/bin/bash
PID=${process.pid}
APP=${JSON.stringify(bundle)}
NEW=${JSON.stringify(file)}
for i in $(seq 1 120); do kill -0 $PID 2>/dev/null || break; sleep 0.5; done
rm -rf "$APP.old"
if mv "$APP" "$APP.old"; then
  if mv "$NEW" "$APP"; then rm -rf "$APP.old"; else mv "$APP.old" "$APP"; fi
fi
xattr -dr com.apple.quarantine "$APP" 2>/dev/null
${relaunch ? 'open "$APP"' : ''}
rm -f "$0"
`, { mode: 0o755 });
      spawn('/bin/bash', [script], { detached: true, stdio: 'ignore' }).unref();
    }
    return true;
  }
}

module.exports = { Updater, newer };
