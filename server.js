// ฉันคือบอส! — server (Express + Socket.IO)
// รัน: npm install && npm start   แล้วเปิด http://localhost:3000
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { Game, BOARD, DEAL_CARDS, CLAN_INFO, CLANS, HAND_LIMIT, VARIANTS } = require('./game');

const PORT = Number(process.env.PORT || 3000);
// ลิงก์สาธารณะสำหรับเพื่อน: ตั้งเองด้วย PUBLIC_URL หรือให้ server เปิด cloudflared แล้วจับลิงก์เอง
// บน Render มีลิงก์ถาวรให้อยู่แล้ว (RENDER_EXTERNAL_URL) จึงไม่เปิด tunnel
const fixedUrl = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL;
let publicUrl = fixedUrl ? fixedUrl.replace(/\/+$/, '') : null;
let tunnelState = publicUrl ? 'manual' : 'off'; // off | starting | connecting | ready | unverified | missing | failed | manual | disabled

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/api/static', (_req, res) => res.json({ BOARD, DEAL_CARDS, CLAN_INFO, CLANS, HAND_LIMIT, VARIANTS }));
app.get('/api/public-url', (_req, res) => res.json({ url: publicUrl, state: tunnelState }));

// หา cloudflared: ใช้ตัวที่มากับแพ็กเกจ npm "cloudflared" (โหลดให้อัตโนมัติ) ถ้าไม่มีค่อยใช้ตัวในเครื่อง
async function cloudflaredBin() {
  try {
    const cf = require('cloudflared');
    if (!require('fs').existsSync(cf.bin)) {
      console.log('  กำลังดาวน์โหลด cloudflared (ครั้งแรกครั้งเดียว)...');
      await cf.install(cf.bin);
    }
    return cf.bin;
  } catch (e) {
    console.log('  [!] ใช้ cloudflared จาก npm ไม่ได้ (' + e.message + ') — ลองใช้ตัวในเครื่องแทน');
    return 'cloudflared';
  }
}

async function startTunnel() {
  if (process.env.TUNNEL === 'off' && !publicUrl) tunnelState = 'disabled';
  if (publicUrl || process.env.RENDER || process.env.TUNNEL === 'off') return;
  const { spawn } = require('child_process');
  tunnelState = 'starting';
  const bin = await cloudflaredBin();
  // --protocol http2: ใช้ TCP 443 แทน QUIC (UDP) ซึ่งเน็ตบ้าน/หอ/มหาลัยหลายที่บล็อกไว้
  // ชี้ไป 127.0.0.1 ตรงๆ กัน localhost กลายเป็น IPv6 บน Windows
  const protocol = process.env.TUNNEL_PROTOCOL || 'http2';
  let proc;
  try {
    proc = spawn(bin, ['tunnel', '--no-autoupdate', '--protocol', protocol, '--url', `http://127.0.0.1:${PORT}`], { windowsHide: true });
  } catch { tunnelState = 'missing'; return; }
  proc.on('error', err => {
    tunnelState = err.code === 'ENOENT' ? 'missing' : 'failed';
    console.log(tunnelState === 'missing'
      ? '\n  [!] ไม่พบ cloudflared — เพื่อนต่างที่เข้าไม่ได้\n      ลองรัน npm install ใหม่ หรือติดตั้งเอง: winget install --id Cloudflare.cloudflared\n'
      : '\n  [!] เปิด cloudflared ไม่สำเร็จ: ' + err.message + '\n');
  });

  let tail = '';
  let foundUrl = null;
  let connected = false;
  const shownErr = new Set();
  const onData = buf => {
    const text = String(buf);
    tail = (tail + text).slice(-3000);
    const m = text.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/);
    if (m && !foundUrl) {
      foundUrl = m[0]; tunnelState = 'connecting';
      console.log('  ได้ลิงก์แล้ว กำลังต่อเข้า Cloudflare...');
      setTimeout(() => {
        if (!connected && tunnelState === 'connecting') {
          console.log('\n  [!] ต่อเข้า Cloudflare ไม่ได้ภายใน 30 วินาที — เน็ตนี้อาจบล็อก tunnel');
          console.log('      ลอง: ปิด VPN / เปลี่ยนไปใช้ฮอตสปอตมือถือ / ปิดเกมแล้วเปิดใหม่\n');
        }
      }, 30000);
    }
    if (/Registered tunnel connection/i.test(text) && !connected) {
      connected = true;
      selfCheck(foundUrl);
    }
    // แสดง error จาก cloudflared ให้เห็น (ไม่ซ้ำ)
    for (const line of text.split('\n')) {
      if (!/\bERR\b/.test(line)) continue;
      const key = line.replace(/^\S+\s+/, '').slice(0, 120);
      if (shownErr.has(key) || shownErr.size > 8) continue;
      shownErr.add(key);
      console.log('  [cloudflared] ' + line.trim().slice(0, 220));
    }
  };
  proc.stdout.on('data', onData);
  proc.stderr.on('data', onData);
  proc.on('exit', code => {
    if (tunnelState !== 'missing') {
      tunnelState = 'failed'; publicUrl = null;
      console.log('\n  [!] tunnel ปิดไปแล้ว (code ' + code + ') — รันเกมใหม่เพื่อเปิดอีกครั้ง');
      console.log('  ข้อความสุดท้ายจาก cloudflared:\n' + tail.split('\n').slice(-6).map(l => '    ' + l).join('\n') + '\n');
    }
  });
  const kill = () => { try { proc.kill(); } catch { /* ปิดไปแล้ว */ } };
  process.on('exit', kill);
  process.on('SIGINT', () => { kill(); process.exit(0); });
}

// ลองเปิดลิงก์สาธารณะจากเครื่องนี้เอง จนกว่าจะเข้าได้จริง แล้วค่อยบอกว่าพร้อม
// ถ้า DNS ของเครื่องนี้ยังหาลิงก์ไม่เจอ จะลองผ่าน DNS ของ Cloudflare (1.1.1.1) แทน เพื่อแยกว่าเสียที่ไหน
function getVia1111(url) {
  const https = require('https');
  const dns = require('dns');
  const resolver = new dns.Resolver();
  resolver.setServers(['1.1.1.1', '1.0.0.1']);
  const lookup = (host, opts, cb) => resolver.resolve4(host, (err, addrs) => {
    if (err) return cb(err);
    if (opts && opts.all) return cb(null, addrs.map(a => ({ address: a, family: 4 })));
    cb(null, addrs[0], 4);
  });
  return new Promise((resolve, reject) => {
    const req = https.get(url, { lookup, timeout: 8000 }, res => { res.resume(); resolve(res.statusCode); });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function explain(err) {
  if (/ENOTFOUND|EAI_AGAIN/.test(err)) return 'DNS ยังหาลิงก์ไม่เจอ';
  if (/Timeout|ETIMEDOUT|timeout|UND_ERR_CONNECT/.test(err)) return 'หมดเวลา';
  if (/HTTP 5\d\d/.test(err)) return 'Cloudflare ส่งต่อมาที่เกมไม่ได้';
  return err;
}

async function selfCheck(url) {
  const t0 = Date.now();
  let lastErr = '';
  let tries = 0;
  console.log('  ต่อ Cloudflare แล้ว กำลังทดสอบว่าลิงก์เปิดได้จริง... (ไม่เกิน 1 นาที)');
  console.log('  ลิงก์: ' + url);
  while (Date.now() - t0 < 60000) {
    tries++;
    try {
      const r = await fetch(url + '/api/public-url', { signal: AbortSignal.timeout(8000), headers: { 'cache-control': 'no-cache' } });
      if (r.ok) {
        publicUrl = url; tunnelState = 'ready';
        console.log('\n  ==============================================');
        console.log('  ✓ ทดสอบแล้ว ลิงก์ใช้ได้! ส่งให้เพื่อนได้เลย');
        console.log('  ลิงก์ให้เพื่อน: ' + url);
        console.log('  ==============================================\n');
        return;
      }
      lastErr = 'HTTP ' + r.status;
    } catch (e) { lastErr = (e.cause && e.cause.code) || e.name || e.message; }

    // DNS ของเครื่องนี้หาไม่เจอ → ลองผ่าน 1.1.1.1
    if (/ENOTFOUND|EAI_AGAIN/.test(lastErr)) {
      try {
        const code = await getVia1111(url + '/api/public-url');
        if (code === 200) {
          publicUrl = url; tunnelState = 'ready';
          console.log('\n  ==============================================');
          console.log('  ✓ ลิงก์ใช้ได้แล้ว (ทดสอบผ่าน DNS ของ Cloudflare)');
          console.log('  ลิงก์ให้เพื่อน: ' + url);
          console.log('  * DNS ของเน็ตเครื่องนี้ยังหาลิงก์ไม่เจอ ถ้าตัวเองเปิดไม่ได้ ให้เปิดผ่าน http://localhost:' + PORT);
          console.log('    ถ้าเพื่อนเจอ "can\'t be reached" ให้รอ 1–2 นาทีแล้วลองใหม่ หรือเปลี่ยน DNS เป็น 1.1.1.1');
          console.log('  ==============================================\n');
          return;
        }
        lastErr += ' / ผ่าน 1.1.1.1 ได้ HTTP ' + code;
      } catch (e2) { lastErr += ' / ผ่าน 1.1.1.1: ' + (e2.code || e2.message); }
    }
    console.log(`  ลองครั้งที่ ${tries}: ยังไม่ได้ (${explain(lastErr)} — ${lastErr})`);
    await new Promise(r => setTimeout(r, 4000));
  }
  publicUrl = url; tunnelState = 'unverified';
  console.log('\n  [!] ทดสอบจากเครื่องนี้ไม่ผ่าน (' + lastErr + ')');
  console.log('      ลองส่งลิงก์ให้เพื่อนก่อนได้: ' + url);
  console.log('      ถ้าเพื่อนก็เข้าไม่ได้: ปิดหน้าต่างนี้แล้วเปิดเกมใหม่เพื่อเอาลิงก์ใหม่ หรือให้คอมต่อฮอตสปอตมือถือแทน\n');
}

const server = http.createServer(app);
const io = new Server(server, { pingInterval: 10000, pingTimeout: 20000 });

/** @type {Map<string, any>} */
const rooms = new Map();
const rid = n => crypto.randomBytes(n).toString('hex');

function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c;
  do { c = Array.from({ length: 4 }, () => A[crypto.randomInt(A.length)]).join(''); } while (rooms.has(c));
  return c;
}

function cleanName(s) {
  return String(s || '').replace(/[<>]/g, '').trim().slice(0, 16) || 'ผู้เล่น';
}

function roomPublic(room) {
  return {
    code: room.code,
    host: room.hostPid,
    started: !!room.game,
    settings: room.settings,
    members: room.members.map(m => ({ pid: m.pid, name: m.name, connected: m.sockets.size > 0, playing: !!(room.game && room.game.players.some(p => p.id === m.pid)) })),
  };
}

function broadcast(room) {
  const pub = roomPublic(room);
  for (const m of room.members) {
    if (!m.sockets.size) continue;
    const payload = { room: pub, me: m.pid, game: room.game ? room.game.viewFor(m.pid) : null, chat: room.chat.slice(-80) };
    for (const sid of m.sockets) io.to(sid).emit('state', payload);
  }
}

function findMember(room, token) { return room.members.find(m => m.token === token); }

io.on('connection', socket => {
  let room = null; let member = null;

  function attach(r, m) {
    if (room && member && (room !== r || member !== m)) member.sockets.delete(socket.id);
    room = r; member = m;
    m.sockets.add(socket.id);
    r.lastActive = Date.now();
  }

  socket.on('create', (msg, cb = () => {}) => {
    const code = newCode();
    const r = { code, members: [], hostPid: null, game: null, chat: [], settings: { hideMoney: true, stopSec: 6, closeSec: 5, cooldown: 0, variants: {}, stackStops: true }, lastActive: Date.now() };
    const m = { token: rid(16), pid: rid(4), name: cleanName(msg && msg.name), sockets: new Set() };
    r.members.push(m); r.hostPid = m.pid;
    rooms.set(code, r);
    attach(r, m);
    cb({ ok: true, code, token: m.token });
    broadcast(r);
  });

  socket.on('join', (msg, cb = () => {}) => {
    const code = String(msg && msg.code || '').toUpperCase().trim();
    const r = rooms.get(code);
    if (!r) return cb({ ok: false, error: 'ไม่พบห้องนี้ — ตรวจรหัสห้องอีกครั้ง' });
    let m = msg.token && findMember(r, msg.token);
    if (!m) {
      if (r.members.length >= 12) return cb({ ok: false, error: 'ห้องเต็มแล้ว' });
      m = { token: rid(16), pid: rid(4), name: cleanName(msg.name), sockets: new Set() };
      r.members.push(m);
      if (!r.hostPid) r.hostPid = m.pid;
    } else if (msg.name && !r.game) {
      m.name = cleanName(msg.name);
    }
    attach(r, m);
    cb({ ok: true, code, token: m.token });
    broadcast(r);
  });

  const guard = fn => (msg, cb = () => {}) => {
    if (!room || !member) return cb({ ok: false, error: 'ยังไม่ได้เข้าห้อง' });
    try { fn(msg || {}, cb); } catch (e) { console.error(e); cb({ ok: false, error: 'เกิดข้อผิดพลาดในเซิร์ฟเวอร์' }); }
  };

  socket.on('settings', guard((msg, cb) => {
    if (member.pid !== room.hostPid) return cb({ ok: false, error: 'เฉพาะเจ้าของห้อง' });
    if (room.game) return cb({ ok: false, error: 'เกมเริ่มแล้ว' });
    const s = room.settings;
    if (typeof msg.hideMoney === 'boolean') s.hideMoney = msg.hideMoney;
    if (msg.stopSec) s.stopSec = Math.min(20, Math.max(3, Number(msg.stopSec) || 6));
    if (msg.cooldown !== undefined) s.cooldown = Math.min(3, Math.max(0, Math.floor(Number(msg.cooldown)) || 0));
    if (msg.variants && typeof msg.variants === 'object') for (const [k, v] of Object.entries(msg.variants)) if (k in VARIANTS) s.variants[k] = !!v;
    if (typeof msg.stackStops === 'boolean') s.stackStops = msg.stackStops;
    if (msg.closeSec) s.closeSec = Math.min(20, Math.max(3, Number(msg.closeSec) || 5));
    cb({ ok: true }); broadcast(room);
  }));

  socket.on('start', guard((msg, cb) => {
    if (member.pid !== room.hostPid) return cb({ ok: false, error: 'เฉพาะเจ้าของห้องเริ่มเกมได้' });
    if (room.game && room.game.phase !== 'over') return cb({ ok: false, error: 'เกมเริ่มไปแล้ว' });
    const seats = (msg.players && Array.isArray(msg.players) ? msg.players : room.members.map(m => m.pid))
      .map(pid => room.members.find(m => m.pid === pid)).filter(Boolean);
    if (seats.length < 3 || seats.length > 6) return cb({ ok: false, error: 'ต้องมีผู้เล่น 3–6 คน' });
    // สุ่มที่นั่ง
    for (let i = seats.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [seats[i], seats[j]] = [seats[j], seats[i]]; }
    room.game = new Game(seats.map(m => ({ id: m.pid, name: m.name })), {
      seed: crypto.randomInt(2 ** 31), hideMoney: room.settings.hideMoney,
      stopMs: room.settings.stopSec * 1000, closeMs: room.settings.closeSec * 1000,
      cooldownRounds: room.settings.cooldown ?? 0,
      variants: room.settings.variants,
      stackStops: room.settings.stackStops !== false,
    });
    cb({ ok: true }); broadcast(room);
  }));

  socket.on('lobby', guard((msg, cb) => {
    if (member.pid !== room.hostPid) return cb({ ok: false, error: 'เฉพาะเจ้าของห้อง' });
    if (room.game && room.game.phase !== 'over' && !msg.force) return cb({ ok: false, error: 'เกมยังไม่จบ' });
    room.game = null;
    cb({ ok: true }); broadcast(room);
  }));

  socket.on('kick', guard((msg, cb) => {
    if (member.pid !== room.hostPid) return cb({ ok: false, error: 'เฉพาะเจ้าของห้อง' });
    if (room.game) return cb({ ok: false, error: 'เตะได้เฉพาะตอนอยู่ในล็อบบี้' });
    const m = room.members.find(x => x.pid === msg.pid);
    if (!m || m === member) return cb({ ok: false, error: 'เตะไม่ได้' });
    room.members = room.members.filter(x => x !== m);
    for (const sid of m.sockets) io.to(sid).emit('kicked');
    cb({ ok: true }); broadcast(room);
  }));

  // ออกจากห้อง: อยู่ในล็อบบี้ = ลบชื่อออก, กลางเกม = แค่ออก (ที่นั่งยังอยู่ กลับมาได้)
  socket.on('leave', guard((msg, cb) => {
    const r = room; const m = member;
    m.sockets.delete(socket.id);
    room = null; member = null;
    const seated = r.game && r.game.phase !== 'over' && r.game.players.some(p => p.id === m.pid);
    if (!seated && !m.sockets.size) {
      r.members = r.members.filter(x => x !== m);
      if (r.hostPid === m.pid) r.hostPid = r.members.length ? r.members[0].pid : null;
      if (!r.members.length) rooms.delete(r.code);
    }
    cb({ ok: true });
    if (rooms.has(r.code)) broadcast(r);
  }));

  socket.on('act', guard((msg, cb) => {
    if (!room.game) return cb({ ok: false, error: 'เกมยังไม่เริ่ม' });
    if (!room.game.players.some(p => p.id === member.pid)) return cb({ ok: false, error: 'คุณเป็นผู้ชม' });
    const res = room.game.act(member.pid, msg);
    cb(res);
    if (res.ok) broadcast(room);
  }));

  socket.on('chat', guard((msg, cb) => {
    const text = String(msg.text || '').trim().slice(0, 300);
    if (!text) return cb({ ok: false });
    room.chat.push({ seq: room.chat.length + 1, t: Date.now(), pid: member.pid, name: member.name, text });
    if (room.chat.length > 300) room.chat.splice(0, room.chat.length - 300);
    cb({ ok: true }); broadcast(room);
  }));

  socket.on('disconnect', () => {
    if (member) { member.sockets.delete(socket.id); if (room) broadcast(room); }
  });
});

// นาฬิกาของเกม: ตัดสินช่วง STOP / นับถอยหลังปิดดีล
setInterval(() => {
  const now = Date.now();
  for (const [code, r] of rooms) {
    if (r.game && r.game.tick()) broadcast(r);
    const anyone = r.members.some(m => m.sockets.size);
    if (anyone) r.lastActive = now;
    else if (now - r.lastActive > 6 * 3600 * 1000) rooms.delete(code);
  }
}, 150);

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`\n  ฉันคือบอส! พร้อมแล้ว → http://localhost:${PORT}`);
    console.log(publicUrl ? '  ลิงก์ให้เพื่อน: ' + publicUrl + '\n' : '  กำลังเปิด tunnel ให้เพื่อนต่างที่...\n');
    startTunnel();
  });
}

module.exports = { server, rooms };
