// Optional browser smoke test: requires Playwright and a local Chromium.
// Exercises real MediaRecorder with synthetic audio, not the voice UI/socket server.
const { chromium } = require('playwright');
const esbuild = require('esbuild');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'replay-smoke-'));
  let browser;
  try {
    const bundle = path.join(dir, 'replay.js');
    await esbuild.build({ entryPoints: ['apps/web/src/lib/replayBuffer.ts'], outfile: bundle, bundle: true, format: 'iife', globalName: 'ReplayModule' });
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || '/usr/local/bin/chromium', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage({ acceptDownloads: true });
    await page.setContent('<html><body>Replay smoke</body></html>');
    await page.addScriptTag({ path: bundle });
    const downloadPromise = page.waitForEvent('download', { timeout: 10000 });
    const result = await page.evaluate(async () => {
      const ctx = new AudioContext();
      await ctx.resume();
      const dest = ctx.createMediaStreamDestination();
      const oscillator = ctx.createOscillator();
      oscillator.connect(dest); oscillator.start();
      const Recorder = window.ReplayModule.ReplayRecorder;
      const rec = new Recorder(dest.stream, 30000);
      rec.start();
      await new Promise(r => setTimeout(r, 500));
      const blob = await rec.save();
      if (!blob || !blob.size) throw new Error('Empty MediaRecorder output');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = 'replay.webm';
      document.body.appendChild(a); a.click(); a.remove();
      const pending = rec.save();
      rec.stop();
      const afterStop = await pending;
      URL.revokeObjectURL(url);
      oscillator.stop(); await ctx.close();
      return { size: blob.size, type: blob.type, afterStop: afterStop === null, ready: rec.ready };
    });
    const download = await downloadPromise;
    const file = path.join(dir, 'replay.webm');
    await download.saveAs(file);
    const bytes = await readFile(file);
    assert(bytes.length > 0);
    assert.equal(bytes.subarray(0, 4).toString('hex'), '1a45dfa3');
    assert(result.size > 0 && result.type.includes('webm'));
    assert.equal(result.afterStop, true);
    assert.equal(result.ready, false);
    console.log(JSON.stringify({ ...result, downloadObserved: true }));
  } finally {
    await browser?.close();
    await rm(dir, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
