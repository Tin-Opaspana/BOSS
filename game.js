// =====================================================================
//  ฉันคือบอส! (I'm the Boss) — game engine
//  เขียนตามคู่มือ I'm the Boss! ฉบับ Eagle-Gryphon 2023 / อย่าซ่ากับบอส! (Siam Board Games)
//  Engine นี้ไม่รู้จัก socket — server เรียก act() / tick() แล้วส่ง view ให้แต่ละคน
// =====================================================================

const CLANS = ['R', 'B', 'Y', 'G', 'O', 'P'];

// ทีมนักลงทุน 6 ทีม เรียกตามสีเหมือนคู่มือ ใช้สัญลักษณ์แทนไอคอน
const CLAN_INFO = {
  R: { sym: '♥', name: 'แดง', color: '#c8382e' },
  B: { sym: '♠', name: 'ฟ้า', color: '#2d7fc4' },
  Y: { sym: '★', name: 'เหลือง', color: '#d9a514' },
  G: { sym: '♣', name: 'เขียว', color: '#2e8b57' },
  O: { sym: '♦', name: 'ส้ม', color: '#e07b24' },
  P: { sym: '▲', name: 'ม่วง', color: '#8e3b8c' },
};

// กระดาน 16 ช่อง: must = ทีมที่ต้องมี (ไอคอนแถวบน), pick = ต้องมีเพิ่มอีก n ทีมจากรายการ (แถวล่าง)
// ตามคู่มือ: ดีลใช้ 2–5 ทีม และจำนวนปันผล = จำนวนทีม + 1 (2 ทีม ×3, 3 ทีม ×4, 5 ทีม ×6)
// ช่องที่ 16 คือช่องตัวอย่างในคู่มือ (แดง เหลือง ฟ้า + อีก 2 จาก ส้ม ม่วง เขียว)
const BOARD = [
  { must: ['R', 'B'], pick: null },
  { must: ['O'], pick: { n: 2, from: ['R', 'Y', 'G', 'P'] } },
  { must: ['G', 'P'], pick: null },
  { must: ['R', 'Y', 'O', 'P'], pick: null },
  { must: ['Y'], pick: { n: 1, from: ['G', 'O'] } },
  { must: ['B', 'Y', 'G'], pick: null },
  { must: ['P', 'O'], pick: { n: 2, from: ['R', 'B', 'G'] } },
  { must: [], pick: { n: 3, from: CLANS } },
  { must: ['R', 'G', 'O'], pick: { n: 1, from: ['B', 'Y'] } },
  { must: ['Y', 'P'], pick: null },
  { must: ['B'], pick: { n: 3, from: ['Y', 'G', 'O', 'P'] } },
  { must: ['G'], pick: { n: 1, from: ['R', 'B'] } },
  { must: ['R', 'B', 'G', 'O', 'P'], pick: null },
  { must: ['O', 'Y'], pick: { n: 3, from: ['R', 'B', 'G', 'P'] } },
  { must: ['B', 'P'], pick: { n: 1, from: ['R', 'O'] } },
  { must: ['R', 'Y', 'B'], pick: { n: 2, from: ['O', 'P', 'G'] } },
].map((s, i) => {
  const count = s.must.length + (s.pick ? s.pick.n : 0);
  return { id: i, must: s.must, pick: s.pick, investors: count, div: count + 1 };
});

// แผ่นป้ายดีล 15 ใบ: value = มูลค่าต่อ 1 ปันผล (ล้านดอลลาร์)
// จากคู่มือ: #1 = $2M, #6 = $3M, #13 = $5M — ใบอื่นประมาณให้ขึ้นแบบขั้นบันได
// end = หน้าลูกเต๋าหลังแผ่นป้าย: #10 = 1, #11 = 1–2 (ตามตัวอย่างในคู่มือ), #13 = 1–4 … #15 จบแน่นอน
const DEAL_VALUES = [2, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 5, 5, 6];
const DEAL_CARDS = DEAL_VALUES.map((v, i) => {
  const n = i + 1;
  let end = [];
  if (n >= 10 && n < 15) end = [1, 2, 3, 4, 5].slice(0, n - 9);
  if (n === 15) end = [1, 2, 3, 4, 5, 6];
  return { n, value: v * 1000000, end };
});

// กติกาพิเศษในคู่มือ (หน้า 5) — ปิดทั้งหมดเป็นค่าเริ่มต้น
const VARIANTS = {
  fixedOrder: 'ลำดับเล่นไม่เปลี่ยนเมื่อมีคนใช้การ์ดบอส',
  mustDeal10: 'ใครเริ่มตาโดยถือการ์ด 10 ใบขึ้นไป ต้องเปิดดีล (ห้ามจั่ว)',
  mustJoin: 'จะได้เงินจากดีล ต้องเป็นบอสหรือเคยลงการ์ดในดีลนั้น',
  drawByPlacards: 'จั่วตามจำนวนแผ่นป้าย: ไม่มี 4 / 1 แผ่น 3 / 2 แผ่น 2 / 3+ แผ่น 1 ใบ',
  min4ToDeal: 'ถือการ์ดน้อยกว่า 4 ใบ เปิดดีลไม่ได้',
  limit10: 'ตั้งแต่ดีลที่ 10 ถือการ์ดได้ไม่เกิน 10 ใบ',
  shortGame: 'เกมสั้น: เอาแผ่นป้ายดีล #3 #6 #9 ออก',
};

const HAND_LIMIT = 12;

function buildDeck() {
  const deck = [];
  let k = 0;
  const add = (type, clan = null) => deck.push({ id: 'c' + (k++), type, clan });
  for (const c of CLANS) for (let i = 0; i < 4; i++) add('clan', c);     // 24
  for (const c of CLANS) for (let i = 0; i < 3; i++) add('travel', c);   // 18
  for (let i = 0; i < 3; i++) add('travel', null);                       // 3 (สีเทา ใช้ได้ทุกทีม)
  for (let i = 0; i < 33; i++) add('recruit');                           // 33
  for (let i = 0; i < 10; i++) add('boss');                              // 10
  for (let i = 0; i < 10; i++) add('stop');                              // 10
  return deck; // 98 ใบ
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// เว้นวรรคซ้อนให้เหลืออันเดียว (ชื่อทีมมีช่องว่างครอบไว้)
function norm(t) { return String(t).replace(/\s{2,}/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').trim(); }

// แสดงเงินแบบสั้น: $2M, $12.5M, $800,000
function money(n) {
  n = Number(n);
  if (Math.abs(n) >= 1000000) return '$' + (Math.round(n / 100000) / 10).toLocaleString('en-US') + 'M';
  return '$' + n.toLocaleString('en-US');
}

class GameError extends Error {}
function fail(msg) { throw new GameError(msg); }

class Game {
  /**
   * @param {Array<{id:string,name:string}>} players  ลำดับที่นั่ง (ตามเข็มนาฬิกา)
   * @param {object} opts { seed, now, stopMs, closeMs, hideMoney }
   */
  constructor(players, opts = {}) {
    if (players.length < 3 || players.length > 6) fail('ต้องมีผู้เล่น 3–6 คน');
    this.rng = mulberry32(opts.seed ?? (Date.now() & 0xffffffff));
    this.now = opts.now || (() => Date.now());
    this.stopMs = opts.stopMs ?? 6000;
    this.closeMs = opts.closeMs ?? 5000;
    this.hideMoney = opts.hideMoney ?? true;
    // ใช้การ์ดป่วน (ไปเดินทาง/บอส/ซื้อตัว) แล้วต้องพักกี่รอบ (1 รอบ = ทุกคนได้เล่นคนละตา) — 0 = ไม่จำกัดแบบต้นฉบับ
    this.cooldownRounds = opts.cooldownRounds ?? 0;
    // หยุดทับหยุดได้ (กติกาบ้าน — คู่มือห้าม)
    this.stackStops = opts.stackStops ?? true;
    this.turnCount = 0;
    this.variants = {};
    for (const k of Object.keys(VARIANTS)) this.variants[k] = !!(opts.variants && opts.variants[k]);
    this.dealCards = this.variants.shortGame ? DEAL_CARDS.filter(c => ![3, 6, 9].includes(c.n)) : DEAL_CARDS.slice();
    this.version = 0;
    this.log = [];
    this.logSeq = 0;
    this.effects = []; // เหตุการณ์ชั่วคราวให้ client เล่นแอนิเมชัน (ตราประทับ)
    this.effectSeq = 0;

    this.players = players.map(p => ({ id: p.id, name: p.name, hand: [], money: 0, placards: [] }));

    // แจกป้ายนักลงทุน
    const clans = this.shuffle(CLANS.slice());
    const n = this.players.length;
    if (n === 3) {
      this.players.forEach((p, i) => { p.placards = [clans[i * 2], clans[i * 2 + 1]]; });
      this.pool = [];
    } else {
      this.players.forEach((p, i) => { p.placards = [clans[i]]; });
      this.pool = clans.slice(n);
    }

    this.deck = this.shuffle(buildDeck());
    this.discard = [];
    for (const p of this.players) p.hand = this.drawCards(5);

    this.closed = {};       // spaceId -> deal card n
    this.dealIndex = 0;     // การ์ดดีลใบบนสุด (index)
    this.dealsMade = 0;
    this.marker = null;
    this.lastRoll = null;
    this.endRoll = null;
    this.pending = null;    // การ์ดที่รอช่วง STOP
    this.neg = null;        // ข้อมูลการเจรจา
    this.winner = null;

    this.turn = Math.floor(this.rng() * n);
    this.phase = 'placeMarker';
    this.placer = (this.turn - 1 + n) % n; // คนทางขวาของผู้เริ่มเป็นคนวางมาร์กเกอร์
    this.turnStartHand = this.players[this.turn].hand.length;
    this.addLog(`${this.players[this.turn].name} ได้เริ่มก่อน — ${this.players[this.placer].name} เลือกช่องวางเหรียญ $`);
  }

  // ---------------------------------------------------------- utils
  shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  die() { return 1 + Math.floor(this.rng() * 6); }
  idx(pid) { return this.players.findIndex(p => p.id === pid); }
  P(pid) { const p = this.players.find(x => x.id === pid); if (!p) fail('ไม่พบผู้เล่น'); return p; }
  name(pid) { return this.P(pid).name; }
  left(i) { return (i + 1) % this.players.length; }
  addLog(text, kind = 'info') { text = norm(text); this.log.push({ seq: ++this.logSeq, t: this.now(), kind, text }); if (this.log.length > 300) this.log.shift(); }
  effect(kind, text) { this.effects.push({ seq: ++this.effectSeq, kind, text, t: this.now() }); if (this.effects.length > 10) this.effects.shift(); }
  clanName(c) { return c ? ` ${CLAN_INFO[c].sym}${CLAN_INFO[c].name} ` : ' ไม่ระบุ '; }
  get dealCard() { return this.dealCards[this.dealIndex]; }
  // ถือการ์ดได้สูงสุด (กติกาพิเศษ: ตั้งแต่ดีลที่ 10 เหลือ 10 ใบ)
  get handLimit() { return this.variants.limit10 && this.dealCard && this.dealCard.n >= 10 ? 10 : HAND_LIMIT; }
  space() { return BOARD[this.marker]; }

  drawCards(k) {
    const out = [];
    for (let i = 0; i < k; i++) {
      if (this.deck.length === 0) {
        if (this.discard.length === 0) break;
        this.deck = this.shuffle(this.discard);
        this.discard = [];
        this.addLog('กองจั่วหมด — สับกองทิ้งเป็นกองจั่วใหม่');
      }
      out.push(this.deck.pop());
    }
    return out;
  }
  takeFromHand(p, cardId) {
    const i = p.hand.findIndex(c => c.id === cardId);
    if (i < 0) fail('ไม่มีการ์ดใบนี้ในมือ');
    return p.hand.splice(i, 1)[0];
  }
  peekHand(p, cardId) {
    const c = p.hand.find(c => c.id === cardId);
    if (!c) fail('ไม่มีการ์ดใบนี้ในมือ');
    return c;
  }
  placardOwner(clan) {
    const p = this.players.find(p => p.placards.includes(clan));
    return p ? p.id : null;
  }
  openSpaces() { return BOARD.filter(s => this.closed[s.id] === undefined).map(s => s.id); }
  stepMarker(from, steps) {
    let pos = from;
    let moved = 0;
    while (moved < steps) {
      pos = (pos + 1) % BOARD.length;
      if (this.closed[pos] === undefined) moved++;
    }
    return pos;
  }

  // ---------------------------------------------------------- public API
  act(pid, a) {
    try {
      if (this.phase === 'over') fail('เกมจบแล้ว');
      const p = this.P(pid);
      const fn = this['a_' + a.type];
      if (!fn) fail('ไม่รู้จักคำสั่ง ' + a.type);
      fn.call(this, p, a);
      this.version++;
      return { ok: true };
    } catch (e) {
      if (e instanceof GameError) return { ok: false, error: e.message };
      throw e;
    }
  }

  /** เรียกเป็นระยะ — ตัดสินการ์ดที่รอ STOP และนับถอยหลังปิดดีล */
  tick() {
    let changed = false;
    const now = this.now();
    if (this.pending && now >= this.pending.until) { this.resolvePending(); changed = true; }
    if (!this.pending && this.neg && this.neg.closing && now >= this.neg.closing.until) { this.finalizeDeal(); changed = true; }
    if (changed) this.version++;
    return changed;
  }

  nextTimer() {
    if (this.pending) return this.pending.until;
    if (this.neg && this.neg.closing) return this.neg.closing.until;
    return null;
  }

  // ---------------------------------------------------------- turn actions
  a_placeMarker(p, a) {
    if (this.phase !== 'placeMarker') fail('ตอนนี้ไม่ใช่ช่วงวางเหรียญ');
    if (this.players[this.placer].id !== p.id) fail('ไม่ใช่ตาคุณวางเหรียญ');
    const s = Number(a.space);
    if (!(s >= 0 && s < BOARD.length)) fail('ช่องไม่ถูกต้อง');
    this.marker = s;
    this.phase = 'turn';
    this.addLog(`${p.name} วางเหรียญ $ ที่ช่อง ${s + 1}`);
  }

  requireTurn(p, phases) {
    if (!phases.includes(this.phase)) fail('ตอนนี้ทำแบบนี้ไม่ได้');
    if (this.players[this.turn].id !== p.id) fail('ยังไม่ถึงตาคุณ');
  }

  a_roll(p) {
    this.requireTurn(p, ['turn']);
    const r = this.die();
    this.lastRoll = { by: p.id, value: r, t: this.now() };
    this.marker = this.stepMarker(this.marker, r);
    this.phase = 'afterRoll';
    this.addLog(`${p.name} ทอยได้ ${r} — เหรียญไปที่ช่อง ${this.marker + 1}`);
  }

  drawCount(p) {
    if (!this.variants.drawByPlacards) return 3;
    return Math.max(1, 4 - p.placards.length);
  }

  a_draw(p) {
    this.requireTurn(p, ['afterRoll']);
    if (this.variants.mustDeal10 && this.turnStartHand >= 10) fail('คุณเริ่มตาด้วยการ์ด 10 ใบขึ้นไป ต้องเปิดดีล (กติกาพิเศษ)');
    const got = this.drawCards(this.drawCount(p));
    p.hand.push(...got);
    this.addLog(`${p.name} จั่วการ์ด ${got.length} ใบ`);
    if (p.hand.length > this.handLimit) {
      this.phase = 'discard';
      this.addLog(`${p.name} ถือการ์ดเกิน ${this.handLimit} ใบ ต้องทิ้งการ์ดก่อน`);
    } else {
      this.endTurn(this.turn);
    }
  }

  a_discard(p, a) {
    if (this.phase !== 'discard' || this.players[this.turn].id !== p.id) fail('ตอนนี้ไม่ต้องทิ้งการ์ด');
    if (this.pending) fail('รอให้หมดเวลาหยุดก่อน');
    const ids = a.cardIds || [];
    const need = p.hand.length - this.handLimit;
    if (ids.length !== need) fail(`ต้องทิ้ง ${need} ใบพอดี`);
    if (new Set(ids).size !== ids.length) fail('เลือกการ์ดซ้ำ');
    ids.forEach(id => this.peekHand(p, id));
    ids.forEach(id => this.discard.push(this.takeFromHand(p, id)));
    this.addLog(`${p.name} ทิ้งการ์ด ${ids.length} ใบ`);
    this.endTurn(this.turn);
  }

  endTurn(fromIndex) {
    this.turn = this.left(fromIndex);
    this.phase = 'turn';
    this.turnCount++;
    this.turnStartHand = this.players[this.turn].hand.length;
  }

  // ---------------- พักการ์ดป่วน
  cooldownLeft(p) {
    return Math.max(0, (p.cooldownUntil || 0) - this.turnCount);
  }
  requireCooldown(p) {
    const left = this.cooldownLeft(p);
    if (left > 0) fail(`คุณเพิ่งใช้การ์ดป่วนไป — ใช้ได้อีกทีในอีก ${left} ตา`);
  }
  startCooldown(p) {
    if (this.cooldownRounds > 0) p.cooldownUntil = this.turnCount + this.cooldownRounds * this.players.length;
  }

  // ---------------------------------------------------------- negotiation
  a_startDeal(p) {
    this.requireTurn(p, ['turn', 'afterRoll']);
    if (this.marker === null || this.closed[this.marker] !== undefined) fail('ช่องนี้ปิดไปแล้ว');
    if (this.variants.min4ToDeal && p.hand.length < 4) fail('ถือการ์ดน้อยกว่า 4 ใบ เปิดดีลไม่ได้ (กติกาพิเศษ)');
    this.phase = 'negotiation';
    this.neg = {
      space: this.marker,
      boss: p.id,
      opener: this.turn,  // คนที่เปิดดีล (ใช้กับกติกาพิเศษ ลำดับเล่นไม่เปลี่ยน)
      played: [p.id],     // คนที่ลงการ์ดในดีลนี้แล้ว (บอสนับด้วย)
      table: [],          // การ์ด Clan ที่วางบนโต๊ะ {card, owner}
      travel: {},         // clan -> card (Travel ที่วางบนป้ายนักลงทุน)
      offers: [],         // {id, from, to, provider, clan, price:{kind,amount}}
      agreements: [],     // {id, player, clan, price}
      closing: null,      // {until, passed:[]}
      seq: 0,
    };
    const s = this.space();
    this.addLog(`${p.name}: "มาเจรจากันเถอะ!" — เปิดดีลช่อง ${s.id + 1} (ดีลนี้ได้ ${money(this.payoutTotal())})`, 'deal');
    this.effect('deal', 'มาเจรจากันเถอะ!');
  }

  requireNeg() {
    if (this.phase !== 'negotiation' || !this.neg) fail('ตอนนี้ไม่มีการเจรจา');
  }
  requireNoPending() {
    if (this.pending) fail('รอให้หมดเวลาหยุดของการ์ดก่อนหน้าก่อน');
  }
  isRelevantClan(c) {
    const s = this.space();
    return s.must.includes(c) || (s.pick && s.pick.from.includes(c));
  }
  cancelClosing(reason) {
    if (this.neg && this.neg.closing) {
      this.neg.closing = null;
      this.addLog(`การนับถอยหลังปิดดีลถูกยกเลิก (${reason})`);
    }
  }

  // แหล่งนักลงทุนที่ใช้ได้ของผู้เล่น สำหรับทีม c
  sourceFor(pid, c) {
    const p = this.P(pid);
    if (p.placards.includes(c) && !this.neg.travel[c]) return { kind: 'placard', clan: c };
    const t = this.neg.table.find(t => t.owner === pid && t.card.clan === c);
    if (t) return { kind: 'card', clan: c, cardId: t.card.id };
    return null;
  }

  /** คำนวณว่าดีลครบหรือยัง และใช้แหล่งไหน */
  coverage() {
    const n = this.neg; const s = BOARD[n.space];
    const avail = {}; // clan -> source
    for (const c of CLANS) {
      const own = this.sourceFor(n.boss, c);
      if (own) { avail[c] = { ...own, player: n.boss }; continue; }
      const ag = n.agreements.find(a => a.clan === c && this.sourceFor(a.player, c));
      if (ag) avail[c] = { ...this.sourceFor(ag.player, c), player: ag.player, agreement: ag.id };
    }
    const used = {};
    const missingMust = [];
    for (const c of s.must) { if (avail[c]) used[c] = avail[c]; else missingMust.push(c); }
    let pickHave = 0; let pickNeed = 0;
    if (s.pick) {
      pickNeed = s.pick.n;
      // ใช้ของบอสเองก่อน แล้วค่อยใช้ข้อตกลง
      const cands = s.pick.from.filter(c => avail[c]).sort((a, b) => (avail[a].player === n.boss ? 0 : 1) - (avail[b].player === n.boss ? 0 : 1));
      for (const c of cands.slice(0, pickNeed)) { used[c] = avail[c]; pickHave++; }
    }
    const ok = missingMust.length === 0 && pickHave >= pickNeed;
    return { ok, used, avail, missingMust, pickHave, pickNeed };
  }

  payoutTotal() { return BOARD[this.neg.space].div * this.dealCard.value; }
  priceValue(price) { return price.kind === 'div' ? price.amount * this.dealCard.value : price.amount; }
  owedTotal() { return this.neg.agreements.reduce((s, a) => s + this.priceValue(a.price), 0); }

  // ลบข้อตกลง/ข้อเสนอที่แหล่งนักลงทุนหายไปแล้ว
  revalidate() {
    const n = this.neg; if (!n) return;
    n.agreements = n.agreements.filter(a => {
      if (a.player === n.boss) return false;
      if (a.clan && !this.sourceFor(a.player, a.clan)) {
        this.addLog(`ที่ตกลงไว้กับ ${this.name(a.player)} (${this.clanName(a.clan)}) ใช้ไม่ได้แล้ว — ยกเลิกให้อัตโนมัติ`);
        return false;
      }
      return true;
    });
    n.offers = n.offers.filter(o => {
      if (o.provider === n.boss) return false;
      if (o.from !== n.boss && o.to !== n.boss) return false;
      if (o.clan && !this.sourceFor(o.provider, o.clan)) return false;
      return true;
    });
  }

  a_playClan(p, a) {
    this.requireNeg(); this.requireNoPending();
    const c = this.peekHand(p, a.cardId);
    if (c.type !== 'clan') fail('ไม่ใช่การ์ดทีม');
    if (!this.isRelevantClan(c.clan)) fail('ดีลนี้ไม่ต้องใช้ทีมนี้');
    this.takeFromHand(p, a.cardId);
    this.neg.table.push({ card: c, owner: p.id });
    this.markPlayed(p);
    this.cancelClosing('มีการวางการ์ด');
    this.addLog(`${p.name} ลงการ์ดทีม${this.clanName(c.clan)}บนโต๊ะ`);
  }

  // ---------------- ข้อเสนอ/ข้อตกลง
  a_offer(p, a) {
    this.requireNeg();
    const n = this.neg;
    const isBoss = p.id === n.boss;
    const to = isBoss ? a.to : n.boss;
    const provider = isBoss ? a.to : p.id;
    if (!to || to === p.id) fail('เลือกผู้เล่นที่จะเสนอ');
    this.P(to);
    const clan = a.clan || null;
    if (clan) {
      if (!this.isRelevantClan(clan)) fail('ดีลนี้ไม่ต้องใช้ทีมนี้');
      if (!this.sourceFor(provider, clan)) fail(isBoss ? 'คนนั้นไม่มีทีมนี้ให้ใช้' : 'คุณต้องคุมทีมนี้อยู่ หรือลงการ์ดทีมของทีมนี้บนโต๊ะก่อน');
    }
    if (this.variants.mustJoin && !n.played.includes(provider)) fail(isBoss ? 'คนนั้นยังไม่ได้ลงการ์ดในดีลนี้ เลยรับเงินไม่ได้ (กติกาพิเศษ)' : 'ต้องลงการ์ดในดีลนี้ก่อน ถึงจะรับเงินได้ (กติกาพิเศษ)');
    const kind = a.price && a.price.kind === 'div' ? 'div' : 'cash';
    const amount = Math.floor(Number(a.price && a.price.amount));
    if (!(amount >= 0) || amount > 1000000000) fail('จำนวนเงินไม่ถูกต้อง');
    // ข้อเสนอใหม่ทับข้อเสนอเดิมของคู่เดียวกัน/ทีมเดียวกัน
    n.offers = n.offers.filter(o => !(o.provider === provider && o.clan === clan));
    const o = { id: 'o' + (++n.seq), from: p.id, to, provider, clan, price: { kind, amount } };
    n.offers.push(o);
    this.addLog(`${p.name} เสนอ${isBoss ? 'ให้ ' + this.name(to) : 'บอส'}: ${clan ? 'ให้ใช้' + this.clanName(clan) : 'ขอส่วนแบ่งเฉยๆ'} แลกกับ ${this.priceText(o.price)}`, 'offer');
  }

  priceText(pr) { return money(this.priceValue(pr)); }

  a_accept(p, a) {
    this.requireNeg();
    const n = this.neg;
    const o = n.offers.find(o => o.id === a.offerId);
    if (!o) fail('ข้อเสนอนี้ถูกยกเลิกไปแล้ว');
    if (o.to !== p.id) fail('ข้อเสนอนี้ไม่ได้ส่งถึงคุณ');
    if (this.variants.mustJoin && !this.neg.played.includes(o.provider)) fail(`${this.name(o.provider)} ยังไม่ได้ลงการ์ดในดีลนี้ เลยรับเงินไม่ได้ (กติกาพิเศษ)`);
    n.offers = n.offers.filter(x => x !== o);
    n.agreements = n.agreements.filter(x => !(x.player === o.provider && x.clan === o.clan));
    n.agreements.push({ id: 'a' + (++n.seq), player: o.provider, clan: o.clan, price: o.price });
    this.cancelClosing('มีการตกลงใหม่');
    this.addLog(`ตกลง! ${this.name(o.provider)} ${o.clan ? 'ให้ใช้' + this.clanName(o.clan) : 'ได้ส่วนแบ่ง'} — บอสจะจ่าย ${this.priceText(o.price)}`, 'agree');
  }

  a_decline(p, a) {
    this.requireNeg();
    const n = this.neg;
    const o = n.offers.find(o => o.id === a.offerId);
    if (!o) fail('ไม่พบข้อเสนอนี้');
    if (o.to !== p.id && o.from !== p.id) fail('ไม่ใช่ข้อเสนอของคุณ');
    n.offers = n.offers.filter(x => x !== o);
    this.addLog(`${p.name} ${o.from === p.id ? 'ถอนข้อเสนอ' : 'ปฏิเสธข้อเสนอ'} (${o.clan ? this.clanName(o.clan) : 'ส่วนแบ่ง'} ${this.priceText(o.price)})`);
  }

  a_cancelAgreement(p, a) {
    this.requireNeg();
    const n = this.neg;
    const ag = n.agreements.find(x => x.id === a.agreementId);
    if (!ag) fail('ไม่พบที่ตกลงไว้นี้');
    if (p.id !== n.boss && p.id !== ag.player) fail('ไม่ใช่ที่คุณตกลงไว้');
    n.agreements = n.agreements.filter(x => x !== ag);
    this.cancelClosing('มีคนยกเลิกที่ตกลงไว้');
    this.addLog(`${p.name} ยกเลิกที่ตกลงไว้ (${this.name(ag.player)} · ${ag.clan ? this.clanName(ag.clan) : 'ส่วนแบ่ง'})`, 'warn');
  }

  // ---------------- การ์ดป่วน (เปิดช่วง STOP)
  markPlayed(p) {
    if (this.neg && !this.neg.played.includes(p.id)) this.neg.played.push(p.id);
  }

  openPending(p, kind, cards, payload, text) {
    this.markPlayed(p);
    this.pending = {
      kind, actor: p.id, cards, payload,
      until: this.now() + this.stopMs, passed: [], text: norm(text), stops: [],
    };
    this.cancelClosing('มีการเล่นการ์ด');
  }

  validateTravelTarget(card, target) {
    const n = this.neg;
    if (!target) fail('เลือกเป้าหมาย');
    if (target.kind === 'placard') {
      const c = target.clan;
      if (!CLANS.includes(c)) fail('ทีมไม่ถูกต้อง');
      if (card.clan && card.clan !== c) fail('การ์ดเดินทางใบนี้ใช้กับทีมนี้ไม่ได้');
      if (!this.placardOwner(c)) fail('ทีมนี้ยังไม่มีใครคุม');
      if (n.travel[c]) fail('ทีมนี้ไปเดินทางอยู่แล้ว');
      return { kind: 'placard', clan: c };
    }
    if (target.kind === 'card') {
      const t = n.table.find(t => t.card.id === target.cardId);
      if (!t) fail('ไม่พบการ์ดทีมใบนี้บนโต๊ะ');
      if (card.clan && card.clan !== t.card.clan) fail('การ์ดเดินทางใบนี้ใช้กับทีมนี้ไม่ได้');
      return { kind: 'card', cardId: t.card.id, clan: t.card.clan };
    }
    fail('เป้าหมายไม่ถูกต้อง');
  }

  a_travel(p, a) {
    this.requireNeg(); this.requireNoPending(); this.requireCooldown(p);
    const card = this.peekHand(p, a.cardId);
    if (card.type !== 'travel') fail('ไม่ใช่การ์ดเดินทาง');
    const target = this.validateTravelTarget(card, a.target);
    this.takeFromHand(p, a.cardId);
    const who = target.kind === 'placard' ? `${this.clanName(target.clan)} (ของ ${this.name(this.placardOwner(target.clan))})`
      : `การ์ดทีม${this.clanName(target.clan)} ของ ${this.name(this.neg.table.find(t => t.card.id === target.cardId).owner)}`;
    const text = `${p.name} ส่ง${who}ไปเดินทาง!`;
    this.openPending(p, 'travel', [card], target, text);
    this.startCooldown(p);
    this.addLog(text + ' (ใครมีหยุดกดได้)', 'card');
    this.effect('travel', 'เดินทาง!');
  }

  a_boss(p, a) {
    this.requireNeg(); this.requireNoPending(); this.requireCooldown(p);
    if (p.id === this.neg.boss) fail('คุณเป็นบอสอยู่แล้ว');
    const card = this.peekHand(p, a.cardId);
    if (card.type !== 'boss') fail('ไม่ใช่การ์ดบอส');
    this.takeFromHand(p, a.cardId);
    const text = `${p.name}: "อย่าซ่ากับบอส!" (แย่งเป็นบอส)`;
    this.openPending(p, 'boss', [card], { prev: this.neg.boss }, text);
    this.startCooldown(p);
    this.addLog(text + ' (ใครมีหยุดกดได้)', 'card');
    this.effect('boss', 'อย่าซ่ากับบอส!');
  }

  recruitTargets(pid) {
    if (this.pool.length) return this.pool.slice();
    return CLANS.filter(c => { const o = this.placardOwner(c); return o && o !== pid; });
  }

  takeRecruitCards(p, ids) {
    if (!Array.isArray(ids) || ids.length !== 3 || new Set(ids).size !== 3) fail('ต้องเลือกการ์ดซื้อตัว 3 ใบ');
    ids.forEach(id => { if (this.peekHand(p, id).type !== 'recruit') fail('ต้องเป็นการ์ดซื้อตัวทั้ง 3 ใบ'); });
    return ids.map(id => this.takeFromHand(p, id));
  }

  a_recruit(p, a) {
    const atLimit = this.phase === 'discard' && this.players[this.turn].id === p.id;
    if (!atLimit) { this.requireNeg(); this.requireCooldown(p); }
    this.requireNoPending();
    const c = a.clan;
    if (!this.recruitTargets(p.id).includes(c)) fail(this.pool.length ? 'ต้องซื้อทีมที่ยังไม่มีใครคุมก่อน' : 'เลือกทีมของคนอื่น');
    const cards = this.takeRecruitCards(p, a.cardIds);
    const from = this.placardOwner(c);
    const text = `${p.name} ซื้อตัว${this.clanName(c)}${from ? 'ไปจาก ' + this.name(from) : ' (ยังไม่มีใครคุม)'}`;
    this.openPending(p, 'recruit', cards, { clan: c }, text);
    if (!atLimit) this.startCooldown(p);
    this.addLog(text + ' (ใครมีหยุดกดได้)', 'card');
    this.effect('recruit', 'ซื้อตัว!');
  }

  // คนที่เล่นการ์ดล่าสุดในสาย (การ์ดใหญ่ หรือหยุดใบล่าสุด) — คนนี้หยุดตัวเองไม่ได้
  lastPlayer(pd) {
    return pd.stops.length ? pd.stops[pd.stops.length - 1].by : pd.actor;
  }
  // จำนวนหยุดเป็นเลขคี่ = การ์ดใหญ่ถูกยกเลิกอยู่
  isCanceled(pd) { return pd.stops.length % 2 === 1; }

  a_stop(p, a) {
    const pd = this.pending;
    if (!pd) fail('ตอนนี้ไม่มีอะไรให้หยุด');
    if (this.lastPlayer(pd) === p.id) fail('หยุดการ์ดตัวเองไม่ได้');
    if (pd.stops.length && !this.stackStops) fail('ใช้หยุดทับหยุดไม่ได้');
    const card = this.peekHand(p, a.cardId);
    if (card.type !== 'stop') fail('ไม่ใช่การ์ดหยุด');
    this.takeFromHand(p, a.cardId);
    this.markPlayed(p);
    this.effect('stop', 'หยุด!');
    if (!this.stackStops) {
      // แบบคู่มือ: หยุดแล้วจบเลย
      this.pending = null;
      this.discard.push(card, ...pd.cards);
      this.addLog(`หยุด! ${p.name} ยกเลิก: ${pd.text}`, 'stop');
      this.checkDiscardDone();
      return;
    }
    // หยุดทับหยุดได้: ต่อสาย แล้วเปิดเวลาให้คนอื่นหยุดทับอีก
    pd.stops.push({ by: p.id, card });
    pd.passed = [];
    pd.until = this.now() + this.stopMs;
    this.addLog(this.isCanceled(pd)
      ? `หยุด! ${p.name} ยกเลิก: ${pd.text}`
      : `หยุดทับ! ${p.name} ยกเลิกการหยุด — การ์ดของ ${this.name(pd.actor)} กลับมามีผล`, 'stop');
  }

  // ช่วงทิ้งการ์ด: ถ้าการ์ดในมือไม่เกินแล้ว (เช่นเล่น Recruitment ไป 3 ใบ) ให้จบตา
  checkDiscardDone() {
    if (this.phase === 'discard' && !this.pending && this.players[this.turn].hand.length <= this.handLimit) this.endTurn(this.turn);
  }

  a_pass(p) {
    if (this.pending) {
      const last = this.lastPlayer(this.pending);
      if (p.id === last) fail('รอคนอื่นตัดสินใจ');
      if (!this.pending.passed.includes(p.id)) this.pending.passed.push(p.id);
      const others = this.players.filter(x => x.id !== last).length;
      if (this.pending.passed.length >= others) this.resolvePending();
      return;
    }
    if (this.neg && this.neg.closing) {
      if (p.id === this.neg.boss) fail('รอคนอื่น');
      if (!this.neg.closing.passed.includes(p.id)) this.neg.closing.passed.push(p.id);
      if (this.neg.closing.passed.length >= this.players.length - 1) this.finalizeDeal();
      return;
    }
    fail('ไม่มีอะไรให้ผ่าน');
  }

  resolvePending() {
    const pd = this.pending; this.pending = null;
    if (!pd) return;
    const stopCards = pd.stops.map(s => s.card);
    if (this.isCanceled(pd)) {
      this.discard.push(...stopCards, ...pd.cards);
      this.addLog(`ถูกหยุด — ไม่มีผล: ${pd.text}`, 'stop');
      this.checkDiscardDone();
      return;
    }
    this.discard.push(...stopCards);
    const actor = this.P(pd.actor);
    if (pd.kind === 'travel') {
      const n = this.neg;
      if (!n) { this.discard.push(...pd.cards); return; }
      const tg = pd.payload;
      if (tg.kind === 'placard') {
        if (n.travel[tg.clan] || !this.placardOwner(tg.clan)) { this.discard.push(...pd.cards); this.addLog('การ์ดเดินทางไม่มีผล (เป้าหมายเปลี่ยนไปแล้ว)'); }
        else { n.travel[tg.clan] = pd.cards[0]; this.addLog(`${this.clanName(tg.clan)} ไปเดินทางแล้ว — ใช้ในดีลนี้ไม่ได้`, 'card'); }
      } else {
        const i = n.table.findIndex(t => t.card.id === tg.cardId);
        if (i >= 0) { const t = n.table.splice(i, 1)[0]; this.discard.push(t.card, ...pd.cards); this.addLog(`การ์ดทีม${this.clanName(t.card.clan)} ของ ${this.name(t.owner)} ไปเดินทาง — ทิ้งการ์ดทั้งคู่`, 'card'); }
        else { this.discard.push(...pd.cards); }
      }
      this.revalidate();
    } else if (pd.kind === 'boss') {
      const n = this.neg;
      this.discard.push(...pd.cards);
      if (!n) return;
      const prev = n.boss;
      n.boss = actor.id;
      // ข้อตกลงเดิมกลายเป็นข้อเสนอถึงบอสคนใหม่ (จะรับต่อหรือคุยใหม่ก็ได้)
      const carried = n.agreements.filter(a => a.player !== actor.id);
      n.agreements = [];
      n.offers = carried.map(a => ({ id: 'o' + (++n.seq), from: a.player, to: actor.id, provider: a.player, clan: a.clan, price: a.price }));
      this.revalidate();
      this.addLog(`${actor.name} เป็นบอสคนใหม่ (แทน ${this.name(prev)}) — ที่ตกลงกับบอสเก่าไว้ ต้องให้บอสใหม่กดรับอีกรอบ`, 'boss');
    } else if (pd.kind === 'recruit') {
      this.discard.push(...pd.cards);
      const c = pd.payload.clan;
      const from = this.placardOwner(c);
      if (from) this.P(from).placards = this.P(from).placards.filter(x => x !== c);
      else this.pool = this.pool.filter(x => x !== c);
      actor.placards.push(c);
      this.addLog(`${actor.name} ได้คุม${this.clanName(c)}แล้ว`, 'card');
      if (this.neg) this.revalidate();
      this.checkDiscardDone();
    }
  }

  // ---------------- ปิดดีล / ล้มดีล
  a_close(p) {
    this.requireNeg(); this.requireNoPending();
    const n = this.neg;
    if (p.id !== n.boss) fail('เฉพาะบอสเท่านั้นที่ปิดดีลได้');
    if (n.closing) fail('กำลังนับถอยหลังอยู่');
    const cov = this.coverage();
    if (!cov.ok) fail('ทีมยังไม่ครบ');
    const boss = this.P(n.boss);
    if (this.owedTotal() > boss.money + this.payoutTotal()) fail('เงินไม่พอจ่ายตามที่ตกลงไว้');
    n.closing = { until: this.now() + this.closeMs, passed: [] };
    this.addLog(`${p.name}: "จะปิดดีลแล้วนะ!" — ใครจะป่วนต้องรีบ`, 'deal');
  }

  a_cancelClose(p) {
    this.requireNeg();
    if (p.id !== this.neg.boss) fail('เฉพาะบอส');
    this.cancelClosing('บอสขอคุยต่อ');
  }

  finalizeDeal() {
    const n = this.neg;
    if (!n || !n.closing) return;
    n.closing = null;
    const cov = this.coverage();
    const boss = this.P(n.boss);
    if (!cov.ok) { this.addLog('ปิดดีลไม่ได้ — ทีมไม่ครบแล้ว', 'warn'); return; }
    const payout = this.payoutTotal();
    const owed = this.owedTotal();
    if (owed > boss.money + payout) { this.addLog('ปิดดีลไม่ได้ — เงินไม่พอจ่าย', 'warn'); return; }

    const card = this.dealCard;
    boss.money += payout;
    const lines = [];
    for (const ag of n.agreements) {
      const v = this.priceValue(ag.price);
      boss.money -= v; this.P(ag.player).money += v;
      lines.push(`${this.name(ag.player)} ${money(v)}`);
    }
    // การ์ด Clan ที่ถูกใช้ทิ้ง ที่ไม่ได้ใช้คืนมือ
    const usedCardIds = new Set(Object.values(cov.used).filter(u => u.kind === 'card').map(u => u.cardId));
    for (const t of n.table) {
      if (usedCardIds.has(t.card.id)) this.discard.push(t.card);
      else this.P(t.owner).hand.push(t.card);
    }
    for (const c of Object.keys(n.travel)) this.discard.push(n.travel[c]);

    this.closed[n.space] = card.n;
    this.dealIndex++;
    this.dealsMade++;
    this.addLog(`ปิดดีลสำเร็จ! ${boss.name} ได้ ${money(payout)} จากธนาคาร${lines.length ? ' แล้วจ่ายให้ ' + lines.join(', ') : ''}`, 'closed');
    this.effect('closed', 'Deal!');
    const nextFrom = this.nextFrom(n);
    this.neg = null;

    // จบเกม? (ทอยหลังวางแผ่นป้ายดีล #10 เป็นต้นไป, หมดแผ่นป้าย = จบ)
    if (this.dealIndex >= this.dealCards.length) return this.gameOver('แผ่นป้ายดีลหมดแล้ว');
    if (card.n >= 10) {
      const r = this.die();
      this.endRoll = { deal: card.n, value: r, end: card.end };
      if (card.end.includes(r)) { this.addLog(`${boss.name} ทอยเช็กจบเกมได้ ${r} — ตรงกับหลังการ์ดดีล ${card.n} (${card.end.join(',')})`); return this.gameOver('ลูกเต๋าตรงกับหลังการ์ดดีล'); }
      this.addLog(`ทอยเช็กจบเกมได้ ${r} — ไม่ตรง (${card.end.join(',')}) เล่นต่อ`);
    }
    if (!this.openSpaces().length) return this.gameOver('ไม่มีดีลเหลือ');
    this.marker = this.stepMarker(this.marker, 1);
    this.endTurn(nextFrom);
  }

  // ตาถัดไปนับจากใคร: ปกติคือบอสคนสุดท้าย / กติกาพิเศษ: คนที่เปิดดีล
  nextFrom(n) {
    return this.variants.fixedOrder ? n.opener : this.idx(n.boss);
  }

  a_fail(p) {
    this.requireNeg(); this.requireNoPending();
    const n = this.neg;
    if (p.id !== n.boss) fail('เฉพาะบอสเท่านั้นที่ประกาศล้มดีลได้');
    for (const t of n.table) this.P(t.owner).hand.push(t.card);
    for (const c of Object.keys(n.travel)) this.discard.push(n.travel[c]);
    this.addLog(`${p.name} ยกเลิกดีล — ช่อง ${n.space + 1} ยังว่างอยู่`, 'warn');
    const nextFrom = this.nextFrom(n);
    this.neg = null;
    this.endTurn(nextFrom);
  }

  gameOver(reason) {
    this.phase = 'over';
    const max = Math.max(...this.players.map(p => p.money));
    this.winner = this.players.filter(p => p.money === max).map(p => p.id);
    this.addLog(`จบเกม (${reason}) — ผู้ชนะ: ${this.winner.map(id => this.name(id)).join(', ')} ด้วยเงิน ${money(max)}`, 'closed');
    this.effect('over', 'จบเกม');
  }

  // ---------------------------------------------------------- view
  viewFor(pid) {
    const me = this.players.find(p => p.id === pid);
    const over = this.phase === 'over';
    const n = this.neg;
    let negView = null;
    if (n) {
      const cov = this.coverage();
      negView = {
        space: n.space,
        boss: n.boss,
        table: n.table.map(t => ({ card: t.card, owner: t.owner })),
        travel: Object.fromEntries(Object.entries(n.travel).map(([c, card]) => [c, card.id])),
        offers: n.offers,
        agreements: n.agreements,
        closing: n.closing,
        coverage: { ok: cov.ok, used: cov.used, missingMust: cov.missingMust, pickHave: cov.pickHave, pickNeed: cov.pickNeed },
        payout: this.payoutTotal(),
        owed: this.owedTotal(),
      };
    }
    return {
      v: this.version,
      serverNow: this.now(),
      phase: this.phase,
      turn: this.players[this.turn].id,
      placer: this.phase === 'placeMarker' ? this.players[this.placer].id : null,
      marker: this.marker,
      closed: this.closed,
      dealIndex: this.dealIndex,
      dealsMade: this.dealsMade,
      dealCard: this.dealCard || null,
      deckCount: this.deck.length,
      discardCount: this.discard.length,
      lastRoll: this.lastRoll,
      endRoll: this.endRoll,
      pool: this.pool,
      hideMoney: this.hideMoney,
      stopMs: this.stopMs,
      closeMs: this.closeMs,
      players: this.players.map(p => ({
        id: p.id, name: p.name, placards: p.placards, handCount: p.hand.length, cooldown: this.cooldownLeft(p),
        money: (!this.hideMoney || over || p.id === pid) ? p.money : null,
      })),
      me: me ? { id: me.id, hand: me.hand, money: me.money, recruitTargets: this.recruitTargets(me.id), cooldown: this.cooldownLeft(me) } : null,
      cooldownRounds: this.cooldownRounds,
      handLimit: this.handLimit,
      variants: this.variants,
      dealTotal: this.dealCards.length,
      drawCount: me ? this.drawCount(me) : 3,
      mustDeal: !!(this.variants.mustDeal10 && this.turnStartHand >= 10),
      pending: this.pending ? { kind: this.pending.kind, actor: this.pending.actor, until: this.pending.until, passed: this.pending.passed, text: this.pending.text, payload: this.pending.payload, stops: this.pending.stops.map(s => s.by), last: this.lastPlayer(this.pending), canceled: this.isCanceled(this.pending) } : null,
      stackStops: this.stackStops,
      neg: negView,
      winner: this.winner,
      log: this.log.slice(-120),
      effects: this.effects,
    };
  }
}

module.exports = { Game, BOARD, DEAL_CARDS, CLANS, CLAN_INFO, HAND_LIMIT, VARIANTS, buildDeck, money };
