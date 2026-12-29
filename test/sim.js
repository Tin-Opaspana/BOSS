// สุ่มเล่นหลายพันเกมด้วยบอทมั่วๆ เพื่อตรวจว่ากติกาไม่พัง (การ์ดไม่หาย เกมจบได้ ฯลฯ)
const { Game, CLANS, BOARD } = require('../game');
const assert = require('assert');

function rngf(seed) { let a = seed; return () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; }; }

function countCards(g) {
  let n = g.deck.length + g.discard.length;
  for (const p of g.players) n += p.hand.length;
  if (g.neg) n += g.neg.table.length + Object.keys(g.neg.travel).length;
  if (g.pending) n += g.pending.cards.length + g.pending.stops.length;
  return n;
}
function check(g) {
  assert.strictEqual(countCards(g), 98, 'card count');
  const pl = g.players.flatMap(p => p.placards).concat(g.pool);
  assert.strictEqual(pl.length, 6); assert.strictEqual(new Set(pl).size, 6);
  for (const p of g.players) assert(p.money >= 0, 'money negative');
  const ids = new Set();
  const all = [...g.deck, ...g.discard, ...g.players.flatMap(p => p.hand)];
  if (g.neg) { all.push(...g.neg.table.map(t => t.card), ...Object.values(g.neg.travel)); }
  if (g.pending) all.push(...g.pending.cards, ...g.pending.stops.map(s => s.card));
  for (const c of all) { assert(!ids.has(c.id), 'dup card ' + c.id); ids.add(c.id); }
}

const stats = { games: 0, deals: 0, fails: 0, stops: 0, bossSwaps: 0, recruits: 0, travels: 0, actions: 0, errors: 0, endByDie: 0 };

function runGame(seed, nPlayers) {
  let now = 0;
  const r = rngf(seed);
  const pick = a => a[Math.floor(r() * a.length)];
  const players = Array.from({ length: nPlayers }, (_, i) => ({ id: 'p' + i, name: 'P' + i }));
  const variants = process.env.ALLV ? Object.fromEntries(Object.keys(require('../game').VARIANTS).map(k => [k, (seed >> Object.keys(require('../game').VARIANTS).indexOf(k)) & 1])) : {};
  const g = new Game(players, { seed, now: () => now, stopMs: 3000, closeMs: 2000, variants });
  let guard = 0, lastV = -1, still = 0;
  while (g.phase !== 'over') {
    // deadlock จริง = state ไม่ขยับเลยนานๆ ; เกมยาวเพราะบอทโง่ = นับเป็น long
    if (g.version === lastV) { if (++still > 3000) { console.log(g.phase, g.pending, g.log.slice(-10).map(l => l.text)); throw new Error('deadlock seed ' + seed); } } else { still = 0; lastV = g.version; }
    if (++guard > 200000) { stats.long = (stats.long || 0) + 1; return; }
    check(g);
    const tryAct = (pid, a) => { stats.actions++; const res = g.act(pid, a); if (!res.ok) stats.errors++; return res; };
    if (g.phase === 'placeMarker') { tryAct(g.players[g.placer].id, { type: 'placeMarker', space: Math.floor(r() * 16) }); continue; }
    const cur = g.players[g.turn];
    if (g.pending) {
      // มีโอกาสมีคน STOP
      for (const p of g.players) {
        if (p.id === g.lastPlayer(g.pending)) continue;
        const st = p.hand.find(c => c.type === 'stop');
        if (st && r() < 0.3) { if (tryAct(p.id, { type: 'stop', cardId: st.id }).ok) stats.stops++; break; }
      }
      if (g.pending && r() < 0.5) { now += 3500; g.tick(); }
      else if (g.pending) { const actor = g.lastPlayer(g.pending); for (const p of g.players) if (p.id !== actor && g.pending) tryAct(p.id, { type: 'pass' }); }
      continue;
    }
    if (g.phase === 'turn') { tryAct(cur.id, { type: r() < 0.35 ? 'startDeal' : 'roll' }); continue; }
    if (g.phase === 'afterRoll') { tryAct(cur.id, { type: r() < 0.5 ? 'startDeal' : 'draw' }); continue; }
    if (g.phase === 'discard') {
      const recs = cur.hand.filter(c => c.type === 'recruit');
      if (recs.length >= 3 && r() < 0.3) {
        const t = g.recruitTargets(cur.id);
        if (t.length && tryAct(cur.id, { type: 'recruit', cardIds: recs.slice(0, 3).map(c => c.id), clan: pick(t) }).ok) stats.recruits++;
        continue;
      }
      const need = cur.hand.length - g.handLimit;
      tryAct(cur.id, { type: 'discard', cardIds: cur.hand.slice(0, need).map(c => c.id) });
      continue;
    }
    if (g.phase === 'negotiation') {
      const n = g.neg;
      if (n.closing) {
        if (r() < 0.15) { // มีคนป่วนตอนนับถอยหลัง
          const p = pick(g.players); const b = p.hand.find(c => c.type === 'boss');
          if (b && p.id !== n.boss) { if (tryAct(p.id, { type: 'boss', cardId: b.id }).ok) stats.bossSwaps++; continue; }
        }
        if (r() < 0.5) { now += 2500; g.tick(); } else for (const p of g.players) if (p.id !== n.boss && g.neg && g.neg.closing) tryAct(p.id, { type: 'pass' });
        if (g.phase !== 'negotiation') stats.deals++;
        continue;
      }
      const roll = r();
      const p = pick(g.players);
      const sp = BOARD[n.space];
      const rel = c => sp.must.includes(c) || (sp.pick && sp.pick.from.includes(c));
      if (roll < 0.2) {
        const c = p.hand.find(c => c.type === 'clan' && rel(c.clan));
        if (c) tryAct(p.id, { type: 'playClan', cardId: c.id });
      } else if (roll < 0.45) {
        // ผู้เล่นเสนอตระกูลที่มี
        if (p.id !== n.boss) {
          const clans = CLANS.filter(c => rel(c) && g.sourceFor(p.id, c));
          if (clans.length) tryAct(p.id, { type: 'offer', clan: pick(clans), price: { kind: r() < 0.5 ? 'div' : 'cash', amount: Math.floor(r() * 3) * (r() < .5 ? 1 : 1000) } });
          else if (r() < 0.2) tryAct(p.id, { type: 'offer', clan: null, price: { kind: 'cash', amount: 1000 } });
        } else {
          const other = pick(g.players.filter(x => x.id !== n.boss));
          const clans = CLANS.filter(c => rel(c) && g.sourceFor(other.id, c));
          if (clans.length) tryAct(p.id, { type: 'offer', to: other.id, clan: pick(clans), price: { kind: 'div', amount: 1 } });
        }
      } else if (roll < 0.65) {
        const offs = n.offers.filter(o => o.to);
        if (offs.length) { const o = pick(offs); tryAct(o.to, { type: r() < 0.85 ? 'accept' : 'decline', offerId: o.id }); }
      } else if (roll < 0.72) {
        const t = p.hand.find(c => c.type === 'travel');
        if (t) {
          const targets = [];
          for (const c of CLANS) if ((!t.clan || t.clan === c) && g.placardOwner(c) && !n.travel[c]) targets.push({ kind: 'placard', clan: c });
          for (const tc of n.table) if (!t.clan || t.clan === tc.card.clan) targets.push({ kind: 'card', cardId: tc.card.id });
          if (targets.length && tryAct(p.id, { type: 'travel', cardId: t.id, target: pick(targets) }).ok) stats.travels++;
        }
      } else if (roll < 0.76) {
        const b = p.hand.find(c => c.type === 'boss');
        if (b && p.id !== n.boss && tryAct(p.id, { type: 'boss', cardId: b.id }).ok) stats.bossSwaps++;
      } else if (roll < 0.79) {
        const recs = p.hand.filter(c => c.type === 'recruit');
        const t = g.recruitTargets(p.id);
        if (recs.length >= 3 && t.length && tryAct(p.id, { type: 'recruit', cardIds: recs.slice(0, 3).map(c => c.id), clan: pick(t) }).ok) stats.recruits++;
      } else if (roll < 0.83 && n.agreements.length) {
        tryAct(n.boss, { type: 'cancelAgreement', agreementId: pick(n.agreements).id });
      } else if (roll < 0.95) {
        tryAct(n.boss, { type: 'close' });
      } else {
        if (tryAct(n.boss, { type: 'fail' }).ok) stats.fails++;
      }
    }
  }
  check(g);
  if (g.endRoll && g.dealsMade < 15) stats.endByDie++;
  assert(g.winner && g.winner.length >= 1);
  stats.games++;
  // view ต้อง serialize ได้และไม่รั่วมือคนอื่น
  for (const p of g.players) { const v = JSON.parse(JSON.stringify(g.viewFor(p.id))); assert(!('hand' in v.players[0])); }
}

const N = Number(process.argv[2] || 3000);
for (let s = 1; s <= N; s++) runGame(s, 3 + (s % 4));
console.log(stats);
