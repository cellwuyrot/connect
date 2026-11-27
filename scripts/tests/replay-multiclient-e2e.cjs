/* Full browser smoke against a deliberately isolated, migrated test database.
 * Required: REPLAY_E2E_DATABASE_URL (loopback DB named sreda_replay_e2e_test),
 * NEXTAUTH_SECRET matching the local running server, REPLAY_E2E_CONFIRM=isolated.
 * The server must already be running at REPLAY_E2E_BASE_URL (loopback only).
 * Requires Playwright, Prisma client and Chromium; never run against production.
 * Creates synthetic accounts/sessions and removes only its own fixtures.
 */
const { PrismaClient } = require('@prisma/client');
const { encode } = require('next-auth/jwt');
const { chromium } = require('playwright');
const { io } = require('socket.io-client');
const { randomBytes } = require('node:crypto');
const { readFile, mkdtemp, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const databaseUrl = process.env.REPLAY_E2E_DATABASE_URL;
const base = process.env.REPLAY_E2E_BASE_URL || 'http://127.0.0.1:3019';
const secret = process.env.NEXTAUTH_SECRET;
function ensureSafe() {
  if (process.env.REPLAY_E2E_CONFIRM !== 'isolated' || !databaseUrl || !secret) throw new Error('Explicit isolated test configuration required');
  const db = new URL(databaseUrl), url = new URL(base);
  if (!['localhost','127.0.0.1'].includes(db.hostname) || db.pathname !== '/sreda_replay_e2e_test' ||
      !['localhost','127.0.0.1'].includes(url.hostname) || url.protocol !== 'http:') throw new Error('Refusing non-isolated database or server');
}
async function waitFor(page, text, timeout = 15000) { await page.getByText(text, { exact: false }).first().waitFor({state:'visible', timeout}); }
async function recorders(page) { return page.evaluate(() => window.__e2eRecorders.map(r => r.state)); }
async function waitStopped(page) { await page.waitForFunction(() => window.__e2eRecorders.every(r => r.state === 'inactive'), null, {timeout:10000}); }
async function join(page, name='Replay Voice') { await page.getByRole('button', { name, exact: false }).first().click(); await page.getByTitle('Отключиться', { exact: true }).first().waitFor({state:'visible', timeout:20000}); }
async function request(page) { await page.getByRole('button', {name:'Запросить согласие', exact:true}).click(); await waitFor(page, 'Ожидаем согласия участников'); }
async function accept(page) { await page.getByRole('button', {name:'Согласен', exact:true}).click(); }
async function active(page) { await waitFor(page, 'Мгновенный повтор активен'); await page.waitForFunction(() => window.__e2eRecorders.some(r => r.state === 'recording'), null, {timeout:10000}); }

(async () => {
  ensureSafe();
  const db = new PrismaClient({datasources:{db:{url:databaseUrl}}});
  const run = randomBytes(6).toString('hex');
  const users = [];
  const temp = await mkdtemp(path.join(os.tmpdir(), 'replay-e2e-'));
  let browser, group, intruderSocket;
  const passed = []; const pages = [];
  try {
    for (const letter of ['a','b','c','outsider']) users.push(await db.user.create({data:{email:`e2e-${run}-${letter}@test.invalid`,username:`e2e-${run}-${letter}`,name:`Replay ${letter.toUpperCase()}`,password:'test-only-unused',tosAccepted:true}}));
    group = await db.group.create({data:{name:`Replay E2E ${run}`,ownerId:users[0].id,members:{create:users.slice(0,3).map((u,i)=>({userId:u.id,role:i?'MEMBER':'OWNER'}))},channels:{create:[{name:'Replay Voice',type:'VOICE'},{name:'Replay Other',type:'VOICE'},{name:'Replay Text',type:'TEXT'}]}}});
    browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || '/usr/local/bin/chromium',args:['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']});
    for (const user of users.slice(0,3)) {
      const session=await db.userSession.create({data:{userId:user.id,token:`e2e-${run}-${user.id}`,expiresAt:new Date(Date.now()+3600000)}});
      const jwt=await encode({secret,token:{id:user.id,sid:session.id,name:user.name,username:user.username,role:'USER',isPremium:false,pwdAt:null},maxAge:3600});
      const ctx=await browser.newContext({permissions:['microphone'],viewport:{width:1440,height:900},acceptDownloads:true});
      await ctx.addCookies([{name:'next-auth.session-token',value:jwt,url:base}]);
      const page=await ctx.newPage();
      await page.addInitScript(() => {
        localStorage.setItem('voice-replay-enabled','1'); localStorage.setItem('voice-replay-keys', JSON.stringify(['Alt','z'])); sessionStorage.setItem('tz-connect-splash','1');
        window.__e2eRecorders=[]; const Original=window.MediaRecorder;
        window.MediaRecorder=class extends Original { constructor(...args){ super(...args); window.__e2eRecorders.push(this); } };
        window.__e2ePeerConnections = [];
        const NativePeerConnection = window.RTCPeerConnection;
        window.RTCPeerConnection = class extends NativePeerConnection {
          constructor(...args) { super(...args); window.__e2ePeerConnections.push(this); }
        };
        window.__e2eVoiceJoinCount = 0;
        const NativeWebSocket = window.WebSocket;
        window.WebSocket = class extends NativeWebSocket {
          constructor(...args) {
            super(...args);
            this.addEventListener('message', (e) => {
              if (typeof e.data === 'string' && e.data.startsWith('42') && e.data.includes('voice-replay-consent-prompt')) {
                try { window.__e2ePrompt = JSON.parse(e.data.slice(2))[1]; } catch { /* ignore unrelated frames */ }
              }
            });
          }
          send(data) {
            if (typeof data === 'string' && data.includes('"join-voice"')) {
              window.__e2eVoiceSocket = this;
              window.__e2eVoiceJoinCount++;
            }
            return super.send(data);
          }
        };
      });
      await page.goto(`${base}/connect?group=${group.id}`,{waitUntil:'domcontentloaded'});
      await page.getByRole('button',{name:'Replay Voice',exact:false}).first().waitFor({state:'visible',timeout:30000});
      pages.push(page);
    }
    const [a,b,c]=pages;
    const voiceChannel = await db.channel.findFirstOrThrow({where:{groupId:group.id,name:'Replay Voice'}});
    const outsider = users[3];
    const outsiderSession = await db.userSession.create({data:{userId:outsider.id,token:`e2e-${run}-${outsider.id}`,expiresAt:new Date(Date.now()+3600000)}});
    const outsiderJwt=await encode({secret,token:{id:outsider.id,sid:outsiderSession.id,name:outsider.name,username:outsider.username,role:'USER',isPremium:false,pwdAt:null},maxAge:3600});
    intruderSocket=io(base,{path:'/api/socketio',transports:['websocket'],reconnection:false,extraHeaders:{Cookie:`next-auth.session-token=${outsiderJwt}`}});
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('outsider socket connection timed out')),10000);
      intruderSocket.once('connect',()=>{clearTimeout(timer);resolve();});
      intruderSocket.once('connect_error',error=>{clearTimeout(timer);reject(error);});
    });
    const denied = new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('outsider join not denied')),10000); intruderSocket.once('voice-join-denied',p=>{clearTimeout(timer);resolve(p)});});
    intruderSocket.emit('join-voice',{channelId:voiceChannel.id});
    await denied;
    passed.push('non-member denied voice channel access');
    for(const page of pages) await join(page);
    await a.waitForFunction(async () => {
      for (const pc of window.__e2ePeerConnections) {
        if (pc.connectionState !== 'connected') continue;
        const stats = await pc.getStats();
        for (const stat of stats.values()) {
          if (stat.type === 'inbound-rtp' && stat.kind === 'audio' && stat.packetsReceived > 0) return true;
        }
      }
      return false;
    }, null, {timeout:30000});
    passed.push('WebRTC connection receives synthetic peer audio');
    await request(a); await waitFor(b,'запрашивает согласие'); await waitFor(c,'запрашивает согласие');
    assert.deepEqual(await recorders(a), []);
    await accept(b); await waitFor(a,'Ответили: 1 из 2'); assert.deepEqual(await recorders(a),[]);
    const requestId = await c.evaluate(() => window.__e2ePrompt?.requestId);
    assert(requestId, 'participant did not receive a request ID');
    intruderSocket.emit('voice-replay-consent-request',{channelId:voiceChannel.id});
    intruderSocket.emit('voice-replay-consent-response',{channelId:voiceChannel.id,requestId,decision:'accept'});
    await a.waitForTimeout(500); await waitFor(a,'Ответили: 1 из 2'); assert.deepEqual(await recorders(a),[]);
    passed.push('non-member cannot start or approve a request');
    await accept(c); await active(a); await waitFor(b,'Согласие на мгновенный повтор активно');
    passed.push('all participants must consent before recording');
    await a.waitForTimeout(1000);
    const downloadPromise=a.waitForEvent('download',{timeout:15000});
    await a.keyboard.press('Alt+z'); const download=await downloadPromise; const file=path.join(temp,'replay.webm'); await download.saveAs(file);
    const bytes=await readFile(file); assert(bytes.length>0); assert.equal(bytes.subarray(0,4).toString('hex'),'1a45dfa3');
    const playback = await a.evaluate(async (data) => {
      const url = URL.createObjectURL(new Blob([Uint8Array.from(data)], {type:'audio/webm'}));
      try {
        const audio = new Audio(url); audio.muted = true;
        await audio.play(); await new Promise(r => setTimeout(r, 300));
        const currentTime = audio.currentTime; audio.pause();
        return currentTime;
      } finally { URL.revokeObjectURL(url); }
    }, [...bytes]);
    assert(playback > 0, 'download did not play in the browser');
    passed.push('actual browser download is a playable non-empty WebM');
    await b.getByRole('button',{name:'Отозвать согласие',exact:true}).click(); await waitFor(a,'отозвал согласие'); await waitStopped(a);
    passed.push('withdrawal stops requester recorder');
    await request(b); await waitFor(c,'запрашивает согласие'); await c.getByRole('button',{name:'Отказать',exact:true}).click(); await waitFor(b,'отказал'); assert((await recorders(b)).every(s=>s==='inactive'));
    passed.push('refusal cancels pending request');
    await request(c); await waitFor(a,'запрашивает согласие'); await waitFor(c,'За минуту не все участники ответили',75000); assert((await recorders(c)).every(s=>s==='inactive'));
    passed.push('real 60-second timeout cancels request');
    await request(a); await accept(b); await accept(c); await active(a);
    await c.getByRole('button',{name:'Replay Other',exact:false}).first().click(); await waitFor(a,'Состав канала изменился'); await waitStopped(a);
    passed.push('switching channels cancels and stops recording');
    await c.getByRole('button',{name:'Replay Voice',exact:false}).first().click(); await c.getByTitle('Отключиться',{exact:true}).first().waitFor({state:'visible',timeout:15000}); await a.waitForTimeout(1000);
    await request(b); await accept(a); await accept(c); await active(b);
    await c.evaluate(() => { if (!window.__e2eVoiceSocket) throw new Error('voice WebSocket not found'); window.__e2eVoiceSocket.close(4001, 'test transport interruption'); });
    await waitFor(b,'Состав канала изменился'); await waitStopped(b);
    await c.waitForFunction(() => window.__e2eVoiceJoinCount >= 2, null, {timeout:20000});
    await c.waitForTimeout(2000);
    passed.push('transport loss cancels recording and the voice client reconnects');
    await request(a); await accept(b); await accept(c); await active(a);
    await c.getByTitle('Отключиться',{exact:true}).first().click();
    await waitFor(a,'Состав канала изменился'); await waitStopped(a);
    passed.push('reconnected participant can consent again; leaving cancels recording');
    console.log(JSON.stringify({passed,downloadBytes:bytes.length,clients:3}));
  } catch (error) {
    console.error('Completed before failure:', passed);
    for (const [i, page] of pages.entries()) {
      try { console.error('Client', i, (await page.locator('body').innerText()).slice(-2500), 'recorders', await recorders(page)); } catch { /* diagnostic only */ }
    }
    throw error;
  } finally {
    const cleanupErrors = [];
    intruderSocket?.disconnect();
    await browser?.close().catch(e=>cleanupErrors.push(`browser: ${e.message}`));
    if(group) await db.group.delete({where:{id:group.id}}).catch(e=>cleanupErrors.push(`group: ${e.message}`));
    for(const user of users) await db.user.delete({where:{id:user.id}}).catch(e=>cleanupErrors.push(`user: ${e.message}`));
    await db.$disconnect(); await rm(temp,{recursive:true,force:true});
    if (cleanupErrors.length) throw new Error(`Fixture cleanup failed: ${cleanupErrors.join('; ')}`);
  }
})().catch(e=>{console.error(e);process.exitCode=1});
