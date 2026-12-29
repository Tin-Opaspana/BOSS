// ทดสอบผ่าน socket จริง: 3 คนเข้าห้อง เริ่มเกม เปิดดีล ต่อรอง ปิดดีล + ทดสอบ reconnect
process.env.PORT = process.env.PORT || '3999';
const assert = require('assert');
const { io } = require('socket.io-client');
const { server } = require('../server');
const { BOARD } = require('../game');

const URL = 'http://localhost:' + process.env.PORT;
const wait = ms => new Promise(r => setTimeout(r, ms));

function client(name) {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  const c = { s, name, st: null };
  s.on('state', st => { c.st = st; });
  c.emit = (ev, d) => new Promise(res => s.emit(ev, d, res));
  c.act = a => c.emit('act', a);
  return c;
}
async function until(fn, ms = 3000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return; await wait(20); }
  throw new Error('timeout waiting');
}

(async () => {
  await new Promise(r => server.listen(process.env.PORT, r));
  const a = client('อัน'), b = client('บี'), c = client('ซี');
  const r1 = await a.emit('create', { name: 'อัน' });
  assert(r1.ok && r1.code.length === 4);
  const jb = await b.emit('join', { code: r1.code, name: 'บี' }); assert(jb.ok);
  assert((await c.emit('join', { code: r1.code.toLowerCase(), name: 'ซี' })).ok);
  assert(!(await b.emit('start', {})).ok, 'non-host cannot start');
  assert((await a.emit('start', {})).ok);
  await until(() => a.st && a.st.game && b.st.game && c.st.game);

  const byId = {}; for (const x of [a, b, c]) byId[x.st.me] = x;
  let g = a.st.game;
  // มือคนอื่นต้องไม่รั่ว
  assert.strictEqual(g.me.hand.length, 5);
  assert(!('hand' in g.players[0]));
  assert(g.players.every(p => p.id === a.st.me || p.money === null), 'money hidden');

  // วางมาร์กเกอร์
  const placer = byId[g.placer];
  assert(!(await byId[g.turn === g.placer ? g.players.find(p => p.id !== g.placer).id : g.turn].act({ type: 'placeMarker', space: 0 })).ok);
  // หาช่องที่ใช้ 2 ตระกูลบังคับ (ช่อง 1: R,B)
  assert((await placer.act({ type: 'placeMarker', space: 0 })).ok);
  await until(() => a.st.game.phase === 'turn');
  g = a.st.game;
  const cur = byId[g.turn];
  assert((await cur.act({ type: 'startDeal' })).ok);
  await until(() => cur.st.game.phase === 'negotiation');
  g = cur.st.game;
  const sp = BOARD[g.neg.space];
  // ให้คนที่ถือป้ายตระกูลที่ขาด เสนอขาย แล้วบอสรับ
  for (const clan of sp.must) {
    if (g.neg.coverage.used[clan]) continue;
    const owner = g.players.find(p => p.placards.includes(clan));
    if (!owner || owner.id === cur.st.me) continue;
    const r = await byId[owner.id].act({ type: 'offer', clan, price: { kind: 'div', amount: 1 } });
    assert(r.ok, r.error);
    await until(() => cur.st.game.neg.offers.some(o => o.clan === clan));
    const off = cur.st.game.neg.offers.find(o => o.clan === clan);
    assert((await cur.act({ type: 'accept', offerId: off.id })).ok);
    await until(() => cur.st.game.neg.agreements.some(x => x.clan === clan));
  }
  g = cur.st.game;
  if (g.neg.coverage.ok) {
    assert((await cur.act({ type: 'close' })).ok);
    await until(() => cur.st.game.neg && cur.st.game.neg.closing);
    // คนอื่นกดไม่ค้าน → ปิดทันที
    for (const x of [a, b, c]) if (x !== cur) await x.act({ type: 'pass' });
    await until(() => cur.st.game.phase === 'turn');
    assert.strictEqual(cur.st.game.dealsMade, 1);
    const payout = sp.div * 2000000;
    const myMoney = cur.st.game.me.money;
    const paid = (sp.must.filter(c2 => !cur.st.game.players.find(p => p.id === cur.st.me).placards.includes(c2)).length) * 2000000;
    assert.strictEqual(myMoney, payout - paid, 'boss money ' + myMoney);
    console.log('deal closed: boss got', myMoney);
  } else {
    console.log('coverage not ok (pool placard) — testing fail path');
    assert((await cur.act({ type: 'fail' })).ok);
  }

  // ทดสอบ Boss card + STOP window ผ่าน timer จริง (ถ้ามีการ์ด)
  // reconnect: b หลุดแล้วกลับมาด้วย token เดิม
  const tokenB = jb.token;
  b.s.disconnect();
  await until(() => a.st.room.members.some(m => !m.connected));
  const b2 = client('บี');
  const rj = await b2.emit('join', { code: r1.code, token: tokenB });
  assert(rj.ok);
  await until(() => b2.st && b2.st.game && b2.st.game.me);
  assert.strictEqual(b2.st.me, b.st.me, 'same seat after reconnect');
  console.log('reconnect ok');

  // แชท
  await a.emit('chat', { text: 'ขอ 2 ปันผลนะ <b>' });
  await until(() => c.st.chat.length === 1);
  assert.strictEqual(c.st.chat[0].text, 'ขอ 2 ปันผลนะ <b>');

  for (const x of [a, b2, c]) x.s.disconnect();
  server.close();
  console.log('socket test passed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
