/* ฉันคือบอส! — client */
(() => {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // เงินแบบสั้น: $2M, $12.5M
  const fmt = n => { n = Number(n); return Math.abs(n) >= 1e6 ? '$' + (Math.round(n / 1e5) / 10).toLocaleString('en-US') + 'M' : '$' + n.toLocaleString('en-US'); };
  // ตำแหน่งช่องบนขอบตาราง 5×5 (ตามเข็มนาฬิกา เริ่มมุมซ้ายบน)
  const RING = [];
  for (let c = 0; c < 5; c++) RING.push([1, c + 1]);
  for (let r = 1; r < 5; r++) RING.push([r + 1, 5]);
  for (let c = 3; c >= 0; c--) RING.push([5, c + 1]);
  for (let r = 3; r >= 1; r--) RING.push([r + 1, 1]);

  let STATIC = null;
  let S = { room: null, me: null, game: null, chat: [] };
  let clockOffset = 0;
  const sel = new Set();
  let lastEffect = null;
  let lastRollT = null;
  let offerForm = { key: '', clan: '', amount: 1, to: '' };

  const socket = io();
  const SESSION_KEY = 'itb_session';
  const NAME_KEY = 'itb_name';
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ไม่เป็นไร */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ไม่เป็นไร */ } },
  };

  // ------------------------------------------------------------ helpers
  const sym = c => STATIC.CLAN_INFO[c].sym;
  const clanName = c => STATIC.CLAN_INFO[c].sym + STATIC.CLAN_INFO[c].name;
  const chip = (c, cls = '') => `<span class="chip ${c} ${cls}" title="${esc(clanName(c))}">${sym(c)}</span>`;
  const G = () => S.game;
  const player = id => G().players.find(p => p.id === id);
  const pname = id => (player(id) || S.room.members.find(m => m.pid === id) || { name: '?' }).name;
  const isMe = id => id === S.me;
  const relevant = (space, c) => space.must.includes(c) || (space.pick && space.pick.from.includes(c));
  const now = () => Date.now() + clockOffset;
  const priceText = p => fmt(p.kind === 'div' ? p.amount * ((G() && G().dealCard) ? G().dealCard.value : 0) : p.amount);

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600);
  }
  function emit(ev, data) {
    return new Promise(res => socket.emit(ev, data, r => { if (r && !r.ok && r.error) toast(r.error); res(r || {}); }));
  }
  const act = a => emit('act', a);

  function show(screen) {
    for (const s of ['home', 'lobby', 'game']) $('#screen-' + s).hidden = s !== screen;
  }

  // ------------------------------------------------------------ home
  $('#in-name').value = store.get(NAME_KEY) || '';
  const urlRoom = new URLSearchParams(location.search).get('room');
  if (urlRoom) $('#in-code').value = urlRoom.toUpperCase();

  function needName() {
    const n = $('#in-name').value.trim();
    if (!n) { $('#home-err').textContent = 'ใส่ชื่อก่อนนะ'; $('#in-name').focus(); return null; }
    store.set(NAME_KEY, n);
    return n;
  }
  $('#btn-create').onclick = async () => {
    const name = needName(); if (!name) return;
    const r = await emit('create', { name });
    if (r.ok) { store.set(SESSION_KEY, { code: r.code, token: r.token }); history.replaceState(null, '', '?room=' + r.code); }
  };
  async function join(code, name) {
    const sess = store.get(SESSION_KEY);
    const token = sess && sess.code === code ? sess.token : null;
    const r = await emit('join', { code, name, token });
    if (r.ok) { store.set(SESSION_KEY, { code: r.code, token: r.token }); history.replaceState(null, '', '?room=' + r.code); }
    else $('#home-err').textContent = r.error || 'เข้าห้องไม่ได้';
    return r;
  }
  $('#btn-join').onclick = () => {
    const name = needName(); if (!name) return;
    const code = $('#in-code').value.trim().toUpperCase();
    if (code.length !== 4) { $('#home-err').textContent = 'รหัสห้องมี 4 ตัว'; return; }
    join(code, name);
  };
  $('#in-code').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btn-join').click(); });

  socket.on('connect', () => {
    const sess = store.get(SESSION_KEY);
    const cur = new URLSearchParams(location.search).get('room');
    const code = cur ? cur.toUpperCase() : null;
    if (sess && code === sess.code) {
      socket.emit('join', { code: sess.code, token: sess.token, name: store.get(NAME_KEY) }, r => {
        if (!r.ok) { store.del(SESSION_KEY); show('home'); }
      });
    } else if (!S.room) show('home');
  });
  socket.on('kicked', () => { store.del(SESSION_KEY); S = { room: null, me: null, game: null, chat: [] }; show('home'); toast('คุณถูกเชิญออกจากห้อง'); });

  socket.on('state', st => {
    S = st;
    if (st.game) clockOffset = st.game.serverNow - Date.now();
    render();
  });

  // ออกจากห้อง / กลับล็อบบี้
  document.querySelectorAll('[data-leave]').forEach(b => b.addEventListener('click', async () => {
    const inGame = S.game && S.game.phase !== 'over' && S.game.me;
    if (!confirm(inGame ? 'ออกจากห้อง? ที่นั่งของคุณยังอยู่ เปิดลิงก์ห้องเดิมเพื่อกลับมาเล่นต่อได้' : 'ออกจากห้องนี้?')) return;
    await emit('leave', {});
    if (!inGame) store.del(SESSION_KEY);
    S = { room: null, me: null, game: null, chat: [] };
    history.replaceState(null, '', location.pathname);
    show('home');
  }));
  $('#btn-to-lobby').onclick = () => {
    if (confirm('จบเกมนี้แล้วพาทุกคนกลับล็อบบี้? เงินและกระดานจะหายหมด')) emit('lobby', { force: true });
  };

  document.querySelectorAll('[data-open-rules]').forEach(b => b.addEventListener('click', () => $('#dlg-rules').showModal()));

  // ------------------------------------------------------------ lobby
  function renderLobby() {
    const r = S.room; const host = r.host === S.me;
    $('#lobby-code').textContent = r.code;
    renderInvite();
    $('#lobby-members').innerHTML = r.members.map(m => `
      <li><span class="dot ${m.connected ? '' : 'off'}"></span>
        <span>${esc(m.name)}</span>
        ${m.pid === r.host ? '<span class="tag">เจ้าของห้อง</span>' : ''}
        ${m.pid === S.me ? '<span class="tag">คุณ</span>' : ''}
        ${host && m.pid !== S.me ? `<button class="link" data-kick="${m.pid}">เชิญออก</button>` : ''}
      </li>`).join('');
    const s = r.settings;
    $('#lobby-settings').innerHTML = host ? `
      <label><input type="checkbox" id="set-hide" ${s.hideMoney ? 'checked' : ''}> ซ่อนยอดเงินของคนอื่น (ตามกติกา)</label>
      <label>เวลากดหยุด <select id="set-stop">${[4, 6, 8, 10, 15].map(v => `<option ${v === s.stopSec ? 'selected' : ''}>${v}</option>`).join('')}</select> วินาที</label>
      <label><input type="checkbox" id="set-stack" ${s.stackStops !== false ? 'checked' : ''}> ใช้การ์ดหยุดทับการ์ดหยุดได้ (คู่มือไม่อนุญาต)</label>
      <fieldset class="variants"><legend>กติกาพิเศษ (จากคู่มือ)</legend>
        ${Object.entries(STATIC.VARIANTS).map(([k, t]) => `<label><input type="checkbox" data-variant="${k}" ${s.variants && s.variants[k] ? 'checked' : ''}> ${esc(t)}</label>`).join('')}
      </fieldset>
      <label>ใช้การ์ดป่วนแล้วต้องพัก <select id="set-cool">${[[0, 'ไม่ต้องพัก (แบบต้นฉบับ)'], [1, '1 รอบ'], [2, '2 รอบ'], [3, '3 รอบ']].map(([v, t]) => `<option value="${v}" ${v === (s.cooldown ?? 0) ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>นับถอยหลังปิดดีล <select id="set-close">${[3, 5, 8, 10].map(v => `<option ${v === s.closeSec ? 'selected' : ''}>${v}</option>`).join('')}</select> วินาที</label>`
      : `<span class="muted">ซ่อนเงิน: ${s.hideMoney ? 'ใช่' : 'ไม่'} · เวลาหยุด ${s.stopSec} วิ · หยุดทับหยุด${s.stackStops !== false ? 'ได้' : 'ไม่ได้'} · ปิดดีล ${s.closeSec} วิ · พักการ์ดป่วน ${s.cooldown ? s.cooldown + ' รอบ' : 'ไม่ต้องพัก'}</span>
        ${s.variants && Object.keys(s.variants).some(k => s.variants[k]) ? `<span class="muted">กติกาพิเศษ: ${Object.keys(s.variants).filter(k => s.variants[k]).map(k => esc(STATIC.VARIANTS[k])).join(' / ')}</span>` : ''}`;
    const n = r.members.length;
    $('#lobby-hint').textContent = n < 3 ? `ต้องมีอย่างน้อย 3 คน (ตอนนี้ ${n})` : n > 6 ? `เล่นได้สูงสุด 6 คน — 6 คนแรกจะได้เล่น ที่เหลือเป็นผู้ชม` : host ? 'พร้อมแล้วกดเริ่มเกมได้เลย' : 'รอเจ้าของห้องกดเริ่ม';
    $('#btn-start').hidden = !host;
    $('#btn-start').disabled = n < 3;
    $('#lobby-members').querySelectorAll('[data-kick]').forEach(b => b.onclick = () => emit('kick', { pid: b.dataset.kick }));
    if (host) {
      $('#set-hide').onchange = e => emit('settings', { hideMoney: e.target.checked });
      $('#set-stop').onchange = e => emit('settings', { stopSec: Number(e.target.value) });
      $('#set-close').onchange = e => emit('settings', { closeSec: Number(e.target.value) });
      $('#set-cool').onchange = e => emit('settings', { cooldown: Number(e.target.value) });
      $('#set-stack').onchange = e => emit('settings', { stackStops: e.target.checked });
      document.querySelectorAll('[data-variant]').forEach(c => c.onchange = () => emit('settings', { variants: { [c.dataset.variant]: c.checked } }));
    }
  }
  $('#btn-start').onclick = () => emit('start', { players: S.room.members.slice(0, 6).map(m => m.pid) });

  // ---- ลิงก์ชวนเพื่อน: ถ้าเปิดจาก localhost ต้องใช้ลิงก์ Cloudflare แทน ไม่งั้นเพื่อนเข้าไม่ได้
  const isLocal = /^(localhost|127\.|\[?::1\]?$|0\.0\.0\.0|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname);
  let tunnel = { url: null, state: 'off' };
  async function pollTunnel() {
    try { tunnel = await (await fetch('/api/public-url')).json(); } catch { /* ลองใหม่รอบหน้า */ }
    if (S.room && !S.game) renderInvite();
    if (isLocal && (tunnel.state === 'starting' || tunnel.state === 'connecting')) setTimeout(pollTunnel, 1500);
  }
  if (isLocal) pollTunnel();
  function inviteLink() {
    if (!S.room) return null;
    const base = isLocal ? tunnel.url : location.origin;
    return base ? base + '/?room=' + S.room.code : null;
  }
  function renderInvite() {
    const el = $('#lobby-link'); const link = inviteLink();
    if (link && tunnel.state === 'unverified') el.innerHTML = `ลิงก์ให้เพื่อน (ยังทดสอบจากเครื่องนี้ไม่ผ่าน ลองส่งไปก่อน): <a href="${esc(link)}" target="_blank" rel="noopener">${esc(link)}</a>`;
    else if (link) el.innerHTML = `ลิงก์ให้เพื่อน: <a href="${esc(link)}" target="_blank" rel="noopener">${esc(link)}</a>`;
    else if (tunnel.state === 'disabled') el.textContent = 'ปิด tunnel ไว้ (TUNNEL=off) — เพื่อนต้องอยู่ Wi-Fi เดียวกัน';
    else if (tunnel.state === 'connecting') el.textContent = 'ได้ลิงก์แล้ว กำลังทดสอบว่าเพื่อนเข้าได้จริง… (ไม่เกิน 1 นาที)';
    else if (tunnel.state === 'starting' || tunnel.state === 'off') el.textContent = 'กำลังเปิดลิงก์ Cloudflare ให้เพื่อน… (ประมาณ 5–20 วินาที)';
    else el.innerHTML = '<span class="err">เปิดลิงก์ Cloudflare ไม่สำเร็จ — เพื่อนต่างที่ยังเข้าไม่ได้ ดูข้อความในหน้าต่างที่รันเกม</span>';
    $('#btn-copy').disabled = !link;
  }
  $('#btn-copy').onclick = async () => {
    const link = inviteLink(); if (!link) return;
    try { await navigator.clipboard.writeText(link); toast('คัดลอกลิงก์แล้ว — ถ้าเพื่อนเปิดไม่ได้ทันที รอ 20 วินาทีแล้วลองใหม่'); } catch { prompt('คัดลอกลิงก์นี้', link); }
  };

  // ------------------------------------------------------------ main render
  function render() {
    if (!STATIC) return;
    if (!S.room) return show('home');
    if (!S.game) { show('lobby'); return renderLobby(); }
    show('game');
    const g = G();
    document.body.classList.toggle('spectating', !g.me);
    // ล้างการเลือกการ์ดที่ไม่อยู่ในมือแล้ว
    const handIds = new Set(g.me ? g.me.hand.map(c => c.id) : []);
    for (const id of [...sel]) if (!handIds.has(id)) sel.delete(id);
    renderTop(); renderBoard(); renderDesk(); renderNeg(); renderPlayers(); renderFeed(); renderHand(); renderBanner(); playEffects();
  }

  function renderTop() {
    const g = G();
    const dc = g.dealCard;
    $('#top-stats').innerHTML = `
      <span>ดีลที่ปิดแล้ว <b>${g.dealsMade}</b>/${g.dealTotal}</span>
      <span title="การ์ดทั้งหมด 98 ใบ = กองจั่ว + กองทิ้ง + ในมือทุกคน + บนโต๊ะ">กองจั่ว <b>${g.deckCount}</b> · กองทิ้ง <b>${g.discardCount}</b> · ในมือทุกคน <b>${g.players.reduce((a, p) => a + p.handCount, 0)}</b></span>`;
    $('#top-room').textContent = 'ห้อง ' + S.room.code;
    $('#btn-to-lobby').hidden = S.room.host !== S.me || G().phase === 'over';
  }

  // ------------------------------------------------------------ board
  function renderBoard() {
    const g = G(); const board = $('#board');
    const desk = $('#desk');
    board.querySelectorAll('.space').forEach(e => e.remove());
    const placing = g.phase === 'placeMarker' && isMe(g.placer);
    STATIC.BOARD.forEach((s, i) => {
      const [r, c] = RING[i];
      const el = document.createElement(placing ? 'button' : 'div');
      el.className = 'space';
      el.style.gridRow = r; el.style.gridColumn = c;
      const closedN = g.closed[i];
      if (closedN !== undefined) el.classList.add('closed');
      if (g.marker === i) el.classList.add('marker');
      if (g.neg && g.neg.space === i) el.classList.add('dealing');
      if (placing) { el.classList.add('pickable'); el.onclick = () => act({ type: 'placeMarker', space: i }); el.setAttribute('aria-label', 'วางเหรียญที่ช่อง ' + (i + 1)); }
      el.innerHTML = `
        <span class="no"><span>${i + 1}</span><span>${s.investors} ทีม</span></span>
        <span class="req">${s.must.map(c => chip(c)).join('')}
          ${s.pick ? `<span class="pickset">+${s.pick.n}: ${s.pick.from.map(c => chip(c, 'small')).join('')}</span>` : ''}</span>
        <span class="div">${g.dealCard ? fmt(s.div * g.dealCard.value) : ''}</span>
        ${closedN !== undefined ? `<span class="closed-stamp"><span>ปิดแล้ว #${closedN}</span></span>` : ''}`;
      board.insertBefore(el, desk);
    });
  }

  function renderDesk() {
    const g = G(); const d = $('#desk');
    const dc = g.dealCard;
    const cur = g.turn; const mine = isMe(cur);
    const dieHtml = g.lastRoll ? `<div class="die ${g.lastRoll.t !== lastRollT ? 'roll' : ''}" title="ทอยล่าสุดโดย ${esc(pname(g.lastRoll.by))}">${g.lastRoll.value}</div>` : '';
    if (g.lastRoll) lastRollT = g.lastRoll.t;
    const stack = `<div class="dealstack">
        <div class="dealcard"><div class="lbl">ดีลที่</div><div class="val">#${dc ? dc.n : 15}</div><div class="lbl">ยิ่งหลังๆ ยิ่งได้เงินเยอะ${dc && dc.n >= 10 ? ' · ปิดแล้วทอยเช็กจบเกม' : ''}</div></div>
        ${dieHtml}
      </div>`;
    let body = '';
    if (g.phase === 'over') {
      const ranked = g.players.slice().sort((a, b) => b.money - a.money);
      body = `<div class="gameover"><h2>จบเกม! ${g.winner.map(id => esc(pname(id))).join(' & ')} ชนะ</h2>
        <ol>${ranked.map(p => `<li>${esc(p.name)} — <b>${fmt(p.money)}</b></li>`).join('')}</ol>
        ${S.room.host === S.me ? '<div class="row"><button class="btn primary" id="btn-again">เล่นอีกรอบ</button></div>' : '<p class="muted">รอเจ้าของห้องกดเล่นอีกรอบ</p>'}</div>`;
    } else if (g.phase === 'placeMarker') {
      body = isMe(g.placer) ? `<h2>เลือกช่องวางเหรียญ $</h2><p>แตะช่องไหนก็ได้บนกระดาน แล้ว ${esc(pname(cur))} จะเริ่มเล่นก่อน</p>`
        : `<h2>รอ ${esc(pname(g.placer))} วางเหรียญ $</h2><p>คนเริ่มก่อนคือ ${esc(pname(cur))}</p>`;
    } else if (g.phase === 'negotiation') {
      body = `<h2>กำลังคุยดีลช่อง ${g.neg.space + 1}</h2><p>บอสคือ <b>${esc(pname(g.neg.boss))}</b> — ต่อรองได้ที่กล่องดีล</p>`;
    } else if (g.phase === 'discard') {
      body = mine ? `<h2>การ์ดเกิน ${g.handLimit} ใบ</h2><p>เลือกการ์ดที่จะทิ้ง ${g.me.hand.length - g.handLimit} ใบ (หรือใช้การ์ดซื้อตัว 3 ใบก็ได้)</p>`
        : `<h2>${esc(pname(cur))} กำลังทิ้งการ์ด</h2>`;
    } else if (mine) {
      const s = STATIC.BOARD[g.marker];
      body = `<h2>ตาของคุณ</h2>
        <p>เหรียญอยู่ช่อง ${g.marker + 1}: ต้องใช้ ${s.must.map(c => chip(c)).join(' ')} ${s.pick ? `+ อีก ${s.pick.n} จาก ${s.pick.from.map(c => chip(c, 'small')).join('')}` : ''} ได้ ${fmt(s.div * dc.value)}</p>
        <p class="muted">ทำดีลช่องนี้ หรือ${g.phase === 'turn' ? 'ทอยเต๋าเดินไปช่องอื่น' : 'จั่วการ์ดเก็บไว้ก่อน'}</p>
        <div class="row">
          <button class="btn primary" id="btn-deal">ทำดีลช่องนี้</button>
          ${g.phase === 'turn' ? '<button class="btn" id="btn-roll">ทอยเต๋า</button>' : g.mustDeal ? '' : `<button class="btn" id="btn-draw">จั่วการ์ด ${g.drawCount} ใบ</button>`}
        </div>
        ${g.mustDeal ? `<p class="muted">คุณเริ่มตาด้วยการ์ด 10 ใบขึ้นไป ต้องเปิดดีล (กติกาพิเศษ)</p>` : ''}
        <div>
        </div>`;
    } else {
      body = `<h2>ตาของ ${esc(pname(cur))}</h2><p>${g.phase === 'afterRoll' ? 'ทอยแล้ว กำลังเลือกว่าจะทำดีลหรือจั่วการ์ด' : 'กำลังเลือกว่าจะทำดีลหรือทอยเต๋า'}</p>`;
    }
    d.innerHTML = stack + body;
    const on = (id, fn) => { const b = $('#' + id); if (b) b.onclick = fn; };
    on('btn-deal', () => act({ type: 'startDeal' }));
    on('btn-roll', () => act({ type: 'roll' }));
    on('btn-draw', () => act({ type: 'draw' }));
    on('btn-again', () => emit('lobby', {}));
  }

  // ------------------------------------------------------------ negotiation panel
  function sourcesOf(pid) {
    // ทีมที่ผู้เล่นคนนี้ "ให้ร่วมดีล" ได้ตอนนี้
    const g = G(); const n = g.neg; const p = player(pid);
    const out = new Set();
    for (const c of p.placards) if (!n.travel[c]) out.add(c);
    for (const t of n.table) if (t.owner === pid) out.add(t.card.clan);
    return [...out].filter(c => relevant(STATIC.BOARD[n.space], c));
  }

  function renderNeg() {
    const g = G(); const n = g.neg; const box = $('#neg');
    $('.board-col').classList.toggle('negotiating', !!n);
    if (!n) { box.hidden = true; offerForm.key = ''; return; }
    box.hidden = false;
    const s = STATIC.BOARD[n.space];
    const cov = n.coverage;
    const amBoss = isMe(n.boss);
    const owner = c => { const p = g.players.find(p => p.placards.includes(c)); return p ? p.name : 'ยังไม่มีใครคุม'; };
    const status = c => {
      const u = cov.used[c];
      if (u) return `<span class="st-ok">✓ ได้จาก ${esc(pname(u.player))}${u.kind === 'card' ? ' (การ์ดทีม)' : ''}</span>`;
      if (n.travel[c]) return `<span class="st-no">ไปเดินทางอยู่</span> <span class="muted">(${esc(owner(c))} คุม)</span>`;
      return `<span class="st-no">ยังขาด</span> <span class="muted">(${esc(owner(c))} คุม)</span>`;
    };
    const req = [
      ...s.must.map(c => `<li>${chip(c, (cov.used[c] ? 'ok' : '') + (n.travel[c] ? ' away' : ''))} ${status(c)}</li>`),
      ...(s.pick ? [`<li><b>อีก ${s.pick.n} ทีมจาก</b> ${s.pick.from.map(c => chip(c, (cov.used[c] ? 'ok' : '') + (n.travel[c] ? ' away' : ''))).join(' ')}
         <span class="${cov.pickHave >= cov.pickNeed ? 'st-ok' : 'st-no'}">มีแล้ว ${cov.pickHave}/${cov.pickNeed}</span></li>`] : []),
    ].join('');

    const tableByOwner = {};
    for (const t of n.table) (tableByOwner[t.owner] ||= []).push(t.card.clan);
    const tableHtml = Object.keys(tableByOwner).length || Object.keys(n.travel).length
      ? `<ul class="items">${Object.entries(tableByOwner).map(([pid, cs]) => `<li><span class="grow">${esc(pname(pid))}</span> ${cs.map(c => chip(c)).join('')}</li>`).join('')}
         ${Object.keys(n.travel).map(c => `<li>${chip(c, 'away')} <span class="grow">ไปเดินทางอยู่</span></li>`).join('')}</ul>`
      : '<p class="empty">ยังไม่มีใครลงการ์ดทีม</p>';

    const offerLine = o => {
      const toMe = isMe(o.to); const fromMe = isMe(o.from);
      const what = o.clan ? `ให้ใช้ ${chip(o.clan)}` : 'ขอส่วนแบ่งเฉยๆ';
      const dir = isMe(n.boss) && !fromMe ? `${esc(pname(o.from))} เสนอ` : fromMe ? `คุณเสนอ${amBoss ? 'ให้ ' + esc(pname(o.to)) : ''}` : `${esc(pname(o.from))} → ${esc(pname(o.to))}`;
      return `<li class="${toMe || fromMe ? 'mine' : ''}"><span class="grow">${dir}: ${what}</span> <span class="price">${priceText(o.price)}</span>
        ${toMe ? `<button class="btn small money" data-accept="${o.id}">ตกลง</button><button class="btn small" data-decline="${o.id}">ไม่เอา</button>` : ''}
        ${fromMe ? `<button class="link" data-decline="${o.id}">ยกเลิก</button>` : ''}</li>`;
    };
    const agLine = a => `<li class="${isMe(a.player) ? 'mine' : ''}"><span class="grow">${esc(pname(a.player))}: ${a.clan ? 'ให้ใช้ ' + chip(a.clan) : 'ส่วนแบ่งเฉยๆ'}</span>
        <span class="price">${priceText(a.price)}</span>${amBoss || isMe(a.player) ? `<button class="link" data-cancel="${a.id}">ยกเลิก</button>` : ''}</li>`;

    const net = n.payout - n.owed;
    // บอกสั้นๆ ว่าตอนนี้คนนี้ควรทำอะไร
    let guide = '';
    if (!g.me) guide = 'คุณกำลังดูอยู่';
    else if (amBoss) guide = cov.ok ? 'ทีมครบแล้ว! กด “ปิดดีล” ได้เลย' : 'คุณเป็นบอส: หาทีมให้ครบ — ใช้ของตัวเอง ลงการ์ดทีม หรือรอเพื่อนเสนอแล้วกด “ตกลง”';
    else if (sourcesOf(S.me).length) guide = 'คุณมีทีมที่บอสต้องใช้ — เรียกเงินบอสได้ที่ช่องด้านล่าง';
    else guide = 'ดีลนี้ไม่ใช้ทีมของคุณ — ขอส่วนแบ่งเฉยๆ ได้ หรือใช้การ์ดป่วน (เดินทาง / บอส / ซื้อตัว)';
    offerForm.focused = offerForm.node && offerForm.node.contains(document.activeElement) ? document.activeElement : null;
    box.innerHTML = `
      <div class="neg-head">
        <h2>ดีลช่อง ${n.space + 1} · บอส ${esc(pname(n.boss))}${amBoss ? ' (คุณ)' : ''}</h2>
        <span class="neg-sum">ดีลนี้ได้ <b>${fmt(n.payout)}</b> · สัญญาจะจ่ายเพื่อน <b>${fmt(n.owed)}</b> · บอสเหลือ <b>${fmt(net)}</b></span>
      </div>
      <p class="guide">${guide}</p>
      <div class="two">
        <div><h3>ทีมที่ต้องใช้</h3><ul class="reqlist">${req}</ul></div>
        <div><h3>การ์ดบนโต๊ะ</h3>${tableHtml}</div>
      </div>
      <div class="two">
        <div><h3>รอตอบ</h3>${n.offers.length ? `<ul class="items">${n.offers.map(offerLine).join('')}</ul>` : '<p class="empty">ยังไม่มีใครเสนอ</p>'}</div>
        <div><h3>ตกลงแล้ว</h3>${n.agreements.length ? `<ul class="items">${n.agreements.map(agLine).join('')}</ul>` : '<p class="empty">ยังไม่มีใครตกลง</p>'}</div>
      </div>
      <div id="offer-slot"></div>
      ${amBoss ? `<div class="boss-actions">
          <button class="btn money" id="btn-close" ${cov.ok && !g.pending && !n.closing ? '' : 'disabled'}>ปิดดีล</button>
          <button class="btn danger" id="btn-fail" ${g.pending ? 'disabled' : ''}>ยกเลิกดีล</button>
          <span class="muted">${cov.ok ? 'ทีมครบแล้ว กดปิดดีลได้เลย' : 'ยังขาดทีม'}</span>
        </div>` : ''}`;
    box.querySelectorAll('[data-accept]').forEach(b => b.onclick = () => act({ type: 'accept', offerId: b.dataset.accept }));
    box.querySelectorAll('[data-decline]').forEach(b => b.onclick = () => act({ type: 'decline', offerId: b.dataset.decline }));
    box.querySelectorAll('[data-cancel]').forEach(b => b.onclick = () => act({ type: 'cancelAgreement', agreementId: b.dataset.cancel }));
    const bc = $('#btn-close'); if (bc) bc.onclick = () => act({ type: 'close' });
    const bf = $('#btn-fail'); if (bf) bf.onclick = () => { if (confirm('ยกเลิกดีลนี้? จะเปลี่ยนเป็นตาคนถัดไป')) act({ type: 'fail' }); };
    renderOfferForm(amBoss);
  }

  function renderOfferForm(amBoss) {
    const g = G(); const n = g.neg;
    const slot = $('#offer-slot');
    if (!g.me) { slot.innerHTML = ''; return; }
    const others = g.players.filter(p => p.id !== n.boss);
    if (amBoss && !offerForm.to) offerForm.to = others[0].id;
    if (amBoss && !others.some(p => p.id === offerForm.to)) offerForm.to = others[0].id;
    const target = amBoss ? offerForm.to : S.me;
    const clans = sourcesOf(target);
    if (offerForm.clan && !clans.includes(offerForm.clan)) offerForm.clan = '';
    const key = [n.space, n.boss, amBoss, target, clans.join('')].join('|');
    if (key === offerForm.key && offerForm.node) {
      // คงฟอร์มเดิมไว้ ไม่ให้ช่องที่กำลังพิมพ์หาย — ย้ายกลับเข้าที่แล้วคืนโฟกัส
      slot.replaceChildren(offerForm.node);
      if (offerForm.focused) offerForm.focused.focus({ preventScroll: true });
      return;
    }
    offerForm.key = key;
    const form = document.createElement('form');
    form.className = 'offer-form';
    form.innerHTML = `
      <b>${amBoss ? 'เสนอให้' : 'เรียกเงินบอส:'}</b>
      ${amBoss ? `<select name="to" aria-label="ผู้เล่น">${others.map(p => `<option value="${p.id}" ${p.id === offerForm.to ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : ''}
      <select name="clan" aria-label="ทีม">
        ${clans.map(c => `<option value="${c}" ${c === offerForm.clan ? 'selected' : ''}>ให้ใช้ ${esc(clanName(c))}</option>`).join('')}
        <option value="" ${offerForm.clan === '' ? 'selected' : ''}>${amBoss ? 'แบ่งเงินให้เฉยๆ' : 'ขอส่วนแบ่งเฉยๆ'}</option>
      </select>
      <span>ราคา</span>
      <span class="dollar">$<input name="amount" type="number" min="0" step="0.5" value="${offerForm.amount}" aria-label="จำนวนเงิน (ล้าน)">M</span>
      <button class="btn small primary">ส่ง</button>
      ${!amBoss && !clans.length ? '<span class="muted">คุณไม่มีทีมที่ดีลนี้ใช้ — ถ้ามีการ์ดทีม ลงโต๊ะก่อนแล้วค่อยเรียกเงิน</span>' : ''}`;
    if (!clans.length) offerForm.clan = '';
    form.addEventListener('input', e => {
      const f = e.target.name; if (!f) return;
      if (f === 'to') { offerForm.to = e.target.value; offerForm.key = ''; renderOfferForm(amBoss); return; }
      offerForm[f] = f === 'amount' ? e.target.value : e.target.value;
    });
    form.addEventListener('submit', e => {
      e.preventDefault();
      const amount = Math.round(Number(offerForm.amount) * 1e6);
      if (!(amount >= 0)) return toast('ใส่จำนวนเงินให้ถูกต้อง (หน่วยล้าน)');
      act({ type: 'offer', to: amBoss ? offerForm.to : undefined, clan: offerForm.clan || null, price: { kind: 'cash', amount } });
    });
    offerForm.node = form;
    slot.replaceChildren(form);
  }

  // ------------------------------------------------------------ players / feed
  function renderPlayers() {
    const g = G();
    const conn = Object.fromEntries(S.room.members.map(m => [m.pid, m.connected]));
    const boss = g.neg ? g.neg.boss : null;
    $('#players').innerHTML = g.players.map(p => `
      <li class="${p.id === g.turn && g.phase !== 'over' ? 'turn' : ''} ${isMe(p.id) ? 'me' : ''}">
        <span class="pname"><span class="dot ${conn[p.id] ? '' : 'off'}" title="${conn[p.id] ? 'ออนไลน์' : 'หลุด'}"></span>
          <span class="n">${esc(p.name)}${isMe(p.id) ? ' (คุณ)' : ''}</span>${p.id === boss ? '<span class="crown">บอส</span>' : ''}</span>
        <span class="cash">${p.money === null ? '<span class="muted" title="เงินคนอื่นถูกซ่อนไว้">$ ???</span>' : fmt(p.money)}</span>
        <span class="pl">${p.placards.map(c => chip(c, g.neg && g.neg.travel[c] ? 'away' : '')).join('')}</span>
        <span class="cards">การ์ด ${p.handCount} ใบ${p.cooldown ? ` · <span title="เพิ่งใช้การ์ดป่วน">พัก ${p.cooldown} ตา</span>` : ''}</span>
      </li>`).join('') + (g.pool.length ? `<li class="pool">ยังไม่มีใครคุม ${g.pool.map(c => chip(c)).join('')}</li>` : '');
  }

  function renderFeed() {
    const g = G(); const feed = $('#feed');
    const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60;
    const items = [
      ...g.log.map(l => ({ t: l.t, s: l.seq, html: `<li class="k-${l.kind}">${esc(l.text)}</li>` })),
      ...S.chat.map(c => ({ t: c.t, s: 1e9 + c.seq, html: `<li class="chat"><b>${esc(c.name)}:</b> ${esc(c.text)}</li>` })),
    ].sort((a, b) => a.t - b.t || a.s - b.s);
    feed.innerHTML = items.map(i => i.html).join('');
    if (nearBottom) feed.scrollTop = feed.scrollHeight;
  }
  $('#chat-form').addEventListener('submit', e => {
    e.preventDefault();
    const inp = $('#chat-in'); const text = inp.value.trim();
    if (!text) return;
    emit('chat', { text }); inp.value = '';
    const feed = $('#feed'); setTimeout(() => { feed.scrollTop = feed.scrollHeight; }, 50);
  });

  // ------------------------------------------------------------ hand
  const CARD_TXT = {
    clan: c => ({ t: sym(c.clan), s: 'การ์ดทีม ใช้แทนทีมนี้' }),
    travel: c => ({ t: 'เดินทาง', s: c.clan ? 'ใช้กับ ' + sym(c.clan) + ' เท่านั้น' : 'ใช้ได้ทุกทีม' }),
    recruit: () => ({ t: 'ซื้อตัว', s: 'ใช้ 3 ใบ แย่งทีมมาคุม' }),
    boss: () => ({ t: 'บอส', s: 'แย่งเป็นบอสของดีลนี้' }),
    stop: () => ({ t: 'หยุด', s: 'ยกเลิกการ์ดที่คนอื่นเพิ่งใช้' }),
  };
  const ORDER = { boss: 0, stop: 1, travel: 2, clan: 3, recruit: 4 };

  function renderHand() {
    const g = G(); const hand = $('#hand');
    if (!g.me) { hand.innerHTML = '<span class="muted">คุณกำลังดูในฐานะผู้ชม</span>'; $('#hand-actions').innerHTML = ''; return; }
    const cards = g.me.hand.slice().sort((a, b) => ORDER[a.type] - ORDER[b.type] || String(a.clan).localeCompare(String(b.clan)));
    hand.innerHTML = cards.map(c => {
      const t = CARD_TXT[c.type](c);
      return `<button class="card ${c.type} ${c.clan || ''} ${sel.has(c.id) ? 'sel' : ''}" data-card="${c.id}" aria-pressed="${sel.has(c.id)}">
        ${c.type === 'travel' ? `<span class="band ${c.clan || ''}"></span>` : ''}
        <span class="ct">${esc(t.t)}</span><span class="cs">${esc(t.s)}</span></button>`;
    }).join('');
    hand.querySelectorAll('[data-card]').forEach(b => b.onclick = () => {
      const id = b.dataset.card;
      const discarding = g.phase === 'discard' && isMe(g.turn);
      const card = g.me.hand.find(c => c.id === id);
      if (sel.has(id)) sel.delete(id);
      else {
        // เลือกหลายใบได้เฉพาะตอนทิ้งการ์ด หรือรวม Recruitment
        const multi = discarding || (card.type === 'recruit' && [...sel].every(x => g.me.hand.find(c => c.id === x)?.type === 'recruit'));
        if (!multi) sel.clear();
        sel.add(id);
      }
      renderHand();
    });
    renderHandActions();
  }

  function renderHandActions() {
    const g = G(); const box = $('#hand-actions'); const n = g.neg;
    const picked = g.me.hand.filter(c => sel.has(c.id));
    const btns = [];
    const hint = t => btns.push(`<span class="hint">${t}</span>`);
    const discarding = g.phase === 'discard' && isMe(g.turn);
    const cd = g.me.cooldown || 0;
    const canDisrupt = n && !g.pending && !cd;
    const cdHint = `พักการ์ดป่วนอยู่ — ใช้ได้อีกทีในอีก ${cd} ตา`;
    const allRecruit3 = picked.length === 3 && picked.every(c => c.type === 'recruit');

    if (discarding) {
      const need = g.me.hand.length - g.handLimit;
      hint(`เลือกทิ้ง ${need} ใบ (เลือกแล้ว ${picked.length})`);
      btns.push(`<button class="btn small danger" data-do="discard" ${picked.length === need && !g.pending ? '' : 'disabled'}>ทิ้งการ์ดที่เลือก</button>`);
    }
    if (allRecruit3 && (canDisrupt || (discarding && !g.pending))) {
      hint('ซื้อตัวทีมไหน:');
      for (const c of g.me.recruitTargets) {
        const o = g.players.find(p => p.placards.includes(c));
        btns.push(`<button class="btn small" data-recruit="${c}">${chip(c, 'small')}${o ? ' ของ ' + esc(o.name) : ' (ยังไม่มีใครคุม)'}</button>`);
      }
    } else if (allRecruit3 && n && cd) {
      hint(cdHint);
    } else if (!discarding && picked.length === 1) {
      const c = picked[0];
      if (c.type === 'clan') {
        if (n && relevant(STATIC.BOARD[n.space], c.clan) && !g.pending) btns.push(`<button class="btn small primary" data-do="playClan">ลงการ์ดทีม ${chip(c.clan, 'small')} บนโต๊ะ</button>`);
        else hint(n ? 'ดีลนี้ไม่ใช้ทีมนี้' : 'ใช้ได้ตอนมีคนเปิดดีล');
      } else if (c.type === 'travel') {
        if (!canDisrupt) hint(!n ? 'ใช้ได้ตอนมีคนเปิดดีล' : cd ? cdHint : 'รอให้หมดเวลาหยุดก่อน');
        else {
          const targets = [];
          for (const p of g.players) for (const cl of p.placards) {
            if (n.travel[cl] || (c.clan && c.clan !== cl)) continue;
            targets.push(`<button class="btn small" data-travel='{"kind":"placard","clan":"${cl}"}'>${chip(cl, 'small')} ของ ${esc(p.name)}</button>`);
          }
          for (const t of n.table) {
            if (c.clan && c.clan !== t.card.clan) continue;
            targets.push(`<button class="btn small" data-travel='{"kind":"card","cardId":"${t.card.id}"}'>${chip(t.card.clan, 'small')} การ์ดทีมของ ${esc(pname(t.owner))}</button>`);
          }
          if (targets.length) { hint('ส่งใครไปเดินทาง:'); btns.push(...targets); } else hint('ตอนนี้ไม่มีใครให้ส่งไปเดินทาง');
        }
      } else if (c.type === 'boss') {
        if (canDisrupt && !isMe(n.boss)) btns.push(`<button class="btn small primary" data-do="boss">อย่าซ่ากับบอส! (แย่งดีล)</button>`);
        else hint(!n ? 'ใช้ได้ตอนมีคนเปิดดีล' : isMe(n.boss) ? 'คุณเป็นบอสอยู่แล้ว' : cd ? cdHint : 'รอให้หมดเวลาหยุดก่อน');
      } else if (c.type === 'stop') {
        if (g.pending && !isMe(g.pending.last) && (!g.pending.stops.length || g.stackStops)) btns.push(`<button class="btn small danger" data-do="stop">หยุด!</button>`);
        else hint('ใช้ได้ตอนคนอื่นเพิ่งเล่นการ์ดเดินทาง / บอส / ซื้อตัว');
      } else if (c.type === 'recruit') {
        hint(`แตะการ์ดซื้อตัวให้ครบ 3 ใบ (คุณมี ${g.me.hand.filter(x => x.type === 'recruit').length} ใบ)`);
      }
    } else if (!discarding && !picked.length) {
      hint(n ? 'แตะการ์ดเพื่อใช้ — ใช้ได้ตลอดตอนคุยดีล' : 'การ์ดในมือ ใช้ได้ตอนมีคนเปิดดีล');
    }
    box.innerHTML = btns.join('');
    const one = picked[0];
    box.querySelectorAll('[data-do]').forEach(b => b.onclick = async () => {
      const k = b.dataset.do;
      let r;
      if (k === 'discard') r = await act({ type: 'discard', cardIds: picked.map(c => c.id) });
      else r = await act({ type: k, cardId: one.id });
      if (r.ok) sel.clear();
    });
    box.querySelectorAll('[data-travel]').forEach(b => b.onclick = async () => {
      const r = await act({ type: 'travel', cardId: one.id, target: JSON.parse(b.dataset.travel) }); if (r.ok) sel.clear();
    });
    box.querySelectorAll('[data-recruit]').forEach(b => b.onclick = async () => {
      const r = await act({ type: 'recruit', cardIds: picked.map(c => c.id), clan: b.dataset.recruit }); if (r.ok) sel.clear();
    });
  }

  // ------------------------------------------------------------ banner + timers
  // ใครโดนการ์ดนี้
  function victimOf(pd) {
    const g = G(); const p = pd.payload || {};
    if (pd.kind === 'boss') return p.prev;
    if (pd.kind === 'recruit') { const o = g.players.find(x => x.placards.includes(p.clan)); return o ? o.id : null; }
    if (pd.kind === 'travel') {
      if (p.kind === 'placard') { const o = g.players.find(x => x.placards.includes(p.clan)); return o ? o.id : null; }
      const t = g.neg && g.neg.table.find(t => t.card.id === p.cardId); return t ? t.owner : null;
    }
    return null;
  }
  const PENDING_TITLE = { travel: 'ส่งไปเดินทาง!', boss: 'แย่งเป็นบอส!', recruit: 'ซื้อตัว!' };

  // หน้าต่างกลางจอ: มีคนใช้การ์ดใหญ่ → ถามทุกคนว่าจะหยุดหรือปล่อยผ่าน
  function renderAlert() {
    const g = G(); const box = $('#alert'); const pd = g.pending;
    if (!pd) { box.hidden = true; box.innerHTML = ''; box.dataset.until = ''; return; }
    box.hidden = false;
    const stopCard = g.me && g.me.hand.find(c => c.type === 'stop');
    const actorMe = isMe(pd.actor);
    const lastMe = isMe(pd.last);
    const passed = g.me && pd.passed.includes(S.me);
    const victim = victimOf(pd);
    const canStop = stopCard && !lastMe && (pd.stops.length === 0 || g.stackStops);
    const hitMe = victim && isMe(victim);
    const clan = pd.payload && pd.payload.clan;
    let actions = '';
    if (!g.me) actions = '<p class="muted">คุณกำลังดูอยู่</p>';
    else if (lastMe) actions = `<p class="muted">${pd.stops.length ? 'คุณเพิ่งเล่นการ์ดหยุด' : 'คุณใช้การ์ดนี้'} — รอคนอื่นตัดสินใจ</p>`;
    else if (passed) actions = '<p class="muted">คุณปล่อยผ่านแล้ว — รอคนอื่น</p>';
    else actions = `<div class="alert-btns">
        ${canStop ? `<button class="btn danger big" id="al-stop">${pd.stops.length ? 'หยุดทับ!' : 'ใช้การ์ดหยุด!'}</button>` : ''}
        <button class="btn big" id="al-pass">ปล่อยผ่าน</button>
      </div>
      ${canStop ? '' : `<p class="muted">${stopCard ? 'ตอนนี้ใช้การ์ดหยุดไม่ได้' : 'คุณไม่มีการ์ดหยุด'}</p>`}`;
    box.innerHTML = `<div class="alert-card ${hitMe ? 'hit' : ''}" role="alertdialog" aria-labelledby="al-title">
        ${hitMe ? '<p class="alert-hit">คุณโดนเล่นงาน!</p>' : ''}
        <h2 id="al-title">${clan ? `<span class="chip lg ${clan}">${esc(STATIC.CLAN_INFO[clan].sym)}</span> ` : ''}${PENDING_TITLE[pd.kind] || ''}</h2>
        <p class="alert-msg">${esc(pd.text)}</p>
        ${pd.stops.length ? `<ol class="stop-chain">${pd.stops.map((id, i) => `<li>${esc(pname(id))} ${i % 2 === 0 ? 'หยุด!' : 'หยุดทับ!'}</li>`).join('')}</ol>
          <p class="alert-state ${pd.canceled ? 'off' : 'on'}">ตอนนี้: ${pd.canceled ? 'การ์ดถูกหยุดอยู่ — ไม่มีผล' : 'การ์ดกลับมามีผล'}</p>` : ''}
        ${actions}
        <div class="alert-timer"><span data-left></span><span class="bar" data-bar></span></div>
      </div>`;
    box.dataset.until = pd.until; box.dataset.total = g.stopMs;
    const bs = $('#al-stop'); if (bs) bs.onclick = () => act({ type: 'stop', cardId: stopCard.id });
    const bp = $('#al-pass'); if (bp) bp.onclick = () => act({ type: 'pass' });
    const first = bs || bp; if (first && !box.contains(document.activeElement)) first.focus({ preventScroll: true });
  }

  function renderBanner() {
    renderAlert();
    const g = G(); const b = $('#banner');
    const cl = g.neg && g.neg.closing;
    if (g.pending || !cl) { b.hidden = true; b.innerHTML = ''; b.dataset.until = ''; return; }
    b.hidden = false;
    b.className = 'banner closing';
    const amBoss = isMe(g.neg.boss);
    const passed = cl.passed.includes(S.me);
    b.innerHTML = `<span class="msg">${esc(pname(g.neg.boss))} กำลังปิดดีล <span data-left></span> — ใครจะป่วนต้องรีบ</span>
      ${amBoss ? '<button class="btn small" id="ban-cancel">รอก่อน ขอคุยต่อ</button>' : g.me ? `<button class="btn small" id="ban-pass" ${passed ? 'disabled' : ''}>${passed ? 'โอเคแล้ว' : 'โอเค ปิดเลย'}</button>` : ''}
      <span class="bar" data-bar></span>`;
    b.dataset.until = cl.until; b.dataset.total = g.closeMs;
    const bc = $('#ban-cancel'); if (bc) bc.onclick = () => act({ type: 'cancelClose' });
    const bp = $('#ban-pass'); if (bp) bp.onclick = () => act({ type: 'pass' });
    tickBanner();
  }
  // อัปเดตตัวนับถอยหลัง (แถบบน + หน้าต่างกลางจอ)
  function tickBanner() {
    for (const b of [$('#banner'), $('#alert')]) {
      if (b.hidden || !b.dataset.until) continue;
      const left = Math.max(0, Number(b.dataset.until) - now());
      const l = b.querySelector('[data-left]'); if (l) l.textContent = 'เหลือ ' + (left / 1000).toFixed(1) + ' วิ';
      const bar = b.querySelector('[data-bar]'); if (bar) bar.style.width = (100 * left / Number(b.dataset.total)) + '%';
    }
  }
  setInterval(tickBanner, 100);

  // ------------------------------------------------------------ stamps
  const STAMP = {
    boss: ['ฉันคือบอส!', ''], stop: ['หยุด!', ''], travel: ['เดินทาง!', 'ink'], recruit: ['ซื้อตัว!', 'ink'],
    closed: ['ปิดดีล!', 'money'], over: ['จบเกม', 'ink'],
  };
  function playEffects() {
    const g = G(); const fx = g.effects || [];
    const maxSeq = fx.length ? fx[fx.length - 1].seq : 0;
    if (lastEffect === null) { lastEffect = maxSeq; return; } // โหลดหน้าใหม่ ไม่ต้องเล่นย้อน
    const fresh = fx.filter(e => e.seq > lastEffect);
    lastEffect = maxSeq;
    const e = fresh[fresh.length - 1];
    if (!e || ['boss', 'travel', 'recruit', 'deal'].includes(e.kind)) return; // พวกนี้ขึ้นหน้าต่างกลางจอแทน
    const [text, cls] = STAMP[e.kind] || [e.text, 'ink'];
    const el = document.createElement('div');
    el.className = 'stamp ' + cls; el.textContent = text;
    const layer = $('#stamp-layer'); layer.replaceChildren(el);
    setTimeout(() => el.remove(), 1700);
  }

  // ------------------------------------------------------------ boot
  fetch('/api/static').then(r => r.json()).then(d => { STATIC = d; if (S.room) render(); });
})();
