/* At-Taqwa Somiti — phone app (Phase 1). Plain JS, no build step. */
(function () {
  const CFG = window.APP_CONFIG || {};
  const $ = (s) => document.querySelector(s);
  const view = $('#view');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tk = (n) => Number(n || 0).toLocaleString('en-US');
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem('ats_' + k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem('ats_' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
    del(k) { try { localStorage.removeItem('ats_' + k); } catch (e) { /* ignore */ } }
  };
  const state = { token: store.get('token'), user: store.get('user'), accounts: null, money: null };
  async function moneyAccounts() { if (!state.money) state.money = await api('moneyAccounts'); return state.money; }
  const moneyOpts = (list, sel) => list.map((a) => '<option' + (a === sel ? ' selected' : '') + '>' + esc(a) + '</option>').join('');

  /* ---------- API ---------- */
  // Speed: read-only screens show the last saved copy instantly, then refresh in the background.
  const CACHEABLE = ['acctLedger', 'payInit', 'scDue', 'scHistory', 'dashboard', 'accounts', 'ledger', 'transactions', 'expenses', 'cashbook', 'profile', 'moneyAccounts', 'users', 'collectorNames', 'pending', 'monthReport', 'funds', 'fundLedger', 'fundInit'];
  const fresh = {};
  // True once the user has typed or picked something on the current screen: then a background refresh must not redraw it.
  let dirty = false;
  document.addEventListener('input', () => { dirty = true; }, true);
  document.addEventListener('change', () => { dirty = true; }, true);
  // One-time save ID: a retry of the SAME save (after no answer) carries the same ID, so the server saves it only once.
  const ONCE = ['addPayment', 'addMosjid', 'fundTransfer', 'setFundManager', 'addExpense', 'addCash', 'reconcile', 'collectSc', 'decide', 'closeAccount', 'voidEntry', 'addMember'];
  const newNonce = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  let nonce = newNonce();
  function ridOf(action, data) {
    const str = action + '|' + JSON.stringify(data || {}); let h = 0;
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
    return nonce + '.' + (h >>> 0).toString(36) + '.' + str.length;
  }
  const ckey = (action, data) => 'c_' + (state.user ? state.user.id : '') + '_' + action + '_' + JSON.stringify(data || {});
  function clearCache() { try { Object.keys(localStorage).filter((k) => k.indexOf('ats_c_') === 0).forEach((k) => localStorage.removeItem(k)); } catch (e) { /* ignore */ } }
  async function api(action, data) {
    if (CACHEABLE.indexOf(action) < 0) {
      if (action !== 'login' && action !== 'logout' && action !== 'preview') { clearCache(); state.money = null; }
      if (ONCE.indexOf(action) < 0) return apiLive(action, data);
      const d = await apiLive(action, Object.assign({ rid: ridOf(action, data) }, data || {}), true);
      nonce = newNonce(); // saved: the next save is a new one
      return d;
    }
    const k = ckey(action, data);
    if (fresh[k] !== undefined) { const d = fresh[k]; delete fresh[k]; return d; }
    const cached = store.get(k);
    if (cached === null || cached === undefined) { const d = await apiLive(action, data); store.set(k, d); return d; }
    const hash = location.hash;
    apiLive(action, data).then((d) => {
      store.set(k, d);
      if (JSON.stringify(d) !== JSON.stringify(cached) && location.hash === hash && !dirty) { fresh[k] = d; state.accounts = null; go(true); }
    }).catch(() => {});
    return cached;
  }
  async function apiLive(action, data, isSave) {
    if (!CFG.API_URL || CFG.API_URL.indexOf('http') !== 0) throw new Error('App not set up: API_URL missing in config.js');
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), isSave ? 60000 : 45000);
    let j;
    try {
      const res = await fetch(CFG.API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // avoids CORS preflight with Apps Script
        body: JSON.stringify(Object.assign({ action, token: state.token }, data || {})),
        signal: ctl.signal
      });
      j = await res.json();
    } catch (e) {
      // No answer: we cannot know if a save went through. Tapping the same button again is safe (same save ID).
      throw new Error(isSave ? 'No answer from the server. It may or may not be saved. Tap the button again to check: it will not be saved twice.'
        : (navigator.onLine === false ? 'No internet. Check your connection and try again.' : 'The server is slow or not reachable. Try again.'));
    } finally { clearTimeout(timer); }
    if (!j.ok) {
      if (j.code === 'AUTH') { logout(true); }
      if (j.code === 'PIN' && state.user) { state.user.mustChangePin = true; store.set('user', state.user); location.hash = '#/setpin'; }
      throw new Error(j.error || 'Something went wrong');
    }
    return j.data;
  }

  function toast(msg, ms) {
    const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms || 3000);
  }
  /* In-app bottom sheet. Resolves null when cancelled, an object of field values (or true) when confirmed, or the chosen item. */
  function sheet(o) {
    return new Promise((done) => {
      const w = document.createElement('div'); w.className = 'ov';
      const fields = (o.fields || []).map((x) => '<label for="sh_' + x.id + '">' + esc(x.label) + '</label>' + (x.options
        ? '<select id="sh_' + x.id + '">' + x.options.map(([v, l]) => '<option value="' + esc(v) + '"' + (v === x.value ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select>'
        : '<input id="sh_' + x.id + '" type="' + (x.type || 'text') + '"' + (x.inputmode ? ' inputmode="' + x.inputmode + '"' : '') + ' value="' + esc(x.value || '') + '" placeholder="' + esc(x.placeholder || '') + '" autocomplete="off">')).join('');
      w.innerHTML = '<div class="sheet" role="dialog" aria-modal="true" aria-label="' + esc(o.title || o.label || '') + '">' + (o.x ? '<button type="button" class="x" id="sh_x" aria-label="Close">✕</button>' : '') + (o.title ? '<h2>' + esc(o.title) + '</h2>' : '') +
        (o.text ? '<div class="shtext">' + esc(o.text).replace(/\n/g, '<br>') + '</div>' : '') + (o.html || '') + fields +
        (o.copy ? '<button type="button" class="btn sec" id="sh_copy">Copy</button>' : '') + '<div class="err" id="sh_err" role="alert"></div>' +
        (o.items ? (o.row ? '<div class="shrow">' : '') + o.items.map((it, i) => '<button type="button" class="btn ' + (it.primary ? '' : it.danger ? 'redline' : 'sec') + '" data-i="' + i + '">' + esc(it.label) + '</button>').join('') + (o.row ? '</div>' : '')
          : '<button type="button" class="btn' + (o.danger ? ' danger' : '') + '" id="sh_ok">' + esc(o.ok || 'OK') + '</button>') +
        (o.cancel === false ? '' : '<button type="button" class="btn sec" id="sh_no">' + esc(o.cancel || 'Cancel') + '</button>') + '</div>';
      document.body.appendChild(w);
      const q = (sel) => w.querySelector(sel);
      const key = (e) => { if (e.key === 'Escape') close(null); };
      const close = (v) => { document.removeEventListener('keydown', key); w.remove(); done(v); };
      document.addEventListener('keydown', key);
      w.onclick = (e) => { if (e.target === w && (o.cancel !== false || o.x)) close(null); };
      if (q('#sh_no')) q('#sh_no').onclick = () => close(null);
      if (q('#sh_x')) q('#sh_x').onclick = () => close(null);
      if (q('#sh_copy')) q('#sh_copy').onclick = async () => { try { await navigator.clipboard.writeText(o.copy); q('#sh_copy').textContent = 'Copied ✓'; } catch (e) { q('#sh_copy').textContent = 'Could not copy: write it down'; } };
      w.querySelectorAll('[data-i]').forEach((b) => b.onclick = () => close(o.items[+b.dataset.i]));
      if (q('#sh_ok')) q('#sh_ok').onclick = () => {
        const out = {};
        for (const x of (o.fields || [])) {
          const v = q('#sh_' + x.id).value.trim();
          if (x.required && !v) { q('#sh_err').textContent = x.label + ' is required'; q('#sh_' + x.id).focus(); return; }
          out[x.id] = v;
        }
        close((o.fields || []).length ? out : true);
      };
      const first = q('input,select'); if (first && o.focus !== false) setTimeout(() => first.focus(), 50);
    });
  }
  /* Member picker: search by name or ID, shows each member's status. Resolves the Member ID or null. */
  function pickMember(list, title) {
    return new Promise((done) => {
      const w = document.createElement('div'); w.className = 'ov';
      w.innerHTML = '<div class="sheet picker" role="dialog" aria-modal="true" aria-label="' + esc(title || 'Choose member') + '"><h2>' + esc(title || 'Choose member') + '</h2><input id="pk_q" type="search" placeholder="Search name or ID…" autocomplete="off" aria-label="Search name or ID"><div id="pk_l" class="pk-list"></div><button type="button" class="btn sec" id="pk_no">Cancel</button></div>';
      document.body.appendChild(w);
      const key = (e) => { if (e.key === 'Escape') close(null); };
      const close = (v) => { document.removeEventListener('keydown', key); w.remove(); done(v); };
      document.addEventListener('keydown', key);
      w.onclick = (e) => { if (e.target === w) close(null); };
      w.querySelector('#pk_no').onclick = () => close(null);
      const draw = () => {
        const q = w.querySelector('#pk_q').value.trim().toLowerCase();
        const f = list.filter((a) => !q || (a.name + ' ' + a.mid).toLowerCase().indexOf(q) >= 0);
        w.querySelector('#pk_l').innerHTML = f.map((a) => '<button type="button" class="pk" data-mid="' + esc(a.mid) + '"><span class="pk-t"><span class="t">' + esc(a.name) + '</span><span class="s">' + (a.sub !== undefined ? esc(a.sub) : esc(a.mid) + ' · up to ' + esc(mlab(a.paidUpTo)) + (a.scOwed ? ' · SC due ' + tk(a.scOwed) : '')) + '</span></span>' + (a.status ? statusChip(a.status) : '') + '</button>').join('') || '<div class="muted" style="padding:16px 0">No member found</div>';
        w.querySelectorAll('.pk').forEach((b) => b.onclick = () => close(b.dataset.mid));
      };
      w.querySelector('#pk_q').oninput = draw; draw();
      w.querySelector('#pk_q').onkeydown = (e) => { if (e.key === 'Enter') { const one = w.querySelectorAll('.pk'); if (one.length === 1) close(one[0].dataset.mid); } };
      setTimeout(() => w.querySelector('#pk_q').focus(), 50);
    });
  }
  const ask = (text, okLabel, danger) => sheet({ title: 'Please confirm', text, ok: okLabel || 'Yes, continue', danger }).then((v) => !!v);
  const info = (text, title) => sheet({ title: title || 'Note', text, ok: 'OK', cancel: false });
  const showPin = (id, pin, extra) => sheet({ title: 'First PIN for ' + id, html: '<div class="pin">' + esc(pin) + '</div><div class="shtext">' + esc(extra || '').replace(/\n/g, '<br>') + '<br>They must set their own PIN at first login.</div>', copy: pin, ok: 'Done', cancel: false });
  const rowMenu = async (title, items, extra) => { const it = await sheet(Object.assign({ title, items, cancel: extra && extra.x ? false : 'Close' }, extra || {})); if (it && it.run) it.run(); };
  const kvRow = (l, v, raw) => '<div class="kv"><span class="l">' + esc(l) + '</span><span class="v">' + (raw ? v : esc(v)) + '</span></div>';
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthLabel = (k) => MON[k % 12] + '-' + Math.floor(k / 12);

  function busy(text) {
    dirty = false;
    view.innerHTML = '<div class="skel" role="status" aria-label="' + esc(text || 'Loading…') + '"><div class="sk h"></div><div class="sk c"></div><div class="sk c s"></div><div class="sk c"></div></div>';
  }
  function netBar() {
    let b = document.getElementById('offl');
    if (navigator.onLine === false) {
      if (!b) { b = document.createElement('div'); b.id = 'offl'; b.className = 'offl'; b.setAttribute('role', 'status'); b.textContent = 'No internet · showing saved data. Saving is not possible now.'; document.body.appendChild(b); }
    } else if (b) { b.remove(); if (state.token) go(true); }
  }
  // iPhone ignores the viewport "no zoom" setting, so the pinch gesture itself is cancelled.
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
  document.addEventListener('touchmove', (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });
  window.addEventListener('online', netBar); window.addEventListener('offline', netBar);
  function fail(e) { view.innerHTML = '<div class="card"><b>Could not load</b><div class="err">' + esc(e.message) + '</div><button class="btn sec" id="retry">Try again</button></div>'; $('#retry').onclick = () => go(); }

  const isStaff = () => state.user && (state.user.role === 'admin' || state.user.role === 'management');
  const can = (p) => state.user && (state.user.role === 'admin' || (state.user.role === 'management' && (state.user.perms || []).indexOf(p) >= 0));

  const dueN = (s) => +((String(s || '').match(/^(\d+)\s*Due/i) || [])[1] || 0);
  const advN = (s) => +((String(s || '').match(/^(\d+)\s*Adv/i) || [])[1] || 0);
  const mlab = (s) => String(s || '').replace('-', ' ');
  const initials = (n) => { const w = String(n || '').trim().split(/\s+/).filter(Boolean); return ((w[0] ? Array.from(w[0])[0] : '') + (w.length > 1 ? Array.from(w[w.length > 2 ? 1 : w.length - 1])[0] : '')).toUpperCase() || '?'; };
  const amt = (v) => (v === null || v === undefined || v === '' ? '-' : esc(v) + '<span class="tk">Tk</span>');
  function statusChip(s, long) {
    s = String(s || '');
    const d = dueN(s), a = advN(s);
    if (d) return '<span class="chip due">' + d + (long ? ' mo' : '') + ' due</span>';
    if (a) return '<span class="chip adv">' + a + (long ? ' mo' : '') + ' adv</span>';
    if (/^paid$/i.test(s)) return '<span class="chip' + (long ? ' ok' : '') + '">' + (long ? 'Up to date' : 'Paid') + '</span>';
    return '<span class="chip ' + (/due/i.test(s) ? 'due' : /adv/i.test(s) ? 'adv' : '') + '">' + esc(s || '-') + '</span>';
  }

  /* ---------- receipt image (share on WhatsApp) ---------- */
  async function shareReceipt(r) {
    const c = document.createElement('canvas'); c.width = 720; c.height = 900; const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 720, 900);
    g.fillStyle = '#24513f'; g.fillRect(0, 0, 720, 150);
    g.fillStyle = '#ffffff'; g.font = 'bold 42px system-ui, sans-serif'; g.fillText('At-Taqwa Somiti', 40, 75);
    g.font = '26px system-ui, sans-serif'; g.fillText('Payment Receipt', 40, 118);
    let y = 210;
    const line = (k, v, big) => { g.font = '24px system-ui, sans-serif'; g.fillStyle = '#6c766f'; g.fillText(k, 40, y); g.fillStyle = big ? '#24513f' : '#17211c'; g.font = (big ? 'bold 40px' : 'bold 28px') + ' system-ui, sans-serif'; g.fillText(String(v || '-').slice(0, 44), 40, y + (big ? 46 : 36)); y += big ? 96 : 80; };
    line('Receipt No', r.receipt); line('Member', r.member); line('For', r.forText); line('Deposit date', r.date); if (r.collectedBy) line('Collected by', r.collectedBy);
    line('Amount', tk(r.amount) + ' Tk', true);
    g.fillStyle = '#e7eae5'; g.fillRect(40, 840, 640, 2); g.fillStyle = '#6c766f'; g.font = '20px system-ui, sans-serif'; g.fillText('At-Taqwa Somiti app · ' + new Date().toLocaleString(), 40, 875);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
    const file = new File([blob], (r.receipt || 'receipt') + '.png', { type: 'image/png' });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Receipt ' + (r.receipt || '') }); return; }
    } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
  }
  async function voidFlow(payload, what, after) {
    const f = await sheet({ title: 'Void entry', text: what + '\n\nThis removes it from the totals. A copy is kept in App_Voided.', fields: [{ id: 'reason', label: 'Reason', required: true, placeholder: 'Why is this entry wrong?' }], ok: 'Void it', danger: true });
    if (!f) return;
    const reason = f.reason;
    try { const r = await api('voidEntry', Object.assign({ reason }, payload)); toast('Voided ' + r.voided + ' row(s), ' + tk(r.total) + ' Tk' + (r.scUndone ? ' (incl. ' + tk(r.scUndone) + ' Tk old service charge, now due again)' : ''), 5000); state.accounts = null; after && after(); }
    catch (e) { toast(e.message, 5000); }
  }

  /* ---------- nav ---------- */
  const svg = (d) => '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
  const IC = {
    dash: svg('<rect width="7" height="7" x="3" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="3" rx="1.5"/><rect width="7" height="7" x="14" y="14" rx="1.5"/><rect width="7" height="7" x="3" y="14" rx="1.5"/>'),
    users: svg('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>'),
    plus: svg('<path d="M5 12h14"/><path d="M12 5v14"/>'),
    list: svg('<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/>'),
    more: svg('<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>'),
    card: svg('<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M2 10h20"/>'),
    user: svg('<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>'),
    chev: svg('<path d="m9 18 6-6-6-6"/>'),
    back: svg('<path d="m15 18-6-6 6-6"/>'),
    info: svg('<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'),
    userPlus: svg('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6"/><path d="M22 11h-6"/>'),
    link: svg('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
    money: svg('<path d="M12 2v20"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>'),
    book: svg('<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>'),
    receipt: svg('<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 8h8"/><path d="M8 12h8"/><path d="M8 16h5"/>'),
    chart: svg('<path d="M3 3v18h18"/><path d="M8 17v-5"/><path d="M13 17V7"/><path d="M18 17v-8"/>'),
    bell: svg('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>'),
    check: svg('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'),
    cloud: svg('<path d="M4 14.9A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.5 8.2"/><path d="M12 12v9"/><path d="m16 16-4-4-4 4"/>'),
    lock: svg('<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
    home: svg('<path d="M3 21h18"/><path d="M5 21V10l7-6 7 6v11"/><path d="M10 21v-5a2 2 0 0 1 4 0v5"/>')
  };
  function navItems() {
    if (!state.user) return [];
    if (!isStaff()) return [['#/accounts', IC.card, 'My Accounts']].concat(myFundIds().length ? [['#/funds', IC.home, 'Funds']] : []).concat([['#/more', IC.user, 'Settings']]);
    const n = [['#/dashboard', IC.dash, 'Dashboard'], ['#/accounts', IC.users, 'Accounts']];
    if (can('payments')) n.push(['#/pay', IC.plus, 'New payment', true]);
    n.push(['#/tx', IC.list, 'Activity'], ['#/more', IC.more, 'More']);
    return n;
  }
  function renderChrome() {
    const nav = $('#nav');
    const out = !state.user || !!state.user.mustChangePin;
    document.body.classList.toggle('auth', out);
    const tc = document.querySelector('meta[name="theme-color"]'); if (tc) tc.content = out ? '#24513f' : '#f4f5f2';
    if (out) { nav.className = 'nav hidden'; $('#who').textContent = ''; return; }
    $('#who').textContent = state.user.role === 'admin' ? 'Admin' : state.user.role === 'management' ? 'Management' : '';
    let cur = location.hash.split('/').slice(0, 2).join('/');
    if (cur === '#/ledger' || cur === '#/dues' || cur === '#/profile') cur = '#/accounts';
    if (cur === '#/fund' || cur === '#/give') cur = isStaff() ? (cur === '#/give' ? '#/pay' : '#/more') : '#/funds';
    if (cur === '#/funds' && isStaff()) cur = '#/more';
    const items = navItems();
    nav.innerHTML = items.map(([h, i, l, fab]) => '<a href="' + h + '" class="' + (fab ? 'fab ' : '') + (cur === h ? 'on' : '') + '"' + (cur === h ? ' aria-current="page"' : '') + (fab ? ' aria-label="' + l + '"' : '') + '><span class="i">' + i + '</span>' + (fab ? '' : l) + '</a>').join('');
    nav.className = 'nav' + (items.length <= 3 ? ' two' : '');
  }

  /* ---------- funds (Masjid fund, Dars fund): admin and each fund's manager ---------- */
  const FUND_IDS = ['ATFS-0000', 'DARS-0000'];
  const myFundIds = () => (state.user && state.user.role === 'admin') ? FUND_IDS.slice() : ((state.user && state.user.funds) || []);
  const cap = (s) => String(s || '').replace(/^./, (c) => c.toUpperCase());

  async function viewFunds() {
    if (!myFundIds().length) { location.hash = '#/accounts'; return; }
    busy();
    try {
      const list = await api('funds');
      const admin = state.user.role === 'admin';
      view.innerHTML = (isStaff() ? '<a class="back" href="#/more"><i>' + IC.back + '</i>More</a>' : '') + '<h2>Funds</h2>' +
        list.map((f) => '<div class="card acard" data-fund="' + esc(f.id) + '"><div class="hd"><span class="av gold" aria-hidden="true">' + IC.home + '</span><div><div class="t" style="font-weight:700">' + esc(cap(f.name)) + '</div><div class="muted" style="font-size:12px">' +
          (f.manager ? 'Manager: ' + esc(f.manager.name) : 'No manager yet') + '</div></div>' + (f.manager ? '' : '<span class="chip">No manager</span>') + '</div>' +
          '<div class="muted">Balance</div><div class="total" style="font-size:30px">' + tk(f.balance) + '<span class="tk">Tk</span></div>' +
          '<div class="two" style="border-top:1px solid var(--line);margin-top:10px;padding-top:12px"><div><div class="l">' + (f.manager ? 'With ' + esc(f.manager.name.split(' ')[0]) : 'With manager') + '</div><b>' + tk(f.withManager) + ' Tk</b></div>' +
          (admin ? '<div><div class="l">In Somiti accounts</div><b>' + tk(f.elsewhere) + ' Tk</b></div>' : '<div><div class="l">This month</div><b>' + tk(f.thisMonth) + ' Tk</b></div>') + '</div>' +
          '<div class="shrow" style="margin-top:14px"><a class="btn" style="margin:0" href="#/give/' + esc(f.id) + '" data-stop>Collect donation</a><a class="btn sec" style="margin:0" href="#/fund/' + esc(f.id) + '" data-stop>Details</a></div></div>').join('');
      view.querySelectorAll('[data-fund]').forEach((el) => el.onclick = (ev) => { if (ev.target.closest('[data-stop]')) return; location.hash = '#/fund/' + el.dataset.fund; });
    } catch (e) { fail(e); }
  }

  async function viewFund(args) {
    const id = args[0];
    if (myFundIds().indexOf(id) < 0) { location.hash = myFundIds().length ? '#/funds' : '#/accounts'; return; }
    busy();
    try {
      const d = await api('fundLedger', { fund: id }); const f = d.fund, admin = d.admin;
      const mName = f.manager ? f.manager.name : '';
      const lineHtml = (x, i) => {
        let t = '', s = '', amt = tk(x.amount) + ' Tk', cls = '';
        if (x.kind === 'donation') { t = x.donors.length === 1 ? x.donors[0].name : x.donors.length + ' donors'; s = (x.donors.length > 1 ? x.donors.map((y) => y.name).slice(0, 3).join(', ') + (x.donors.length > 3 ? ' +' + (x.donors.length - 3) : '') + ' · ' : '') + [x.receipt, x.collectedBy ? 'by ' + x.collectedBy : '', x.withManager ? '' : 'into ' + x.account].filter(Boolean).join(' · '); }
        else if (x.kind === 'expense') { t = 'Expense · ' + x.purpose; s = [x.receipt, x.account ? 'paid from ' + x.account : ''].filter(Boolean).join(' · '); amt = '−' + amt; cls = ' style="color:var(--red)"'; }
        else if (x.kind === 'handIn') { t = 'Handed to manager'; s = 'from ' + x.account + (x.note ? ' · ' + x.note.replace(/^Handed to [^·]*(· )?/, '') : ''); }
        else { t = 'Taken back from manager'; s = 'into ' + x.account + (x.note ? ' · ' + x.note.replace(/^Taken back from [^·]*(· )?/, '') : ''); }
        return '<div class="item" data-l="' + i + '" role="button" tabindex="0"><div><div class="t">' + esc(t) + '</div><div class="s">' + esc(s) + '</div></div><span class="amt"' + cls + '>' + amt + '</span></div>';
      };
      let day = null, hist = '';
      d.lines.forEach((x, i) => { if (x.date !== day) { hist += (day === null ? '' : '</div>') + '<div class="day">' + esc(String(x.date).replace(/-/g, ' ')) + '</div><div class="card list">'; day = x.date; } hist += lineHtml(x, i); });
      view.innerHTML = '<a class="back" href="#/funds"><i>' + IC.back + '</i>Funds</a><h2>' + esc(cap(f.name)) + '</h2>' +
        '<div class="hero"><div class="l">Fund balance</div><div class="big">' + tk(f.balance) + '<span class="tk">Tk</span></div>' +
        '<div class="foot"><div>' + (mName ? 'With ' + esc(mName) : 'With manager') + '<b>' + tk(f.withManager) + ' Tk</b></div>' + (admin ? '<div style="text-align:right">In Somiti accounts<b>' + tk(f.elsewhere) + ' Tk</b></div>' : '<div style="text-align:right">This month<b>' + tk(f.thisMonth) + ' Tk</b></div>') + '</div></div>' +
        '<div class="card">' + kvRow('Donations received', tk(f.donations) + ' Tk') + kvRow('Expenses', tk(f.expenses) + ' Tk') + kvRow('Receipts', String(f.receipts)) +
        kvRow('Manager', mName ? esc(mName) + ' <span class="muted">' + esc(f.manager.id) + '</span>' : '<span class="muted">Not set</span>', true) +
        (admin ? '<button type="button" class="btn sm sec" id="setm" style="margin-top:10px">' + (mName ? 'Change manager' : 'Choose manager') + '</button>' : '') + '</div>' +
        '<a class="btn" href="#/give/' + esc(f.id) + '">Collect donation</a>' +
        (admin ? '<div class="shrow"><button type="button" class="btn sec" id="hin">Give to manager</button><button type="button" class="btn sec" id="hout">Take back</button></div>' : '<div class="infon">' + IC.info + '<span>You keep the cash for this fund. Wrong entry? Ask the admin to void it.</span></div>') +
        '<h3>History (' + d.lines.length + ')</h3>' + (d.lines.length ? hist + '</div>' : '<div class="card muted">No entries yet.</div>');
      const again = () => viewFund(args);
      view.querySelectorAll('[data-l]').forEach((el) => {
        el.onclick = () => {
          const x = d.lines[+el.dataset.l]; const items = [];
          if (x.kind === 'donation') {
            if (admin && x.receipt) items.push({ label: 'Void receipt…', danger: true, run: () => voidFlow({ tab: 'Receive', receipt: x.receipt }, 'Receipt ' + x.receipt + ' (' + f.name + ', ' + tk(x.amount) + ' Tk)', again) });
            rowMenu('', items, { x: true, label: 'Receipt ' + (x.receipt || ''), html: '<div class="rcpt"><div class="cap">' + (x.receipt ? 'Receipt ' + esc(x.receipt) : 'Donation') + '</div><div class="nm">' + esc(cap(f.name)) + ' donation</div>' +
              '<div class="big">' + tk(x.amount) + '<span class="tk">Tk</span></div>' + x.donors.map((y) => kvRow(y.name + (y.mid ? ' · ' + y.mid : ''), tk(y.amount) + ' Tk')).join('') +
              kvRow('Date', x.date) + (x.collectedBy ? kvRow('Collected by', x.collectedBy) : '') + kvRow('Money is', x.withManager ? 'with the manager' : 'in ' + x.account) + '</div>' });
          } else if (admin && x.kind === 'expense') {
            rowMenu('Expense ' + (x.receipt || '') + ' · ' + tk(x.amount) + ' Tk', [{ label: 'Void…', danger: true, run: () => voidFlow(x.receipt ? { tab: 'Expenses', receipt: x.receipt } : { tab: 'Expenses', row: x.row, amount: x.amount }, 'Expense ' + (x.receipt || '') + ' (' + tk(x.amount) + ' Tk)', again) }]);
          } else if (admin) {
            rowMenu((x.kind === 'handIn' ? 'Handed to manager' : 'Taken back') + ' · ' + tk(x.amount) + ' Tk', [{ label: 'Void…', danger: true, run: () => voidFlow({ tab: 'Cash', row: x.row, ref: x.receipt, type: x.type, amount: x.amount }, (x.kind === 'handIn' ? 'Handover to manager' : 'Money taken back') + ' ' + tk(x.amount) + ' Tk', again) }]);
          }
        };
        el.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); el.click(); } };
      });
      if (!admin) return;
      $('#setm').onclick = async () => {
        let users; try { users = await api('users'); } catch (e) { toast(e.message); return; }
        const list = users.filter((u) => u.status === 'active').map((u) => ({ mid: u.id, name: u.name, sub: u.id + (u.role !== 'member' ? ' · ' + u.role : '') }));
        const pick = await pickMember(list, 'Choose manager');
        if (!pick) return;
        const u = list.find((x) => x.mid === pick);
        if (!await ask('Make ' + u.name + ' (' + u.mid + ') the manager of the ' + f.name + '?' + (mName ? '\n' + mName + ' will lose access to it.' : '') + '\nThey will get an SMS.')) return;
        try { const r = await api('setFundManager', { fund: f.id, userId: pick }); toast('Manager set' + (r.sms === 'sent' ? ' · SMS sent' : r.sms ? ' · SMS ' + r.sms : ''), 5000); again(); } catch (e) { toast(e.message, 5000); }
      };
      const move = async (dir) => {
        const toM = dir === 'toManager';
        const v = await sheet({ title: toM ? 'Hand money to manager' : 'Take money back', text: toM ? 'Money moves from a Somiti account to ' + (mName || 'the manager') + '.' : (mName || 'The manager') + ' holds ' + tk(f.withManager) + ' Tk. Where does it go?',
          fields: [{ id: 'amount', label: 'Amount (Tk)', type: 'number', inputmode: 'numeric', required: true }, { id: 'account', label: toM ? 'From' : 'Into', options: d.money.map((a) => [a, a]), value: d.money[0] }, { id: 'date', label: 'Date', type: 'date', value: today() }, { id: 'note', label: 'Note (optional)' }], ok: 'Save' });
        if (!v) return;
        const amt = Number(v.amount || 0); if (!(amt > 0)) { toast('Enter an amount'); return; }
        try { await api('fundTransfer', { fund: f.id, dir, amount: amt, account: v.account, date: v.date, note: v.note }); toast('Saved'); again(); } catch (e) { toast(e.message, 5000); }
      };
      $('#hin').onclick = () => move('toManager');
      $('#hout').onclick = () => move('fromManager');
    } catch (e) { fail(e); }
  }

  /* Fund donation entry, for staff with "payments" and for the fund's manager. */
  async function viewGive(args) {
    const id = FUND_IDS.indexOf(args[0]) >= 0 ? args[0] : 'ATFS-0000';
    if (!can('payments') && myFundIds().indexOf(id) < 0) { location.hash = '#/accounts'; return; }
    busy();
    let init; try { init = await api('fundInit', { fund: id }); } catch (e) { return fail(e); }
    const F = init.fund, staff = init.staff;
    const lastCb = store.get('lastCb') || '', lastAcct = store.get('lastFundAcct') || F.acct;
    const money = staff ? init.money.concat([F.acct]) : [];
    const acct0 = money.indexOf(lastAcct) >= 0 ? lastAcct : (F.manager ? F.acct : money[0]);
    const label = (a) => a === F.acct ? (F.manager ? 'With ' + F.manager.name.split(' ')[0] : 'With manager') : a;
    const opts = init.members.map((a) => '<option value="' + esc(a.mid) + '">' + esc(a.mid + ' · ' + a.name) + '</option>').join('');
    const tabs = (staff ? [['#/pay', 'Deposit']] : []).concat(init.funds.map((x) => ['#/give/' + x.id, cap(x.name)]));
    view.innerHTML = '<h2>' + (staff ? 'New payment' : 'Collect donation') + '</h2>' +
      (tabs.length > 1 ? '<div class="tabs">' + tabs.map(([h, l]) => '<button type="button" data-h="' + h + '" class="' + (h === '#/give/' + id ? 'on' : '') + '">' + esc(l) + '</button>').join('') + '</div>' : '<p class="sub" style="margin-top:-8px">' + esc(cap(F.name)) + '</p>') +
      '<div class="card" id="payc"><label style="margin-top:0">Donors</label><div id="donors"></div><button type="button" class="btn sm sec" id="addd" style="margin-top:8px">+ Add donor</button>' +
      '<div class="two"><div><label for="dd">Date</label><input id="dd" type="date" value="' + today() + '"></div>' +
      (staff ? '<div><label for="cb">Collected by</label><input id="cb" list="cbl" value="' + esc(lastCb) + '" placeholder="Name" autocomplete="off"><datalist id="cbl">' + init.collectors.map((n) => '<option value="' + esc(n) + '">').join('') + '</datalist></div>' : '<div><label>Collected by</label><div class="pick" style="min-height:50px;background:var(--soft)"><span class="t">' + esc(init.me) + '</span></div></div>') + '</div>' +
      (staff ? '<label id="acctl">Received into</label><div class="opts" id="acctb" role="group" aria-labelledby="acctl">' + money.map((a) => '<button type="button" data-a="' + esc(a) + '">' + esc(label(a)) + '</button>').join('') + '</div>'
        : '<div class="infon">' + IC.info + '<span>You keep this money for the ' + esc(F.name) + '.</span></div>') +
      '</div><div id="perr" class="err" role="alert"></div><div style="height:130px"></div>' +
      '<div class="paybar"><div class="pb-l"><div class="muted" id="bsub">Add a donor</div><div class="total" id="btot">0 Tk</div></div><button type="button" class="btn" id="go" disabled>Save</button></div>';
    view.querySelectorAll('[data-h]').forEach((b) => b.onclick = () => { if (b.dataset.h !== location.hash) location.hash = b.dataset.h; });
    let acct = acct0;
    const paintAcct = () => { if (!staff) return; $('#acctb').querySelectorAll('button').forEach((b) => { const on = b.dataset.a === acct; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); };
    if (staff) $('#acctb').querySelectorAll('button').forEach((b) => b.onclick = () => { acct = b.dataset.a; paintAcct(); }); paintAcct();
    const rows = () => Array.from(document.querySelectorAll('#donors .row')).map((d) => ({ mid: d.querySelector('.dmid').value, name: d.querySelector('.dmid').value ? '' : d.querySelector('.dname').value.trim(), amount: Number(d.querySelector('.damt').value || 0) })).filter((x) => x.amount > 0);
    const sum = () => { const r = rows(); const t = r.reduce((x, y) => x + y.amount, 0); $('#btot').textContent = tk(t) + ' Tk'; $('#bsub').textContent = r.length ? cap(F.name) + ' · ' + r.length + ' donor' + (r.length > 1 ? 's' : '') : 'Add a donor'; $('#go').disabled = !t; };
    const donorRow = () => {
      const d = document.createElement('div'); d.className = 'row'; d.style.marginTop = '8px'; d.style.flexWrap = 'wrap';
      d.innerHTML = '<select class="dmid" style="flex:1 1 100%" aria-label="Donor"><option value="">Other (type name)</option>' + opts + '</select><input class="dname" placeholder="Name" aria-label="Donor name" style="flex:2" autocomplete="off"><input class="damt" type="number" inputmode="numeric" placeholder="Tk" aria-label="Amount in Taka" style="flex:1"><button type="button" class="btn sm sec drm" aria-label="Remove donor">✕</button>';
      d.querySelector('.dmid').onchange = (e) => { d.querySelector('.dname').style.display = e.target.value ? 'none' : ''; };
      d.querySelector('.damt').oninput = sum;
      d.querySelector('.drm').onclick = () => { d.remove(); sum(); };
      $('#donors').appendChild(d);
    };
    donorRow(); $('#addd').onclick = donorRow;
    $('#go').onclick = async () => {
      const b = $('#go'); $('#perr').textContent = '';
      const donors = rows(); const total = donors.reduce((t, x) => t + x.amount, 0);
      if (!donors.length) return;
      const nm = (d) => d.mid ? d.mid + ' · ' + ((init.members.find((m) => m.mid === d.mid) || {}).name || '') : (d.name || '(no name)');
      if (donors.some((d) => !d.mid && !d.name)) { $('#perr').textContent = 'Every donor needs a name'; return; }
      const yes = await sheet({ title: 'Save this donation?', html: '<div class="preview">' + donors.map((d) => kvRow(nm(d), tk(d.amount))).join('') + kvRow('Total to ' + F.name, '<span class="total">' + tk(total) + ' Tk</span>', true) + kvRow('Money is', staff ? (acct === F.acct ? 'with the manager' : 'in ' + acct) : 'with you') + '</div>', ok: 'Save ' + tk(total) + ' Tk' });
      if (!yes) return;
      b.disabled = true; b.textContent = 'Saving…';
      try {
        if (staff) { store.set('lastCb', $('#cb').value.trim()); store.set('lastFundAcct', acct); }
        const r = await api('addMosjid', { fund: F.id, donors, depositDate: $('#dd').value, collectedBy: staff ? $('#cb').value : '', account: acct, deferSms: true });
        const dateTxt = $('#dd').value;
        view.innerHTML = '<div class="card"><h2>Saved</h2>' + kvRow('Receipt', r.receipt) + kvRow('Fund', cap(r.fund || F.name)) + kvRow('Total', tk(r.amount) + ' Tk') + kvRow('Donors', r.donors) +
          (r.smsPending ? '<div class="kv"><span class="l">SMS to ' + r.smsCount + ' member donor' + (r.smsCount > 1 ? 's' : '') + '</span><span class="v muted" id="smsst">sending…</span></div>' : '') +
          (r.wa || []).map((w) => '<a class="btn" style="background:#25D366" href="' + esc(w.link) + '" target="_blank" rel="noopener">Send on WhatsApp to ' + esc(w.name) + '</a>').join('') +
          '<button class="btn sec" id="shr">Share receipt image</button><button class="btn" id="newp">New entry</button></div>';
        if (r.smsPending) apiLive('sendQueued', { key: r.receipt }).then((q) => { const el = $('#smsst'); if (el) { el.textContent = q.sms === 'sent' ? 'sent ✓' : q.sms; if (q.sms !== 'sent') el.style.color = 'var(--red)'; } })
          .catch(() => { const el = $('#smsst'); if (el) el.textContent = 'will be sent in a few minutes'; });
        $('#shr').onclick = () => shareReceipt({ receipt: r.receipt, member: cap(F.name) + ' donation', forText: r.donors, date: dateTxt, amount: r.amount });
        $('#newp').onclick = () => viewGive([F.id]);
      } catch (e) { $('#perr').textContent = e.message; toast(e.message, 6000); b.disabled = false; b.textContent = 'Save'; }
    };
  }

  /* ---------- router ---------- */
  const routes = {
    login: viewLogin, dashboard: viewDashboard, accounts: viewAccounts, ledger: viewLedger,
    pay: viewPay, tx: viewTx, more: viewMore, users: viewUsers,
    member: viewMemberForm, profile: viewProfile, expenses: viewExpenses, cash: viewCash, reminders: viewReminders, backups: viewBackups,
    report: viewReport, health: viewHealth, close: viewClose, scdue: viewScDue, setpin: viewSetPin, acct: viewAcct, dues: viewDues,
    funds: viewFunds, fund: viewFund, give: viewGive
  };
  function go(keepScroll) {
    const parts = (location.hash || '').replace(/^#\//, '').split('/');
    let name = parts[0];
    if (!state.token) name = 'login';
    else if (state.user && state.user.mustChangePin && name !== 'setpin') { location.hash = '#/setpin'; return; }
    else if (!name || name === 'login') { location.hash = isStaff() ? '#/dashboard' : '#/accounts'; return; }
    dirty = false;
    renderChrome();
    const y = window.scrollY;
    (routes[name] || viewAccounts)(parts.slice(1));
    if (keepScroll === true) setTimeout(() => window.scrollTo(0, y), 50); else window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', () => go());
  netBar();

  /* ---------- accessibility + error placement, applied to every screen as it is drawn ---------- */
  let uid = 0;
  function polish(root) {
    // every label points at its field, so tapping the label focuses it and screen readers read it
    root.querySelectorAll('label:not([for])').forEach((l) => {
      if (l.querySelector('input,select,textarea')) return;
      let f = l.nextElementSibling; if (f && !/^(INPUT|SELECT|TEXTAREA)$/.test(f.tagName)) f = f.querySelector && f.querySelector('input,select,textarea');
      if (!f) return; if (!f.id) f.id = 'f' + (++uid); l.htmlFor = f.id;
    });
    // tappable rows work with keyboard and are announced as links
    root.querySelectorAll('div[data-mid]').forEach((el) => { if (!el.hasAttribute('tabindex')) { el.tabIndex = 0; el.setAttribute('role', 'link'); } });
    root.querySelectorAll('.err').forEach((el) => { if (!el.hasAttribute('role')) el.setAttribute('role', 'alert'); });
  }
  new MutationObserver((muts) => {
    polish(document.body);
    // an error message that just got text is brought into view (it may be below the screen on a long form)
    muts.forEach((m) => { const t = m.target.nodeType === 3 ? m.target.parentElement : m.target; if (t && t.classList && t.classList.contains('err') && t.textContent.trim()) t.scrollIntoView({ block: 'center', behavior: 'smooth' }); });
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('div[data-mid]')) { e.preventDefault(); e.target.click(); } });

  function logout(silent) {
    if (state.token && !silent) api('logout').catch(() => {});
    state.token = null; state.user = null; state.accounts = null;
    clearCache(); store.del('token'); store.del('user');
    location.hash = '#/login';
    if (silent) toast('Please log in again');
  }

  /* ---------- views ---------- */
  function viewLogin() {
    renderChrome();
    let tab = store.get('loginTab') === 'admin' ? 'admin' : 'member';
    // Link from the PIN SMS: ?id=ATFS-0003 fills in the ID (never the PIN), then the address is cleaned.
    let linkId = '';
    try { linkId = (new URLSearchParams(location.search).get('id') || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20); } catch (e) { linkId = ''; }
    if (linkId) { tab = /^ATFS-/.test(linkId) ? 'member' : 'admin'; try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) { /* ignore */ } }
    view.innerHTML = '<div class="lhead"><img src="logo-seal.svg" alt="" width="132" height="132"><h1>At-Taqwa Somiti</h1><p>Assalamu alaikum. Sign in to continue.</p></div>' +
      '<form id="lf" class="lcard"><div class="seg"><button type="button" id="tm">Member</button><button type="button" id="ta">Admin</button></div>' +
      '<label for="lid" id="lidl"></label><div class="idw"><span id="lpre" aria-hidden="true">ATFS-</span><input id="lid" autocomplete="username" autocapitalize="characters" autocorrect="off" spellcheck="false" required></div>' +
      '<label for="lpin">6-digit PIN</label><div class="pinw"><input id="lpin" type="password" inputmode="numeric" autocomplete="current-password" maxlength="6" required><div class="pinc" aria-hidden="true">' + '<i></i>'.repeat(6) + '</div></div>' +
      '<button class="btn" id="lbtn">Sign in</button><div id="lerr" class="err"></div><p class="muted" id="lhelp"></p></form>' +
      '<p class="lfoot">Your PIN is private. The Somiti will never ask for it by phone or message.</p>';
    const setTab = (t) => {
      tab = t; store.set('loginTab', t);
      $('#tm').classList.toggle('on', t === 'member'); $('#ta').classList.toggle('on', t === 'admin');
      $('#tm').setAttribute('aria-pressed', t === 'member'); $('#ta').setAttribute('aria-pressed', t === 'admin');
      $('#lidl').textContent = t === 'admin' ? 'Admin ID' : 'Member ID';
      const l = $('#lid'), num = t === 'member';
      // Members type only the number; "ATFS-" is fixed in front. Anything already typed is kept as its digits.
      if (num) l.value = l.value.replace(/\D/g, '').slice(0, 5);
      l.placeholder = num ? '0003' : 'ADMIN-01';
      l.inputMode = num ? 'numeric' : 'text'; l.maxLength = num ? 5 : 20;
      l.setAttribute('aria-label', num ? 'Member ID number, after ATFS-' : 'Admin ID');
      $('#lpre').classList.toggle('hidden', !num); l.parentNode.classList.toggle('pre', num);
      $('#lhelp').textContent = t === 'admin' ? 'Forgot your PIN? Another admin can reset it.' : 'Forgot your PIN? Ask the admin to reset it.';
    };
    $('#tm').onclick = () => setTab('member'); $('#ta').onclick = () => setTab('admin'); setTab(tab);
    const cells = view.querySelectorAll('.pinc i');
    const paintPin = () => { const p = $('#lpin'); const v = p.value.replace(/\D/g, '').slice(0, 6); if (v !== p.value) p.value = v; cells.forEach((c, i) => { c.className = (i < v.length ? 'f' : '') + (i === Math.min(v.length, 5) ? ' cur' : ''); }); };
    $('#lpin').oninput = paintPin; paintPin();
    $('#lid').oninput = () => { const l = $('#lid'); if (tab !== 'member') return; const v = l.value.replace(/\D/g, '').slice(0, 5); if (v !== l.value) l.value = v; if (v.length === 4) $('#lpin').focus(); };
    const fullId = () => { const v = $('#lid').value.trim().toUpperCase(); if (tab !== 'member') return v; const d = v.replace(/\D/g, ''); return d ? 'ATFS-' + d.padStart(4, '0') : ''; };
    if (linkId) { $('#lid').value = tab === 'member' ? linkId.replace(/\D/g, '') : linkId; setTimeout(() => $('#lpin').focus(), 100); }
    $('#lf').onsubmit = async (e) => {
      e.preventDefault();
      const b = $('#lbtn'); b.disabled = true; b.textContent = 'Checking…'; $('#lerr').textContent = '';
      try {
        const id = fullId(); if (!id) throw new Error('Type your member number');
        const r = await api('login', { userId: id, pin: $('#lpin').value.trim() });
        state.token = r.token; state.user = r.user; store.set('token', r.token); store.set('user', r.user);
        location.hash = isStaff() ? '#/dashboard' : '#/accounts';
      } catch (err) { $('#lerr').textContent = err.message; b.disabled = false; b.textContent = 'Sign in'; $('#lpin').value = ''; paintPin(); }
    };
  }

  /* First login (or after a PIN reset): the user must choose a PIN only they know. */
  function viewSetPin() {
    if (!state.user || !state.user.mustChangePin) { location.hash = isStaff() ? '#/dashboard' : '#/accounts'; return; }
    view.innerHTML = '<div class="lhead"><h1>Set your own PIN</h1><p>The PIN you were given is only for the first login.<br>Choose a new 6-digit PIN that only you know.</p></div>' +
      '<div class="lcard"><form id="sf"><label for="so" style="margin-top:4px">PIN you were given</label><input id="so" type="password" inputmode="numeric" autocomplete="current-password" maxlength="6" required>' +
      '<label for="sn">New PIN (6 digits)</label><input id="sn" type="password" inputmode="numeric" autocomplete="new-password" maxlength="6" required>' +
      '<label for="sn2">New PIN again</label><input id="sn2" type="password" inputmode="numeric" autocomplete="new-password" maxlength="6" required>' +
      '<button class="btn" id="sb">Save PIN</button><div id="serr" class="err"></div></form><button class="btn sec" id="slo">Log out</button></div>' +
      '<p class="lfoot">Signed in as ' + esc(state.user.id) + '</p>';
    $('#slo').onclick = () => logout();
    $('#sf').onsubmit = async (e) => {
      e.preventDefault(); const b = $('#sb'); $('#serr').textContent = '';
      if (!/^\d{6}$/.test($('#sn').value)) { $('#serr').textContent = 'PIN must be exactly 6 digits'; return; }
      if ($('#sn').value !== $('#sn2').value) { $('#serr').textContent = 'The two new PINs are not the same'; return; }
      b.disabled = true; b.textContent = 'Saving…';
      try {
        await api('changePin', { oldPin: $('#so').value, newPin: $('#sn').value });
        state.user.mustChangePin = false; store.set('user', state.user); toast('PIN saved');
        location.hash = isStaff() ? '#/dashboard' : '#/accounts';
      } catch (err) { $('#serr').textContent = err.message; b.disabled = false; b.textContent = 'Save PIN'; }
    };
  }

  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  async function viewDashboard() {
    busy();
    try {
      const d = await api('dashboard');
      const sec = (s) => '<h3>' + esc(s.section || 'Summary') + '</h3><div class="card">' + s.items.map((i) => {
        const ok = /^ok$/i.test(i.value);
        return '<div class="kv"><span class="l">' + esc(i.label.replace(/\s*\((type here|calculated|liability|income)[^)]*\)/i, '')) + '</span><span class="v">' + (ok ? '<span class="chip ok">OK</span>' : esc(i.value)) + '</span></div>';
      }).join('') + '</div>';
      const due = d.members.filter((m) => /due/i.test(m.status)).sort((a, b) => dueN(b.status) - dueN(a.status));
      const all = []; d.left.concat(d.right).forEach((s) => s.items.forEach((i) => all.push(i)));
      const val = (re) => { const i = all.find((x) => re.test(x.label)); return i ? i.value : null; };
      const now = new Date();
      const pct = val(/^paid for this month/i), totalDue = val(/^total due/i), cash = val(/^cash in hand/i), recv = val(/^received this month/i);
      const pctN = Math.max(0, Math.min(100, parseFloat(pct) || 0));
      const SHOW = 5;
      view.innerHTML = '<div class="hrow"><h2>Dashboard</h2><span class="sub">' + MONTHS[now.getMonth()] + ' ' + now.getFullYear() + '</span></div>' +
        '<div class="hero"><div class="l">Total balance · all funds</div><div class="big">' + amt(val(/^total balance/i)) + '</div>' +
        '<div class="foot"><div>Cash in hand<b>' + (cash === null ? '-' : esc(cash) + ' Tk') + '</b></div><a href="#/cash">Cash book →</a></div></div>' +
        '<div class="grid tiles"><div class="stat tile"><div class="l">Received this month</div><div class="v">' + (recv === null ? '-' : esc(recv) + ' Tk') + '</div>' +
        (pct ? '<div class="bar" role="img" aria-label="' + esc(pct) + ' of members paid"><i style="width:' + pctN + '%"></i></div><div class="s">' + esc(pct) + ' of members paid</div>' : '') + '</div>' +
        '<a class="stat tile" href="#/accounts/due"><div class="l">Members due</div><div class="v' + (due.length ? ' red' : '') + '">' + due.length + '</div>' + (totalDue ? '<div class="s">' + esc(totalDue) + ' Tk to collect</div>' : '') + '</a></div>' +
        '<div class="sech" id="duelist"><b>Members with dues</b>' + (due.length > SHOW ? '<a href="#/accounts/due">See all ' + due.length + '</a>' : '') + '</div><div class="card list">' +
        (due.length ? due.slice(0, SHOW).map((m) => '<div class="item" data-mid="' + esc(m.mid) + '"><div><div class="t">' + esc(m.name) + '</div><div class="s">' + esc(m.mid) + ' · up to ' + esc(mlab(m.paidUpTo)) + '</div></div><div class="row">' + statusChip(m.status) + (can('payments') ? '<a class="btn sm sec" href="#/pay/' + esc(m.mid) + '" data-stop>Collect</a>' : '') + '</div></div>').join('') : '<div class="muted" style="padding:14px 0">Nobody is due.</div>') + '</div>' +
        (d.funds && d.funds.length ? '<div class="sech"><b>Funds</b><a href="#/funds">Open</a></div><div class="card list">' + d.funds.map((f) => '<div class="item" data-fundgo="' + esc(f.id) + '"><div><div class="t">' + esc(cap(f.name)) + '</div><div class="s">' + (f.manager ? 'Manager: ' + esc(f.manager.name) + ' · holds ' + tk(f.withManager) + ' Tk' : 'No manager yet') + '</div></div><span class="amt">' + tk(f.balance) + ' Tk</span></div>').join('') + '</div>' : '') +
        '<details class="more"><summary>All figures</summary>' + d.left.map(sec).join('') + d.right.map(sec).join('') + '</details>';
      view.querySelectorAll('[data-fundgo]').forEach((el) => el.onclick = () => { location.hash = '#/fund/' + el.dataset.fundgo; });
      view.querySelectorAll('[data-mid]').forEach((el) => el.onclick = (ev) => { if (ev.target.closest('[data-stop]')) return; location.hash = '#/ledger/' + el.dataset.mid; });
    } catch (e) { fail(e); }
  }

  async function loadAccounts(force) {
    if (!state.accounts || force) state.accounts = await api('accounts');
    return state.accounts;
  }

  async function viewAccounts(args) {
    busy();
    try {
      const list = await loadAccounts(true);
      if (!isStaff()) {
        const total = list.reduce((s, a) => s + Number(String(a.totalDeposit).replace(/[^0-9.]/g, '') || 0), 0);
        const need = list.filter((a) => dueN(a.status)).length;
        const first = String(state.user.name || '').trim().split(/\s+/)[0];
        view.innerHTML = '<div class="hello">Assalamu alaikum' + (first ? ', ' + esc(first) : '') + '</div><h2>My Accounts</h2>' +
          (list.length ? '<div class="hero"><div class="l">Total deposit · ' + list.length + ' account' + (list.length > 1 ? 's' : '') + '</div><div class="big">' + tk(total) + '<span class="tk">Tk</span></div>' +
            '<div class="foot"><span class="note">' + (need ? need + ' account' + (need > 1 ? 's need' : ' needs') + ' attention' : (list.length > 1 ? 'All accounts are up to date' : 'Your account is up to date')) + '</span></div></div>' : '') +
          list.map((a) => { const d = dueN(a.status); return '<div class="card acard" data-mid="' + esc(a.mid) + '"><div class="hd"><span class="av' + (d ? ' gold' : '') + '" aria-hidden="true">' + esc(initials(a.name)) + '</span><div><div class="t" style="font-weight:700">' + esc(a.name) + '</div><div class="muted" style="font-size:12px">' + esc(a.mid) + '</div></div>' + statusChip(a.status, true) + '</div>' +
            '<div class="two"><div><div class="l">Total deposit</div><b>' + esc(a.totalDeposit) + ' Tk</b></div><div><div class="l">Paid up to</div><b' + (d ? ' class="red"' : '') + '>' + esc(mlab(a.paidUpTo)) + '</b></div></div>' +
            (d ? '<a class="btn" href="#/dues/' + esc(a.mid) + '" data-stop>View dues</a>' : '') + '</div>'; }).join('') +
          (list.length ? '' : '<div class="card muted">No accounts linked to your login yet.</div>');
        view.querySelectorAll('.acard[data-mid]').forEach((el) => el.onclick = (ev) => { if (ev.target.closest('[data-stop]')) return; location.hash = '#/ledger/' + el.dataset.mid; });
        return;
      }
      let f = ['due', 'adv', 'paid', 'inactive'].indexOf(args && args[0]) >= 0 ? args[0] : 'all';
      const is = { all: () => true, due: (a) => dueN(a.status) > 0, adv: (a) => /adv/i.test(a.status), paid: (a) => !dueN(a.status) && !/adv/i.test(a.status), inactive: (a) => !!a.inactive };
      const cnt = (k) => list.filter(is[k]).length;
      const F = [['all', 'All', list.length], ['adv', 'Advance', 0], ['paid', 'Paid', 0], ['due', 'Due', cnt('due')], ['inactive', 'Inactive', 0]];
      view.innerHTML = '<div class="hrow c"><h2>Accounts <small>' + list.length + ' member' + (list.length === 1 ? '' : 's') + '</small></h2>' + (state.user.role === 'admin' ? '<a class="btn sm" href="#/member">+ Add</a>' : '') + '</div>' +
        '<input class="search" id="q" type="search" placeholder="Search name or ID" aria-label="Search name or ID" autocomplete="off">' +
        '<div class="fch" id="fc">' + F.map(([k, l, n]) => '<button type="button" data-f="' + k + '">' + l + (n ? '<span>' + n + '</span>' : '') + '</button>').join('') + '</div><div class="card list" id="al"></div>';
      const draw = () => {
        const q = $('#q').value.trim().toLowerCase();
        $('#fc').querySelectorAll('button').forEach((b) => { b.classList.toggle('on', b.dataset.f === f); b.setAttribute('aria-pressed', b.dataset.f === f); });
        const rows = list.filter((a) => is[f](a) && (!q || (a.name + ' ' + a.mid).toLowerCase().indexOf(q) >= 0));
        $('#al').innerHTML = rows.map((a) =>
          '<div class="item' + (a.inactive ? ' off' : '') + '" data-mid="' + esc(a.mid) + '"><div><div class="t">' + esc(a.name) + (a.inactive ? ' <span class="chip xs">Inactive</span>' : '') + (a.scOwed ? ' <span class="chip xs due">SC due ' + tk(a.scOwed) + '</span>' : '') + '</div><div class="s">' + esc(a.mid) + ' · ' + esc(a.totalDeposit) + ' Tk · to ' + esc(mlab(a.paidUpTo)) + (a.holder && a.holder !== a.mid ? ' · under ' + esc(a.holder) : '') + '</div></div>' + statusChip(a.status) + '</div>').join('') +
          (f === 'all' ? [['ATFS-0000', 'Masjid fund', 'masjid mosjid fund atfs-0000'], ['DARS-0000', 'Dars fund', 'dars fund dars-0000']].filter((x) => !q || x[2].indexOf(q) >= 0).map((x) => '<div class="item" data-mid="' + x[0] + '" data-fundrow="1"><div><div class="t">' + x[1] + '</div><div class="s">' + x[0] + ' · donations</div></div><span class="chip">Fund</span></div>').join('') : '') ||
          '<div class="muted" style="padding:16px 0">No account found</div>';
        $('#al').querySelectorAll('[data-mid]').forEach((el) => el.onclick = () => location.hash = (el.dataset.fundrow && myFundIds().indexOf(el.dataset.mid) >= 0 ? '#/fund/' : '#/ledger/') + el.dataset.mid);
      };
      $('#fc').querySelectorAll('button').forEach((b) => b.onclick = () => { f = b.dataset.f; draw(); });
      $('#q').oninput = draw; draw();
    } catch (e) { fail(e); }
  }

  /* One account's unpaid months, for the member (and staff). */
  async function viewDues(args) {
    busy();
    try {
      const list = await loadAccounts();
      const a = list.find((x) => x.mid === args[0]);
      if (!a) { location.hash = '#/accounts'; return; }
      const n = dueN(a.status);
      const num = (v) => Number(String(v).replace(/[^0-9.]/g, '') || 0);
      const rate = Number(a.rate) || (num(a.monthsPaid) ? num(a.totalDeposit) / num(a.monthsPaid) : 0);
      const ks = []; if (typeof a.nextKey === 'number') for (let i = 0; i < n; i++) ks.push(a.nextKey + i);
      const lab = (k) => MON[k % 12] + ' ' + Math.floor(k / 12);
      view.innerHTML = '<a class="back" href="#/accounts"><i>' + IC.back + '</i>Dues</a>' +
        '<h2 style="font-size:22px;margin-bottom:2px">' + esc(a.name) + '</h2><div class="sub" style="margin-bottom:14px">' + esc(a.mid) + ' · Paid up to ' + esc(mlab(a.paidUpTo)) + '</div>' +
        (n ? '<div class="card">' + (rate ? '<div class="muted">Amount due</div><div class="total" style="font-size:34px;color:var(--red)">' + tk(n * rate) + '<span class="tk" style="color:var(--red)">Tk</span></div>' : '') +
          '<div class="two" style="' + (rate ? 'border-top:1px solid var(--line);margin-top:10px;padding-top:12px' : '') + '"><div><div class="l">Months due</div><b>' + n + '</b></div>' + (rate ? '<div><div class="l">Monthly deposit</div><b>' + tk(rate) + ' Tk</b></div>' : '') + '</div>' +
          (a.scOwed ? '<div class="kv" style="border-top:1px solid var(--line);margin-top:12px;padding-bottom:0"><span class="l">Service charge due</span><span class="v" style="color:var(--red)">' + tk(a.scOwed) + ' Tk</span></div>' : '') + '</div>' +
          (ks.length ? '<div class="sech"><b>Unpaid months</b><span class="sub">' + lab(ks[0]) + (ks.length > 1 ? ' – ' + lab(ks[ks.length - 1]) : '') + '</span></div><div class="months">' + ks.map((k) => '<div>' + MON[k % 12] + '<small>' + Math.floor(k / 12) + '</small></div>').join('') + '</div>' : '')
          : '<div class="card"><b>Nothing is due</b><div class="muted">This account is paid up to ' + esc(mlab(a.paidUpTo)) + '.</div></div>') +
        (isStaff() ? (can('payments') && n ? '<a class="btn" href="#/pay/' + esc(a.mid) + '">Collect payment</a>' : '')
          : '<div class="infon">' + IC.info + '<span>Pay your collector in cash or by bKash. Your account updates once the admin records it.</span></div>') +
        '<a class="btn sec" href="#/ledger/' + esc(a.mid) + '">Payment history</a>';
    } catch (e) { fail(e); }
  }

  async function viewLedger(args) {
    const mid = args[0];
    busy();
    try {
      const L = await api('ledger', { mid });
      const s = L.summary || {};
      const total = L.entries.reduce((t, e) => t + e.deposit, 0);
      view.innerHTML = '<a class="back" href="#/accounts"><i>' + IC.back + '</i>' + (isStaff() ? 'Accounts' : 'My Accounts') + '</a><h2 style="font-size:22px">' + esc(L.name) + '</h2>' +
        '<div class="card"><div class="kv"><span class="l">Member ID</span><span class="v">' + esc(L.mid) + '</span></div>' +
        (L.phone ? '<div class="kv"><span class="l">Mobile</span><span class="v">' + esc(L.phone) + '</span></div>' : '') +
        (s.mid ? '<div class="kv"><span class="l">Months paid</span><span class="v">' + esc(s.monthsPaid) + '</span></div>' +
          '<div class="kv"><span class="l">Total deposit</span><span class="v">' + esc(s.totalDeposit) + ' Tk</span></div>' +
          '<div class="kv"><span class="l">Service charge</span><span class="v">' + esc(s.serviceCharge) + ' Tk</span></div>' +
          '<div class="kv"><span class="l">Paid up to</span><span class="v">' + esc(s.paidUpTo) + '</span></div>' +
          '<div class="kv"><span class="l">Status</span><span class="v">' + statusChip(s.status) + '</span></div>' +
          (L.scOwed ? '<div class="kv"><span class="l">Service charge due</span><span class="v" style="color:var(--red)">' + tk(L.scOwed) + ' Tk</span></div>' : '')
          : '<div class="kv"><span class="l">Total received</span><span class="v">' + tk(total) + ' Tk</span></div>') +
        '</div>' + (can('payments') && s.mid && L.mid !== 'ATFS-0000' ? '<a class="btn" href="#/pay/' + esc(L.mid) + '">Collect payment</a>' : '') + (!isStaff() && dueN(s.status) ? '<a class="btn" href="#/dues/' + esc(L.mid) + '">View dues</a>' : '') +
        '<div class="acts"><button class="btn sm sec" id="pdf">Statement PDF</button>' +
        (L.mid !== 'ATFS-0000' ? '<a class="btn sm sec" href="#/profile/' + esc(L.mid) + '">Profile</a>' : '') +
        (L.scOwed && can('payments') ? '<a class="btn sm sec" href="#/scdue/' + esc(L.mid) + '">Collect SC ' + tk(L.scOwed) + ' Tk</a>' : '') + '</div>' +
        (L.donations && L.donations.length ? '<h3>Fund donations (' + tk(L.donations.reduce((t, d) => t + d.amount, 0)) + ' Tk)</h3><div class="card">' + L.donations.map((d) => '<div class="ent"><div><b>' + esc(d.date) + '</b><div class="muted">' + esc([d.fund ? cap(d.fund) : '', d.receipt].filter(Boolean).join(' · ')) + '</div></div><div class="amt">' + tk(d.amount) + '</div></div>').join('') + '</div>' : '') +
        '<h3>History (' + L.entries.length + ')</h3><div class="card">' +
        (L.entries.map((e, i) => '<div class="ent"><div><b>' + esc(e.forMonth) + '</b><div class="muted">Paid ' + esc(e.date) + (e.receipt ? ' · ' + esc(e.receipt) : '') + (e.remarks ? ' · ' + esc(e.remarks) : '') + '</div>' +
          '<div class="row" style="margin-top:4px;gap:6px">' + (e.receipt ? '<button class="btn sm sec" data-share="' + i + '">Receipt</button>' : '') + (state.user.role === 'admin' ? '<button class="btn sm sec" data-void="' + i + '" aria-label="More actions for ' + esc(e.forMonth) + '">⋯</button>' : '') + '</div></div>' +
          '<div class="amt">' + tk(e.deposit) + (e.sc ? '<div class="muted">+' + tk(e.sc) + ' SC</div>' : '') + '</div></div>').join('') || '<div class="muted">No entries yet</div>') + '</div>' +
        (state.user.role === 'admin' && L.mid !== 'ATFS-0000' && s.mid ? '<p style="text-align:center;margin-top:24px"><a class="quiet" href="#/close/' + esc(L.mid) + '">Close this account / withdrawal…</a></p>' : '');
      $('#pdf').onclick = () => statementPdf(L);
      view.querySelectorAll('[data-share]').forEach((b) => b.onclick = () => {
        const e = L.entries[+b.dataset.share]; const same = L.entries.filter((x) => x.receipt === e.receipt);
        shareReceipt({ receipt: e.receipt, member: L.mid + ' · ' + L.name, forText: same.length > 1 ? same[same.length - 1].forMonth + ' to ' + same[0].forMonth + ' (' + same.length + ' months)' : e.forMonth, date: e.date, collectedBy: e.collectedBy, amount: same.reduce((t, x) => t + x.deposit + x.sc, 0) });
      });
      view.querySelectorAll('[data-void]').forEach((b) => b.onclick = () => {
        const e = L.entries[+b.dataset.void];
        const payload = e.receipt ? { tab: 'Receive', receipt: e.receipt } : { tab: 'Receive', row: e.row, mid: L.mid, forMonth: e.forMonth, deposit: e.deposit };
        const n = e.receipt ? L.entries.filter((x) => x.receipt === e.receipt).length : 1;
        const what = e.receipt ? 'Receipt ' + e.receipt + ' (' + n + ' month' + (n > 1 ? 's' : '') + ')' : e.forMonth + ' entry';
        rowMenu(what, [{ label: 'Void this ' + (e.receipt && n > 1 ? 'whole receipt' : 'entry') + '…', danger: true, run: () => voidFlow(payload, what, () => viewLedger([L.mid])) }]);
      });
    } catch (e) { fail(e); }
  }

  function loadScript(src) {
    return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Could not load PDF tool. Check internet.')); document.head.appendChild(s); });
  }
  async function statementPdf(L) {
    try {
      toast('Preparing PDF…');
      if (!window.jspdf) {
        await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
        await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js');
      }
      const clean = (s) => String(s || '').replace(/[^\x20-\x7E]/g, '').trim(); // PDF font is Latin only
      const s = L.summary || {};
      if (/[^\x00-\x7F]/.test(L.name + L.entries.map((e) => e.remarks).join(''))) { statementAsPicture(L, s); return; }
      const doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' });
      doc.setFontSize(16); doc.text('At-Taqwa Somiti', 40, 50);
      doc.setFontSize(11); doc.text('Member Statement', 40, 68);
      doc.setFontSize(10);
      const lines = [['Member ID', L.mid], ['Name', clean(L.name)], ['Months paid', s.monthsPaid], ['Total deposit (Tk)', s.totalDeposit], ['Service charge (Tk)', s.serviceCharge], ['Paid up to', s.paidUpTo], ['Status', s.status], ['Printed', new Date().toDateString()]];
      let y = 92; lines.forEach(([k, v]) => { if (v) { doc.text(k + ':', 40, y); doc.text(String(v), 170, y); y += 15; } });
      doc.autoTable({ startY: y + 8, head: [['Deposit Date', 'For Month', 'Deposit', 'Service Charge', 'Receipt', 'Remarks']],
        body: L.entries.map((e) => [e.date, e.forMonth, tk(e.deposit), tk(e.sc), e.receipt || '', clean(e.remarks)]),
        styles: { fontSize: 8 }, headStyles: { fillColor: [15, 91, 70] } });
      doc.save(L.mid + '-statement.pdf');
    } catch (e) { toast(e.message); }
  }

  /* The PDF library has no Bangla font and cannot shape Bangla letters. The phone can, so each page is drawn on a canvas and placed in the PDF. */
  function statementAsPicture(L, s) {
    const W = 1240, H = 1754, F = 'system-ui, "Noto Sans Bengali", sans-serif';
    const doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' });
    const cols = [[60, 'Deposit Date'], [250, 'For Month'], [430, 'Deposit'], [570, 'Service Charge'], [760, 'Receipt'], [960, 'Remarks']];
    let c, g, y, page = 0;
    const flush = () => { if (page) doc.addPage(); doc.addImage(c.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 595.28, 841.89); page++; };
    const head = () => { g.fillStyle = '#24513f'; g.fillRect(50, y, W - 100, 44); g.fillStyle = '#fff'; g.font = 'bold 22px ' + F; cols.forEach(([x, t]) => g.fillText(t, x, y + 30)); y += 44; };
    const start = () => { c = document.createElement('canvas'); c.width = W; c.height = H; g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); y = 70; };
    start();
    g.fillStyle = '#17211c'; g.font = 'bold 40px ' + F; g.fillText('At-Taqwa Somiti', 60, y + 20); g.font = '26px ' + F; g.fillText('Member Statement', 60, y + 60); y += 110;
    [['Member ID', L.mid], ['Name', L.name], ['Months paid', s.monthsPaid], ['Total deposit (Tk)', s.totalDeposit], ['Service charge (Tk)', s.serviceCharge], ['Paid up to', s.paidUpTo], ['Status', s.status], ['Printed', new Date().toDateString()]]
      .forEach(([k, v]) => { if (v) { g.font = '22px ' + F; g.fillStyle = '#6c766f'; g.fillText(k + ':', 60, y); g.fillStyle = '#17211c'; g.fillText(String(v), 330, y); y += 34; } });
    y += 16; head();
    L.entries.forEach((e, i) => {
      if (y > H - 90) { flush(); start(); head(); }
      if (i % 2) { g.fillStyle = '#f3f6f4'; g.fillRect(50, y, W - 100, 38); }
      g.fillStyle = '#17211c'; g.font = '20px ' + F;
      [e.date, e.forMonth, tk(e.deposit), tk(e.sc), e.receipt || '', String(e.remarks || '').slice(0, 26)].forEach((t, j) => g.fillText(String(t), cols[j][0], y + 26));
      y += 38;
    });
    flush(); doc.save(L.mid + '-statement.pdf');
  }

  async function viewPay(args) {
    if (!can('payments')) { location.hash = '#/accounts'; return; }
    busy();
    let init;
    try { init = await api('payInit'); } catch (e) { return fail(e); }
    const list = init.accounts, money = init.money;
    if (args[0] === 'mosjid') { location.hash = '#/give/ATFS-0000'; return; }
    const mode = 'member';
    const pre = mode === 'member' && args[0] ? args[0] : '';
    const lastCb = store.get('lastCb') || '', lastAcct = store.get('lastAcct') || '';
    const opts = (sel) => list.map((a) => '<option value="' + esc(a.mid) + '"' + (a.mid === sel ? ' selected' : '') + '>' + esc(a.mid + ' · ' + a.name) + '</option>').join('');
    const acct0 = money.indexOf(lastAcct) >= 0 ? lastAcct : money[0];
    const common = '<div class="two"><div><label for="dd">Date</label><input id="dd" type="date" value="' + today() + '"></div>' +
      '<div><label for="cb">Collected by</label><input id="cb" list="cbl" value="' + esc(lastCb) + '" placeholder="Name" autocomplete="off"><datalist id="cbl">' + (init.collectors || []).map((n) => '<option value="' + esc(n) + '">').join('') + '</datalist></div></div>' +
      '<label id="acctl">Received into</label><div class="opts" id="acctb" role="group" aria-labelledby="acctl">' + money.map((a) => '<button type="button" data-a="' + esc(a) + '">' + esc(a) + '</button>').join('') + '</div><select id="acct" class="hidden" aria-hidden="true" tabindex="-1">' + moneyOpts(money, acct0) + '</select>';
    view.innerHTML = '<h2>New payment</h2><div class="tabs"><button type="button" class="on" id="tmem">Deposit</button><button type="button" id="tmos">Masjid fund</button><button type="button" id="tdars">Dars fund</button></div>' +
      '<div class="card" id="payc">' + (mode === 'member'
        ? '<button type="button" class="pick" id="midbtn" aria-label="Choose member">Choose member…</button><input type="hidden" id="mid" value="' + esc(list.some((a) => a.mid === pre) ? pre : '') + '">' +
          '<div id="minfo"></div>' +
          '<div class="lrow"><label for="cnt">Months</label><span id="cov"></span></div><div class="stepper"><button type="button" id="minus" aria-label="One month less">−</button><input id="cnt" type="number" min="1" max="60" value="1" inputmode="numeric"><button type="button" id="plus" aria-label="One month more">+</button></div>' +
          '<label class="check"><input type="checkbox" id="scnow" checked> Service charge paid now</label>' +
          '<label class="check" id="oldwrap" style="display:none"><input type="checkbox" id="oldsc"> <span id="oldtxt"></span></label>' +
          common + '<details class="more"><summary>Add a remark</summary><label for="rm">Remarks</label><input id="rm" autocomplete="off"></details>'
        : '<label style="margin-top:0">Donors</label><div id="donors"></div><button type="button" class="btn sm sec" id="addd" style="margin-top:8px">+ Add donor</button>' + common) +
      '</div><div id="perr" class="err" role="alert"></div><div style="height:130px"></div>' +
      '<div class="paybar"><div class="pb-l"><div class="muted" id="bsub">' + (mode === 'member' ? 'Choose a member' : 'Add a donor') + '</div><div class="total" id="btot">0 Tk</div></div><button type="button" class="btn" id="go" disabled>Save</button></div>';
    $('#tmem').onclick = () => { if (mode !== 'member') location.hash = '#/pay'; };
    $('#tmos').onclick = () => { location.hash = '#/give/ATFS-0000'; };
    $('#tdars').onclick = () => { location.hash = '#/give/DARS-0000'; };
    const paintAcct = () => $('#acctb').querySelectorAll('button').forEach((b) => { const on = b.dataset.a === $('#acct').value; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    $('#acctb').querySelectorAll('button').forEach((b) => b.onclick = () => { $('#acct').value = b.dataset.a; paintAcct(); }); paintAcct();
    const remember = () => { store.set('lastCb', $('#cb').value.trim()); store.set('lastAcct', $('#acct').value); };
    const again = () => { if (location.hash === '#/pay') viewPay([]); else location.hash = '#/pay'; };

    // Member deposit: months and total are worked out on the phone (rates and next month came with payInit). The server checks again when saving.
    const calc = () => {
      const a = list.find((x) => x.mid === $('#mid').value); if (!a) return null;
      const n = Math.max(1, Math.min(60, Math.floor(+$('#cnt').value || 1)));
      const months = []; for (let i = 0; i < n; i++) months.push(monthLabel(a.nextKey + i));
      const scNow = $('#scnow').checked; const old = $('#oldsc').checked ? (a.scOwed || 0) : 0;
      return { a, n, months, scNow, old, dep: init.deposit * n, sc: scNow ? init.sc * n : 0, total: init.deposit * n + (scNow ? init.sc * n : 0) + old };
    };
    const paint = () => {
      const c = calc(); $('#perr').textContent = '';
      if (!c) { $('#bsub').textContent = 'Choose a member'; $('#btot').textContent = '0 Tk'; $('#go').disabled = true; $('#cov').textContent = ''; return; }
      const ka = c.a.nextKey, kb = c.a.nextKey + c.n - 1;
      $('#cov').textContent = 'Covers ' + (c.n === 1 ? MON[ka % 12] + ' ' + Math.floor(ka / 12) : MON[ka % 12] + (Math.floor(ka / 12) !== Math.floor(kb / 12) ? ' ' + Math.floor(ka / 12) : '') + ' – ' + MON[kb % 12] + ' ' + Math.floor(kb / 12));
      $('#bsub').textContent = c.a.name + ' · ' + c.n + ' month' + (c.n > 1 ? 's' : '');
      $('#btot').textContent = tk(c.total) + ' Tk'; $('#go').disabled = false;
    };
    const showMember = () => {
      const a = list.find((x) => x.mid === $('#mid').value);
      $('#midbtn').innerHTML = a ? '<span class="av' + (dueN(a.status) ? ' gold' : '') + '" aria-hidden="true">' + esc(initials(a.name)) + '</span><span class="pt"><span class="t">' + esc(a.name) + '</span><span class="s">' + esc(a.mid) + ' · up to ' + esc(mlab(a.paidUpTo)) + '</span></span>' + statusChip(a.status) : 'Choose member…';
      $('#midbtn').setAttribute('aria-label', a ? 'Member: ' + a.mid + ' ' + a.name + '. Tap to change' : 'Choose member'); $('#midbtn').classList.toggle('has', !!a);
      if (!a) { $('#minfo').innerHTML = ''; $('#oldwrap').style.display = 'none'; $('#oldsc').checked = false; paint(); return; }
      const due = (String(a.status).match(/^(\d+)\s*Due/i) || [])[1];
      $('#minfo').innerHTML = due || a.scOwed ? '<div class="preview" style="margin-top:10px">' +
        (due ? kvRow('Due amount', '<span style="color:var(--red)">' + tk(Number(due) * init.deposit) + ' Tk (' + due + ' months)</span>', true) : '') +
        (a.scOwed ? kvRow('Service charge due', '<span style="color:var(--red)">' + tk(a.scOwed) + ' Tk (' + a.scMonths + ' months)</span>', true) : '') + '</div>' : '';
      $('#cnt').value = due ? Math.min(60, Number(due)) : 1;
      $('#oldsc').checked = false;
      if (a.scOwed) { $('#oldwrap').style.display = ''; $('#oldtxt').textContent = 'Also collect old service charge due (' + tk(a.scOwed) + ' Tk)'; } else $('#oldwrap').style.display = 'none';
      paint();
    };
    $('#midbtn').onclick = async () => { const m = await pickMember(list); if (m) { $('#mid').value = m; dirty = true; showMember(); } };
    $('#cnt').oninput = paint; $('#scnow').onchange = paint; $('#oldsc').onchange = paint;
    $('#minus').onclick = () => { $('#cnt').value = Math.max(1, (+$('#cnt').value || 1) - 1); paint(); };
    $('#plus').onclick = () => { $('#cnt').value = Math.min(60, (+$('#cnt').value || 1) + 1); paint(); };
    if (pre) showMember();
    $('#go').onclick = async () => {
      const b = $('#go'); const c = calc(); if (!c) return;
      const yes = await sheet({ title: 'Save this payment?', focus: false, html: '<div class="preview">' + kvRow('Member', c.a.mid + ' · ' + c.a.name) +
        kvRow('Months', (c.n === 1 ? c.months[0] : c.months[0] + ' → ' + c.months[c.n - 1]) + ' (' + c.n + ')') +
        kvRow('Deposit', tk(init.deposit) + ' × ' + c.n + ' = ' + tk(c.dep)) +
        kvRow('Service charge', c.scNow ? tk(init.sc) + ' × ' + c.n + ' = ' + tk(c.sc) : '<span style="color:var(--red)">not paid now (' + tk(init.sc * c.n) + ' Tk will show as due)</span>', true) +
        (c.old ? kvRow('Old service charge', tk(c.old)) : '') + kvRow('Received into', $('#acct').value) +
        kvRow('Total to collect', '<span class="total">' + tk(c.total) + ' Tk</span>', true) + '</div>', ok: 'Save ' + tk(c.total) + ' Tk' });
      if (!yes) return;
      b.disabled = true; b.textContent = 'Saving…'; $('#perr').textContent = '';
      const mid = c.a.mid, cbv = $('#cb').value, dateTxt = $('#dd').value;
      try {
        remember();
        const r = await api('addPayment', { mid, count: c.n, expectFirst: c.months[0], depositDate: dateTxt, collectedBy: cbv, remarks: $('#rm').value, account: $('#acct').value, scPaid: c.scNow, collectOldSc: !!c.old, deferSms: true });
        state.accounts = null;
        view.innerHTML = '<div class="card"><h2>Saved</h2>' + kvRow('Receipt', r.receipt) + kvRow('Member', r.mid + ' · ' + r.name) + kvRow('Months', r.months.join(', ')) + kvRow('Total', tk(r.total) + ' Tk') +
          (r.oldSc ? kvRow('Incl. old service charge', tk(r.oldSc) + ' Tk') : '') +
          (r.scSkipped ? kvRow('Service charge', '<span style="color:var(--red)">not paid now: shows as due</span>', true) : '') +
          (r.smsPending ? '<div class="kv"><span class="l">SMS</span><span class="v muted" id="smsst">sending…</span></div>' : (r.sms && !r.waOnly ? kvRow('SMS', r.sms) : '')) +
          (r.wa ? '<a class="btn ' + (r.waOnly ? '' : 'sec') + '" style="background:' + (r.waOnly ? '#25D366' : '') + '" href="' + esc(r.wa) + '" target="_blank" rel="noopener">Send on WhatsApp' + (r.waOnly ? ' (no SMS for this number)' : '') + '</a>' : '') +
          '<button class="btn sec" id="shr">Share receipt image</button><button class="btn" id="newp">New payment</button><a class="btn sec" href="#/ledger/' + esc(r.mid) + '">View ledger</a></div>';
        $('#shr').onclick = () => shareReceipt({ receipt: r.receipt, member: r.mid + ' · ' + r.name, forText: r.months.length > 1 ? r.months[0] + ' to ' + r.months[r.months.length - 1] + ' (' + r.months.length + ' months)' : r.months[0], date: dateTxt, collectedBy: cbv, amount: r.total });
        $('#newp').onclick = () => again('member');
        window.scrollTo(0, 0);
        if (r.smsPending) apiLive('sendQueued', { key: r.receipt }).then((q) => { const el = $('#smsst'); if (el) el.textContent = q.sms === 'sent' ? 'sent ✓' : q.sms; if (q.sms !== 'sent') el.style.color = 'var(--red)'; })
          .catch(() => { const el = $('#smsst'); if (el) el.textContent = 'will be sent in a few minutes'; });
      } catch (e) {
        if (/Months changed/.test(e.message)) { clearCache(); toast(e.message, 7000); viewPay([mid]); return; }
        $('#perr').textContent = e.message; toast(e.message, 6000); b.disabled = false; b.textContent = 'Save';
      }
    };
  }

  async function viewTx(args) {
    busy();
    try {
      const LIM = 300;
      const t = await api('transactions', { limit: LIM });
      const full = t.length && ('account' in t[0]); // older server: no account name, no voided entries
      const mk = (s) => { const m = String(s || '').match(/^([A-Za-z]{3})[a-z]*-(\d{4})$/); return m ? Number(m[2]) * 12 + MON.indexOf(m[1]) : null; };
      const groups = [], by = {};
      t.forEach((e) => {
        const k = e.receipt ? (e.voided ? 'v|' : 'r|') + e.receipt : 'row|' + (e.voided ? 'v' : '') + e.row + '|' + e.mid + '|' + e.forMonth;
        let g = by[k]; if (!g) { g = by[k] = { rows: [], e }; groups.push(g); }
        g.rows.push(e);
      });
      if (t.filter((e) => !e.voided).length >= LIM) { for (let i = groups.length - 1; i >= 0; i--) if (!groups[i].e.voided) { groups.splice(i, 1); break; } } // the oldest receipt may be cut in half
      groups.forEach((g) => {
        const e = g.e; g.mos = !!e.fund || e.mid === 'ATFS-0000' || e.mid === 'DARS-0000'; g.voided = !!e.voided;
        g.later = g.rows.some((r) => r.scLater); g.dep = g.rows.reduce((s, r) => s + Number(r.deposit || 0), 0); g.sc = g.rows.reduce((s, r) => s + Number(r.sc || 0), 0);
        const ks = g.rows.map((r) => mk(r.forMonth)).filter((k) => k !== null).sort((a, b) => a - b);
        const n = g.rows.length;
        if (g.mos) { const fn = cap(e.fund || (e.mid === 'DARS-0000' ? 'Dars fund' : 'Masjid fund')); g.name = fn; g.forText = (n === 1 ? (e.remarks || 'Donation') : n + ' donors · ' + g.rows.map((x) => x.remarks).filter(Boolean).slice(0, 2).join(', ') + (n > 2 ? ' +' + (n - 2) : '')); }
        else {
          g.name = e.name;
          const a = ks[0], b = ks[ks.length - 1];
          g.forText = !ks.length ? esc(e.forMonth) : (a === b ? MON[a % 12] + ' ' + Math.floor(a / 12) : MON[a % 12] + (Math.floor(a / 12) !== Math.floor(b / 12) ? ' ' + Math.floor(a / 12) : '') + ' – ' + MON[b % 12] + ' ' + Math.floor(b / 12)) + ' · ' + n + ' month' + (n > 1 ? 's' : '');
        }
        g.meta = [e.receipt, e.account, e.collectedBy ? 'by ' + e.collectedBy : ''].filter(Boolean).join(' · ');
      });
      let f = ['dep', 'mos', 'void'].indexOf(args && args[0]) >= 0 ? args[0] : 'all';
      const is = { all: () => true, dep: (g) => !g.mos && !g.voided, mos: (g) => g.mos && !g.voided, void: (g) => g.voided };
      const F = [['all', 'All'], ['dep', 'Deposits'], ['mos', 'Funds']]; if (full) F.push(['void', 'Voided']);
      view.innerHTML = '<h2>Activity</h2><div class="fch" id="fc">' + F.map(([k, l]) => '<button type="button" data-f="' + k + '">' + l + '</button>').join('') + '</div><div id="txl"></div>';
      const open = (g) => {
        const e = g.e, admin = state.user.role === 'admin';
        const what = (e.receipt ? 'Receipt ' + e.receipt : e.mid + ' ' + e.forMonth) + ' (' + g.name + ')';
        const items = [{ label: 'Open ledger', primary: true, run: () => { location.hash = '#/ledger/' + e.mid; } }];
        if (admin && !g.voided) items.push({ label: e.receipt ? 'Void receipt…' : 'Void entry…', danger: true, run: () => voidFlow(e.receipt ? { tab: 'Receive', receipt: e.receipt } : { tab: 'Receive', row: e.row, mid: e.mid, forMonth: e.forMonth, deposit: e.deposit }, what, () => viewTx([f])) });
        rowMenu('', items, {
          row: true, x: true, label: what,
          html: '<div class="rcpt"><div class="cap">' + (e.receipt ? 'Receipt ' + esc(e.receipt) : 'Entry without receipt number') + '</div><div class="nm">' + esc(g.name) + '</div><div class="muted">' + esc(e.mid) + '</div>' +
            '<div class="big' + (g.voided ? ' void' : '') + '">' + tk(g.dep) + '<span class="tk">Tk</span></div>' +
            (g.voided ? kvRow('Status', '<span class="chip due">Voided</span>', true) + (e.voidedAt ? kvRow('Voided on', e.voidedAt + (e.voidedBy ? ' · by ' + e.voidedBy : '')) : '') + (e.voidReason ? kvRow('Reason', e.voidReason) : '') : '') +
            kvRow('Date', e.date) + kvRow('For', g.forText, true) +
            (g.sc ? kvRow('Service charge' + (g.later ? ' (collected later)' : ''), tk(g.sc) + ' Tk') + (g.later ? '' : kvRow('Total received', tk(g.dep + g.sc) + ' Tk')) : '') +
            (e.account ? kvRow('Received into', e.account) : '') + (e.collectedBy ? kvRow('Collected by', e.collectedBy) : '') + (e.remarks ? kvRow('Remark', e.remarks) : '') + '</div>'
        });
      };
      const draw = () => {
        $('#fc').querySelectorAll('button').forEach((b) => { b.classList.toggle('on', b.dataset.f === f); b.setAttribute('aria-pressed', b.dataset.f === f); });
        const rows = groups.filter(is[f]); let day = null, html = '';
        rows.forEach((g) => {
          if (g.e.date !== day) { html += (day === null ? '' : '</div>') + '<div class="day">' + esc(String(g.e.date).replace(/-/g, ' ')) + '</div><div class="card list">'; day = g.e.date; }
          html += '<div class="item' + (g.voided ? ' void' : '') + '" data-g="' + groups.indexOf(g) + '" role="button" tabindex="0"><div><div class="t">' + esc(g.name) + '</div><div class="s">' + g.forText + '</div>' + (g.meta ? '<div class="s">' + esc(g.meta) + '</div>' : '') + '</div>' +
            '<div class="rt"><span class="amt">' + tk(g.dep) + ' Tk</span>' + (g.voided ? '<span class="chip xs due">Voided</span>' : '') + '</div></div>';
        });
        $('#txl').innerHTML = rows.length ? html + '</div>' : '<div class="card muted">' + (f === 'void' ? 'No voided entries.' : 'Nothing here yet.') + '</div>';
        $('#txl').querySelectorAll('[data-g]').forEach((el) => { el.onclick = () => open(groups[+el.dataset.g]); el.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); el.click(); } }; });
      };
      $('#fc').querySelectorAll('button').forEach((b) => b.onclick = () => { f = b.dataset.f; draw(); });
      draw();
    } catch (e) { fail(e); }
  }

  function viewMore() {
    const u = state.user, admin = u && u.role === 'admin';
    const row = (h, ic, l, hint) => '<a href="' + h + '"><span class="mi">' + ic + '</span><span class="mt">' + l + '</span>' + (hint ? '<span class="mh">' + hint + '</span>' : '') + '<span class="ch">' + IC.chev + '</span></a>';
    const grp = (title, rows) => (rows.length ? '<h3>' + title + '</h3><div class="card menu">' + rows.join('') + '</div>' : '');
    const mem = [], mon = [], rep = [];
    if (admin) mem.push(row('#/member', IC.userPlus, 'Add member'), row('#/users', IC.link, 'Users &amp; account linking'));
    if (can('expenses')) mon.push(row('#/expenses', IC.money, 'Expenses'));
    if (isStaff()) mon.push(row('#/cash', IC.book, 'Cash book', 'Cash · Bank · bKash'), row('#/scdue', IC.receipt, 'Service charge due'));
    if (isStaff() && myFundIds().length) mon.push(row('#/funds', IC.home, admin ? 'Funds &amp; managers' : 'My funds', 'Masjid · Dars'));
    if (isStaff()) rep.push(row('#/report', IC.chart, 'Monthly report'));
    if (admin) rep.push(row('#/reminders', IC.bell, 'Due reminders'), row('#/health', IC.check, 'Data check'), row('#/backups', IC.cloud, 'Backups'));
    view.innerHTML = '<div class="me"><span class="av" aria-hidden="true">' + esc(initials(u.name).slice(0, 1)) + '</span><div><div class="t">' + esc(u.name) + '</div><div class="s">' + esc(u.id) + ' · Signed in</div></div><button type="button" id="lo">Log out</button></div>' +
      grp('Members', mem) + grp('Money', mon) + grp('Reports &amp; data', rep) +
      '<h3>Security</h3><div class="card menu"><button type="button" id="cp"><span class="mi">' + IC.lock + '</span><span class="mt">Change PIN</span><span class="ch">' + IC.chev + '</span></button></div>' +
      '<p class="muted" style="text-align:center;margin-top:18px">To install: open the browser menu and choose “Add to Home screen”.</p>';
    $('#cp').onclick = async () => {
      const v = await sheet({ title: 'Change PIN', fields: [{ id: 'op', label: 'Current PIN', type: 'password', inputmode: 'numeric', required: true }, { id: 'np', label: 'New PIN (6 digits)', type: 'password', inputmode: 'numeric', required: true }, { id: 'np2', label: 'New PIN again', type: 'password', inputmode: 'numeric', required: true }], ok: 'Change PIN' });
      if (!v) return;
      if (!/^\d{6}$/.test(v.np)) { toast('PIN must be exactly 6 digits. Nothing was changed.', 5000); return; }
      if (v.np !== v.np2) { toast('The two new PINs are not the same. Nothing was changed.', 5000); return; }
      try { await api('changePin', { oldPin: v.op, newPin: v.np }); toast('PIN changed'); }
      catch (e) { toast(e.message, 6000); }
    };
    $('#lo').onclick = () => logout();
  }

  /* ---------- Phase 2 screens ---------- */
  const MF = [['name', 'Full name *'], ['phone', 'Mobile (01XXXXXXXXX or with country code)'], ['father', "Father's name"], ['mother', "Mother's name"],
    ['nid', 'NID number'], ['dob', 'Date of birth'], ['presentAddress', 'Present address'], ['permanentAddress', 'Permanent address'],
    ['profession', 'Profession'], ['bloodGroup', 'Blood group'], ['email', 'Email'], ['nationality', 'Nationality'],
    ['nominee', 'Nominee name'], ['nomineeRelation', 'Nominee relation'], ['nomineeAddress', 'Nominee address']]; // monthly deposit is one rate for everyone (Dashboard), so it is not asked per member

  async function viewMemberForm(args) {
    if (!state.user || state.user.role !== 'admin') { location.hash = '#/more'; return; }
    const mid = args[0];
    busy();
    let p = { fields: {} };
    try { if (mid) p = await api('profile', { mid }); } catch (e) { return fail(e); }
    const fields = MF.filter(([k]) => k !== 'nid' || !mid || p.hasNidColumn);
    view.innerHTML = '<a class="back" href="' + (mid ? '#/profile/' + esc(mid) : '#/accounts') + '"><i>' + IC.back + '</i>Back</a><h2>' + (mid ? 'Edit ' + esc(mid) : 'Add member') + '</h2><div class="card">' +
      fields.map(([k, l]) => '<label>' + esc(l) + '</label><input data-f="' + k + '" value="' + esc(p.fields[k] || '') + '"' + (k === 'phone' ? ' inputmode="tel"' : '') + (k === 'dob' ? ' placeholder="e.g. 12-Mar-1990"' : '') + '>').join('') +
      (mid ? '' : '<label>Share account under an existing Account Holder? (optional)</label><input id="holder" placeholder="e.g. ATFS-0002 — leave empty for own login" autocapitalize="characters"><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="sendpin" checked style="width:auto"> Send login PIN by SMS (own login only)</label>') +
      '<button class="btn" id="save">' + (mid ? 'Save changes' : 'Add member') + '</button><div id="ferr" class="err"></div></div>' +
      (mid ? '' : '<p class="muted">The next Member ID is picked automatically. The member appears on the Dashboard straight away.</p>');
    $('#save').onclick = async () => {
      const f = {}; view.querySelectorAll('[data-f]').forEach((i) => { f[i.dataset.f] = i.value.trim(); });
      if (!f.name) { $('#ferr').textContent = 'Name is required'; view.querySelector('[data-f="name"]').focus(); return; }
      const b = $('#save'); b.disabled = true; b.textContent = 'Saving…';
      try {
        if (mid) { await api('updateMember', { mid, fields: f }); toast('Saved'); location.hash = '#/profile/' + mid; return; }
        const r = await api('addMember', { fields: f, holderUserId: $('#holder').value.trim().toUpperCase(), sendPin: $('#sendpin').checked });
        state.accounts = null;
        view.innerHTML = '<div class="card"><h2>✅ Member added</h2><div class="kv"><span class="l">Member ID</span><span class="v">' + esc(r.mid) + '</span></div>' +
          (r.pin ? '<div class="kv"><span class="l">First PIN</span><span class="v">' + esc(r.pin.pin) + '</span></div><div class="kv"><span class="l">SMS</span><span class="v muted">' + esc(r.pin.waOnly ? 'foreign number, use WhatsApp' : r.pin.sms || '-') + '</span></div>' + (r.pin.wa ? '<a class="btn sec" target="_blank" rel="noopener" href="' + esc(r.pin.wa) + '">Send PIN on WhatsApp</a>' : '') : '') +
          '<a class="btn" href="#/pay/' + esc(r.mid) + '">Take first payment</a><button type="button" class="btn sec" id="addmore">Add another</button></div>';
        $('#addmore').onclick = () => viewMemberForm([]);
      } catch (e) { $('#ferr').textContent = e.message; b.disabled = false; b.textContent = mid ? 'Save changes' : 'Add member'; }
    };
  }

  async function viewProfile(args) {
    const mid = args[0]; busy();
    try {
      const p = await api('profile', { mid });
      const label = Object.fromEntries(MF);
      view.innerHTML = '<a class="back" href="#/ledger/' + esc(mid) + '"><i>' + IC.back + '</i>Ledger</a><h2>' + esc(p.fields.name || mid) + '</h2><div class="card">' +
        '<div class="kv"><span class="l">Member ID</span><span class="v">' + esc(mid) + '</span></div>' +
        (p.holder && p.holder !== mid ? '<div class="kv"><span class="l">Account Holder</span><span class="v">' + esc(p.holder) + '</span></div>' : '') +
        Object.keys(p.fields).filter((k) => k !== 'name').map((k) => '<div class="kv"><span class="l">' + esc((label[k] || k).replace(' *', '').replace(/\s*\(.*\)/, '')) + '</span><span class="v">' + (esc(p.fields[k]) || '<span class="muted">—</span>') + '</span></div>').join('') + '</div>' +
        (!p.fields.nominee ? '<div class="card" style="background:var(--redbg)">⚠️ No nominee recorded. Every member should have a nominee.</div>' : '') +
        (state.user.role === 'admin' ? '<a class="btn sec" href="#/member/' + esc(mid) + '">✏️ Edit profile</a>' : '') +
        '<h3>Documents</h3><div class="card" id="docs"><div class="muted">Loading…</div></div>' +
        (state.user.role === 'admin' ? '<div class="card"><b>Upload document</b><label>Type</label><select id="dtype"><option>Photo</option><option>NID front</option><option>NID back</option><option>Nominee NID</option><option>Nominee photo</option><option>Form</option><option>Other</option></select><label>File (photo or PDF)</label><input id="dfile" type="file" accept="image/*,application/pdf"><button class="btn" id="dup">Upload</button><div id="derr" class="err"></div></div>' : '');
      const loadDocs = async () => {
        const d = await api('docs', { mid });
        $('#docs').innerHTML = d.length ? d.map((x) => '<div class="ent"><div><b>' + esc(x.type) + '</b><div class="muted">' + esc(x.at) + '</div></div><button class="btn sm sec" data-doc="' + esc(x.fileId) + '">View</button></div>').join('') : '<div class="muted">No documents yet</div>';
        $('#docs').querySelectorAll('[data-doc]').forEach((b) => b.onclick = async () => {
          b.textContent = '…';
          try {
            const f = await api('doc', { fileId: b.dataset.doc });
            const bin = atob(f.dataUrl.split(',')[1]); const arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            const url = URL.createObjectURL(new Blob([arr], { type: f.dataUrl.slice(5, f.dataUrl.indexOf(';')) }));
            window.open(url, '_blank');
          } catch (e) { toast(e.message); }
          b.textContent = 'View';
        });
      };
      loadDocs().catch((e) => { $('#docs').innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
      if ($('#dup')) $('#dup').onclick = async () => {
        const f = $('#dfile').files[0]; if (!f) { $('#derr').textContent = 'Choose a file'; return; }
        const b = $('#dup'); b.disabled = true; b.textContent = 'Uploading…';
        try { const dataUrl = await shrink(f); await api('uploadDoc', { mid, type: $('#dtype').value, dataUrl }); toast('Uploaded'); $('#dfile').value = ''; await loadDocs(); }
        catch (e) { $('#derr').textContent = e.message; }
        b.disabled = false; b.textContent = 'Upload';
      };
    } catch (e) { fail(e); }
  }

  /** Photos are resized to max 1600px JPEG so uploads stay small; PDFs go as-is. */
  function shrink(file) {
    return new Promise((ok, no) => {
      const rd = new FileReader();
      rd.onerror = () => no(new Error('Could not read file'));
      rd.onload = () => {
        if (file.type === 'application/pdf') { if (rd.result.length > 4e6) return no(new Error('PDF too big (max ~3 MB)')); return ok(rd.result); }
        const img = new Image();
        img.onload = () => { const k = Math.min(1, 1600 / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); ok(c.toDataURL('image/jpeg', 0.82)); };
        img.onerror = () => no(new Error('Not an image'));
        img.src = rd.result;
      };
      rd.readAsDataURL(file);
    });
  }

  async function viewExpenses() {
    if (!can('expenses') && !isStaff()) { location.hash = '#/more'; return; }
    busy();
    try {
      const [d, money, pend] = await Promise.all([api('expenses', { limit: 100 }), moneyAccounts(), api('pending').catch(() => [])]);
      view.innerHTML = '<a class="back" href="#/more"><i>' + IC.back + '</i>More</a><h2>Expenses</h2><div class="grid"><div class="stat"><div class="l">Somiti expenses</div><div class="v">' + tk(d.totals.Somiti) + ' Tk</div></div><div class="stat"><div class="l">Masjid fund expenses</div><div class="v">' + tk(d.totals.Mosjid) + ' Tk</div></div><div class="stat"><div class="l">Dars fund expenses</div><div class="v">' + tk(d.totals.Dars || 0) + ' Tk</div></div>' + (d.totals.Withdrawal ? '<div class="stat"><div class="l">Member withdrawals</div><div class="v">' + tk(d.totals.Withdrawal) + ' Tk</div></div>' : '') + '</div>' +
        (pend.length ? '<h3>Waiting for approval (' + pend.length + ')</h3><div class="card">' + pend.map((p) => '<div class="ent"><div><b>' + esc(p.purpose) + '</b> <span class="chip">' + esc(p.fund) + '</span><div class="muted">' + esc(p.date) + ' · by ' + esc(p.by) + ' · from ' + esc(p.paidFrom) + '</div>' + (can('expenses') && p.by !== state.user.id ? '<div class="row" style="gap:6px;margin-top:4px"><button class="btn sm" data-ok="' + esc(p.id) + '">Approve</button><button class="btn sm sec" data-no="' + esc(p.id) + '">Reject</button></div>' : '<div class="muted">Needs a different person to approve</div>') + '</div><div class="amt">' + tk(p.amount) + '</div></div>').join('') + '</div>' : '') +
        (can('expenses') ? '<h3>New expense</h3><div class="card"><label>Fund</label><div class="tabs"><button class="on" data-fund="Somiti">Somiti</button><button data-fund="Mosjid">Masjid fund</button><button data-fund="Dars">Dars fund</button></div>' +
          '<label>Purpose</label><input id="ep" placeholder="e.g. Bank charge, printing forms"><label>Amount (Tk)</label><input id="ea" type="number" inputmode="numeric"><label>Date</label><input id="ed" type="date" value="' + today() + '"><label>Paid from</label><select id="ef">' + moneyOpts(money) + '</select><label>Remarks (optional)</label><input id="er">' +
          '<button class="btn" id="esave">Save expense</button><div id="eerr" class="err"></div></div>' : '') +
        '<h3>Recent</h3><div class="card">' + (d.rows.map((e) => '<div class="ent"><div><b>' + esc(e.purpose) + '</b> <span class="chip">' + esc(e.fund) + '</span><div class="muted">' + esc(e.date) + (e.paidFrom ? ' · from ' + esc(e.paidFrom) : '') + (e.voucher ? ' · ' + esc(e.voucher) : '') + (e.remarks ? ' · ' + esc(e.remarks) : '') + '</div>' + (state.user.role === 'admin' && e.fund !== 'Withdrawal' ? '<button class="btn sm sec" data-ev="' + esc(e.row) + '|' + esc(e.amount) + '|' + esc(e.voucher) + '" style="margin-top:4px" aria-label="More actions">⋯</button>' : '') + '</div><div class="amt">' + tk(e.amount) + '</div></div>').join('') || '<div class="muted">No expenses yet</div>') + '</div>';
      view.querySelectorAll('[data-ev]').forEach((b) => b.onclick = () => { const [row, amount, voucher] = b.dataset.ev.split('|'); const what = 'Expense ' + (voucher || '') + ' (' + tk(amount) + ' Tk)'; rowMenu(what, [{ label: 'Void…', danger: true, run: () => voidFlow(voucher ? { tab: 'Expenses', receipt: voucher } : { tab: 'Expenses', row: +row, amount: +amount }, what, viewExpenses) }]); });
      view.querySelectorAll('[data-ok],[data-no]').forEach((b) => b.onclick = async () => {
        const ok = !!b.dataset.ok; const id = b.dataset.ok || b.dataset.no;
        if (!await ask((ok ? 'Approve' : 'Reject') + ' this expense?')) return;
        view.querySelectorAll('[data-ok],[data-no]').forEach((x) => { x.disabled = true; });
        try { const r = await api('decide', { id, approve: ok }); toast(ok ? 'Approved ' + r.voucher : 'Rejected'); viewExpenses(); } catch (e) { toast(e.message, 5000); view.querySelectorAll('[data-ok],[data-no]').forEach((x) => { x.disabled = false; }); }
      });
      let fund = 'Somiti';
      const fundAcct = { Mosjid: 'Masjid fund', Dars: 'Dars fund' };
      view.querySelectorAll('[data-fund]').forEach((b) => b.onclick = () => {
        fund = b.dataset.fund; view.querySelectorAll('[data-fund]').forEach((x) => x.classList.toggle('on', x === b));
        // a fund expense may be paid from the money its manager holds
        const sel = $('#ef'); if (!sel) return; const cur = sel.value;
        sel.innerHTML = moneyOpts(money) + (fundAcct[fund] ? '<option value="' + fundAcct[fund] + '">' + fundAcct[fund] + ' (with manager)</option>' : '');
        if (Array.from(sel.options).some((o) => o.value === cur)) sel.value = cur;
      });
      if ($('#esave')) $('#esave').onclick = async () => {
        const amt = Number($('#ea').value || 0);
        if (!$('#ep').value.trim()) { $('#eerr').textContent = 'Enter the purpose'; $('#ep').focus(); return; }
        if (!(amt > 0)) { $('#eerr').textContent = 'Enter an amount'; $('#ea').focus(); return; }
        if (!await ask('Save ' + tk(amt) + ' Tk expense from the ' + ({ Mosjid: 'Masjid', Dars: 'Dars' }[fund] || fund) + ' fund?')) return;
        const sb = $('#esave'); sb.disabled = true; sb.textContent = 'Saving…'; $('#eerr').textContent = '';
        try { const r = await api('addExpense', { fund, purpose: $('#ep').value, amount: amt, date: $('#ed').value, paidFrom: $('#ef').value, remarks: $('#er').value }); if (r.pending) await info('Saved for approval. This is a big amount, so a different admin or management member must approve it before it counts.'); else toast('Saved ' + r.voucher); viewExpenses(); }
        catch (e) { $('#eerr').textContent = e.message; sb.disabled = false; sb.textContent = 'Save expense'; }
      };
    } catch (e) { fail(e); }
  }

  async function viewCash() {
    if (!isStaff()) { location.hash = '#/more'; return; }
    busy();
    try {
      const c = await api('cashbook');
      const admin = state.user.role === 'admin';
      const accOpts = moneyOpts(c.accounts);
      if (!c.started) {
        view.innerHTML = '<a class="back" href="#/more"><i>' + IC.back + '</i>More</a><h2>Cash book</h2><div class="card"><b>Set opening balances</b><p class="muted">Enter how much is in each place at the START of the chosen day (count the cash, check the bank statement). From then on the app tracks every taka automatically, and the bank balance is never typed by hand again.</p>' +
          (admin ? '<label>Start date</label><input id="od" type="date" value="' + today() + '">' + c.accounts.map((a) => '<label>' + esc(a) + ' (Tk)</label><input data-open="' + esc(a) + '" type="number" inputmode="numeric" value="0">').join('') + '<button class="btn" id="osave">Save opening balances</button><div id="oerr" class="err"></div>' : '<p>Ask the admin to set opening balances.</p>') + '</div>';
        if ($('#osave')) $('#osave').onclick = async () => {
          if (!await ask('Save opening balances? This is the starting point for all balances.')) return;
          try { for (const i of view.querySelectorAll('[data-open]')) await api('addCash', { type: 'OPENING', to: i.dataset.open, amount: Number(i.value || 0), date: $('#od').value, note: 'Opening balance' }); toast('Saved'); viewCash(); }
          catch (e) { $('#oerr').textContent = e.message; }
        };
        return;
      }
      const ck = c.check;
      view.innerHTML = '<a class="back" href="#/more"><i>' + IC.back + '</i>More</a><h2>Cash book</h2><div class="muted">Tracking since ' + esc(c.start) + '</div>' +
        '<div class="grid" style="margin-top:10px">' + Object.keys(c.balances).map((a) => '<a class="stat tile" href="#/acct/' + encodeURIComponent(a) + '"><div class="l">' + esc(a) + '</div><div class="v">' + tk(c.balances[a]) + ' Tk</div>' + (c.lastRecon[a] ? '<div class="muted">Checked ' + esc(c.lastRecon[a].date) + (c.lastRecon[a].diff ? ' · <span style="color:var(--red)">diff ' + tk(c.lastRecon[a].diff) + '</span>' : ' · ✓') + '</div>' : '') + '<div class="s">View ledger ›</div></a>').join('') +
        '<div class="stat"><div class="l">Total</div><div class="v">' + tk(c.total) + ' Tk</div></div></div>' +
        '<div class="card" style="margin-top:12px;background:' + (ck.ok ? 'var(--grnbg)' : 'var(--redbg)') + '">' + (ck.ok ? '✅ Matches the Dashboard total' + (c.sinceStart.profit || c.sinceStart.charges ? ' (+ bank profit − charges)' : '') : '⚠️ Does not match the Dashboard: app ' + tk(c.total) + ' vs expected ' + tk(ck.expected) + '. Check opening balances or missing entries.') + '</div>' +
        (c.collectors && c.collectors.length ? '<h3>Cash held by collectors</h3><div class="card">' + c.collectors.map((x) => '<div class="kv"><span class="l">' + esc(x.name) + '</span><span class="v">' + tk(x.holding) + ' Tk</span></div>').join('') + '<div class="muted">Cash they received (into Cash) minus what they handed over.</div></div>' : '') +
        (admin ? '<h3>New entry</h3><div class="card"><div class="tabs" style="flex-wrap:wrap"><button data-t="HANDOVER">Handover</button><button class="on" data-t="TRANSFER">Transfer</button><button data-t="BANK_PROFIT">Bank profit</button><button data-t="BANK_CHARGE">Bank charge</button><button data-t="RECON">Check balance</button></div><div id="cf"></div><button class="btn" id="csave">Save</button><div id="cerr" class="err"></div></div>' : '') +
        '<h3>Entries</h3><div class="card">' + (c.entries.map((e, i) => '<div class="ent"><div><b>' + esc(e.type.replace('_', ' ').toLowerCase()) + '</b><div class="muted">' + esc(e.date) + ' · ' + esc([e.from, e.to].filter(Boolean).join(' → ')) + (e.note ? ' · ' + esc(e.note.replace('|', ' · ')) : '') + '</div>' + (admin ? '<button class="btn sm sec" data-cv="' + i + '" style="margin-top:4px" aria-label="More actions">⋯</button>' : '') + '</div><div class="amt">' + tk(e.amount) + '</div></div>').join('') || '<div class="muted">None</div>') + '</div>';
      if (!admin) return;
      view.querySelectorAll('[data-cv]').forEach((b) => b.onclick = () => {
        const e = c.entries[+b.dataset.cv];
        const what = e.type.replace('_', ' ').toLowerCase().replace(/^./, (x) => x.toUpperCase()) + ' ' + tk(e.amount) + ' Tk' + (e.from || e.to ? ' (' + [e.from, e.to].filter(Boolean).join(' → ') + ')' : '') + ', ' + e.date;
        rowMenu(what, [{ label: 'Void…', danger: true, run: () => voidFlow({ tab: 'Cash', row: e.row, ref: e.ref, type: e.type, amount: e.amount }, what + (e.type === 'OPENING' ? '\nThis is an opening balance: every balance after it will change.' : '\nThe balances go back to what they were before this entry.'), viewCash) }]);
      });
      let t = 'TRANSFER';
      const form = () => {
        const sel = (id, l) => '<label>' + l + '</label><select id="' + id + '">' + accOpts + '</select>';
        $('#cf').innerHTML = (t === 'HANDOVER' ? '<label>Who is handing over the cash</label><input id="cperson" list="cpl"><datalist id="cpl">' + (c.collectors || []).map((x) => '<option value="' + esc(x.name) + '">').join('') + '</datalist>' + sel('cto', 'Handed into') : t === 'TRANSFER' ? sel('cfrom', 'From') + sel('cto', 'To') : t === 'BANK_PROFIT' ? sel('cto', 'Into') : t === 'BANK_CHARGE' ? sel('cfrom', 'From') : sel('cacc', 'Account')) +
          '<label>' + (t === 'RECON' ? 'Real balance (count cash / bank statement)' : 'Amount (Tk)') + '</label><input id="camt" type="number" inputmode="numeric"><label>Date</label><input id="cdate" type="date" value="' + today() + '"><label>Note</label><input id="cnote">';
        if (t === 'TRANSFER' && $('#cto').options.length > 1) $('#cto').selectedIndex = 1;
      };
      view.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => { t = b.dataset.t; view.querySelectorAll('[data-t]').forEach((x) => x.classList.toggle('on', x === b)); form(); });
      form();
      $('#csave').onclick = async () => {
        try {
          const v = (id) => ($('#' + id) || {}).value;
          if (t === 'RECON') { const r = await api('reconcile', { account: v('cacc'), statementBalance: v('camt'), date: v('cdate'), note: v('cnote') }); await info(r.account + ': real ' + tk(r.statement) + ', app ' + tk(r.app) + (r.difference ? '\nDifference: ' + tk(r.difference) + ' Tk. Find the missing entry.' : '\n✓ Matches')); }
          else await api('addCash', { type: t, from: v('cfrom'), to: v('cto'), person: v('cperson'), amount: v('camt'), date: v('cdate'), note: v('cnote') });
          toast('Saved'); viewCash();
        } catch (e) { $('#cerr').textContent = e.message; }
      };
    } catch (e) { fail(e); }
  }

  /* Ledger of one money account (Cash / Bank / bKash): every in and out for a month, with a running balance. */
  async function viewAcct(args) {
    if (!isStaff()) { location.hash = '#/more'; return; }
    const acct = decodeURIComponent(args[0] || ''); const month = args[1] || '';
    busy();
    try {
      const L = await api('acctLedger', { account: acct, month });
      if (!L.started) { view.innerHTML = '<a class="back" href="#/cash"><i>' + IC.back + '</i>Cash book</a><h2>Account ledger</h2><div class="card">Set opening balances in the Cash book first.</div>'; return; }
      const i = L.months.indexOf(L.month); const prev = i > 0 ? L.months[i - 1] : '', next = i >= 0 && i < L.months.length - 1 ? L.months[i + 1] : '';
      const link = (a, m) => '#/acct/' + encodeURIComponent(a) + (m ? '/' + m : '');
      view.innerHTML = '<a class="back" href="#/cash"><i>' + IC.back + '</i>Cash book</a><h2>' + esc(L.account) + ' ledger</h2>' +
        '<div class="tabs">' + L.accounts.map((a) => '<button type="button" class="' + (a === L.account ? 'on' : '') + '" data-acc="' + esc(a) + '">' + esc(a) + '</button>').join('') + '</div>' +
        '<div class="mnav">' + (prev ? '<a class="btn sm sec" href="' + link(L.account, prev) + '" aria-label="Previous month">‹</a>' : '<span class="btn sm sec off" aria-hidden="true">‹</span>') +
        '<b>' + esc(L.label) + '</b>' + (next ? '<a class="btn sm sec" href="' + link(L.account, next) + '" aria-label="Next month">›</a>' : '<span class="btn sm sec off" aria-hidden="true">›</span>') + '</div>' +
        '<div class="card">' + kvRow('Opening balance', tk(L.opening) + ' Tk') + kvRow('Money in', '<span style="color:var(--grn)">+ ' + tk(L.totalIn) + ' Tk</span>', true) + kvRow('Money out', '<span style="color:var(--red)">− ' + tk(L.totalOut) + ' Tk</span>', true) + kvRow('Closing balance', '<span class="total">' + tk(L.closing) + ' Tk</span>', true) + '</div>' +
        '<h3>Entries (' + L.rows.length + ')</h3><div class="card">' + (L.rows.map((r) => '<div class="ent"><div><b>' + esc(r.text) + '</b><div class="muted">' + esc(r.date) + (r.ref ? ' · ' + esc(r.ref) : '') + '</div></div>' +
          '<div class="amt" style="color:' + (r.amt < 0 ? 'var(--red)' : 'var(--grn)') + '">' + (r.amt < 0 ? '− ' : '+ ') + tk(Math.abs(r.amt)) + '<div class="muted">bal ' + tk(r.bal) + '</div></div></div>').join('') || '<div class="muted">Nothing moved in or out this month.</div>') + '</div>' +
        '<p class="muted">Newest entries are at the bottom. To fix a wrong transfer, void it in the Cash book.</p>';
      view.querySelectorAll('[data-acc]').forEach((b) => b.onclick = () => { location.hash = link(b.dataset.acc, L.month); });
    } catch (e) { fail(e); }
  }

  async function viewReminders() {
    if (!state.user || state.user.role !== 'admin') { location.hash = '#/more'; return; }
    busy();
    try {
      const r = await api('reminders', { send: false });
      view.innerHTML = '<a class="back" href="#/more"><i>' + IC.back + '</i>More</a><h2>Due reminders</h2><div class="card"><div class="kv"><span class="l">Automatic monthly reminder</span><span class="v">' + (r.on ? 'ON · day ' + r.day : 'OFF') + '</span></div><div class="kv"><span class="l">Remind from</span><span class="v">' + r.minMonths + '+ months due</span></div><div class="kv"><span class="l">Last sent</span><span class="v">' + esc(r.lastSent || 'never') + '</span></div><p class="muted">Turn automatic reminders on or off in the App_Settings tab (REMINDERS_ON = YES/NO).</p></div>' +
        '<h3>Members due (' + r.list.length + ')</h3><div class="card">' + (r.list.map((x) => '<div class="ent"><div><b>' + esc(x.name) + '</b> <span class="muted">' + esc(x.mid) + '</span><div class="muted">' + (x.sms ? 'SMS' : 'WhatsApp only') + '</div></div><div class="amt"><span class="chip due">' + x.due + ' Due</span>' + (x.wa ? '<div><a target="_blank" rel="noopener" href="' + esc(x.wa) + '">💬</a></div>' : '') + '</div></div>').join('') || '<div class="muted">Nobody is due</div>') + '</div>' +
        (r.list.length ? '<button class="btn" id="send">Send SMS reminders now (' + r.list.filter((x) => x.sms).length + ')</button>' : '');
      if ($('#send')) $('#send').onclick = async () => {
        if (!await ask('Send due reminder SMS to ' + r.list.filter((x) => x.sms).length + ' members now?')) return;
        try { const s = await api('reminders', { send: true }); toast('Sent ' + s.list.filter((x) => x.sms).length + ' SMS'); viewReminders(); } catch (e) { toast(e.message); }
      };
    } catch (e) { fail(e); }
  }

  async function viewScDue(args) {
    if (!isStaff()) { location.hash = '#/more'; return; }
    const only = args[0] || '';
    busy();
    try {
      const admin = state.user.role === 'admin';
      const [list0, money, hist0] = await Promise.all([api('scDue'), moneyAccounts(), api('scHistory').catch(() => [])]);
      const hist = only ? hist0.filter((x) => x.mid === only) : hist0;
      const list = only ? list0.filter((x) => x.mid === only) : list0;
      const total = list0.reduce((t, x) => t + x.amount, 0);
      view.innerHTML = '<a class="back" href="' + (only ? '#/ledger/' + esc(only) : '#/more') + '"><i>' + IC.back + '</i>Back</a><h2>Service charge due</h2>' +
        (!only ? '<div class="card"><div class="muted">Total not yet paid</div><div class="total">' + tk(total) + ' Tk</div><div class="muted">' + list0.length + ' member(s)</div></div>' : '') +
        (can('payments') && list.length ? '<div class="card"><label>Received into</label><select id="sacct">' + moneyOpts(money) + '</select><label>Collected by</label><input id="scb" placeholder="Who received the money"><label>Date</label><input id="sdate" type="date" value="' + today() + '"></div>' : '') +
        '<div class="card">' + (list.map((x) => '<div class="ent"><div><b>' + esc(x.name) + '</b> <span class="muted">' + esc(x.mid) + '</span><div class="muted">' + esc(x.months.join(', ')) + '</div>' +
          (can('payments') ? '<button class="btn sm" data-col="' + esc(x.mid) + '" style="margin-top:6px">Collect ' + tk(x.amount) + ' Tk</button>' : '') + '</div><div class="amt" style="color:var(--red)">' + tk(x.amount) + '</div></div>').join('') || '<div class="muted">✅ No service charge due</div>') + '</div>' +
        (hist.length ? '<h3>Collected lately (' + hist.length + ')</h3><div class="card">' + hist.map((x, i) => '<div class="ent"><div><b>' + esc(x.name) + '</b> <span class="muted">' + esc(x.mid) + '</span><div class="muted">' + esc(x.date) + ' · ' + esc(x.receipt) + ' · ' + esc(x.months) + (x.collectedBy ? ' · by ' + esc(x.collectedBy) : '') + '</div>' +
          (admin ? '<button class="btn sm sec" data-scv="' + i + '" style="margin-top:6px" aria-label="More actions">⋯</button>' : '') + '</div><div class="amt">' + tk(x.amount) + '</div></div>').join('') + '</div>' : '');
      view.querySelectorAll('[data-scv]').forEach((b) => b.onclick = () => {
        const x = hist[+b.dataset.scv];
        const what = 'Service charge ' + x.receipt + ' (' + tk(x.amount) + ' Tk, ' + x.name + ')';
        rowMenu(what, [{ label: 'Void…', danger: true, run: () => voidFlow({ tab: 'SC', receipt: x.receipt }, what + '\nThose months will show as service charge due again.', () => viewScDue(args)) }]);
      });
      view.querySelectorAll('[data-col]').forEach((b) => b.onclick = async () => {
        const x = list.find((y) => y.mid === b.dataset.col);
        if (!await ask('Collect ' + tk(x.amount) + ' Tk service charge from ' + x.mid + ' (' + x.name + ') for ' + x.months.length + ' month(s)?')) return;
        b.disabled = true; b.textContent = 'Saving…';
        try {
          const r = await api('collectSc', { mid: x.mid, account: $('#sacct').value, collectedBy: $('#scb').value, date: $('#sdate').value, deferSms: true });
          if (r.smsPending) apiLive('sendQueued', { key: r.receipt }).catch(() => {});
          toast('Saved ' + r.receipt + ' · ' + tk(r.amount) + ' Tk');
          if (r.waOnly && r.wa) window.open(r.wa, '_blank');
          state.accounts = null; viewScDue(args);
        } catch (e) { toast(e.message, 5000); b.disabled = false; b.textContent = 'Collect ' + tk(x.amount) + ' Tk'; }
      });
    } catch (e) { fail(e); }
  }

  async function viewReport(args) {
    if (!isStaff()) { location.hash = '#/more'; return; }
    const d0 = new Date(); d0.setDate(0); // default: last month
    const ym = args[0] || (d0.getFullYear() + '-' + String(d0.getMonth() + 1).padStart(2, '0'));
    busy();
    try {
      const r = await api('monthReport', { month: ym });
      const c = r.collections, e = r.expenses;
      const fundRows = c.funds ? Object.keys(c.funds).map((k) => [k, c.funds[k]]) : [['Masjid fund', c.mosjid || 0]]; // older server: Masjid only
      const fundSum = fundRows.reduce((t, x) => t + x[1], 0);
      const kv = (l, v) => '<div class="kv"><span class="l">' + esc(l) + '</span><span class="v">' + esc(v) + '</span></div>';
      view.innerHTML = '<a class="back" href="#/more"><i>' + IC.back + '</i>More</a><h2>Monthly report</h2><input type="month" id="ym" value="' + esc(ym) + '">' +
        '<h3>' + esc(r.month) + ' · Collections</h3><div class="card">' + kv('Member deposits', tk(c.deposits) + ' Tk') + kv('Service charge', tk(c.serviceCharge) + ' Tk') + fundRows.map(([n, v]) => kv(cap(n), tk(v) + ' Tk')).join('') + kv('Total received', tk(c.deposits + c.serviceCharge + fundSum) + ' Tk') + kv('Entries', c.count) +
        Object.keys(c.byAccount).map((a) => kv('Into ' + a, tk(c.byAccount[a]) + ' Tk')).join('') + '</div>' +
        '<h3>Money out</h3><div class="card">' + kv('Somiti expenses', tk(e.Somiti) + ' Tk') + kv('Masjid fund expenses', tk(e.Mosjid) + ' Tk') + kv('Dars fund expenses', tk(e.Dars || 0) + ' Tk') + kv('Member withdrawals', tk(e.Withdrawal || 0) + ' Tk') + kv('Voided entries', r.voided) + '</div>' +
        (r.balances ? '<h3>Balances now</h3><div class="card">' + Object.keys(r.balances).map((a) => kv(a, tk(r.balances[a]) + ' Tk')).join('') + '</div>' : '') +
        '<h3>Members</h3><div class="card">' + kv('New members', r.newMembers.length ? r.newMembers.join(', ') : 'none') + kv('Members due', r.due.length) + kv('Inactive (6+ months)', r.due.filter((x) => x.inactive).length) + '</div>' +
        '<button class="btn" id="rpdf">Download PDF</button>';
      $('#ym').onchange = () => { location.hash = '#/report/' + $('#ym').value; };
      $('#rpdf').onclick = async () => {
        try {
          if (!window.jspdf) { await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'); await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js'); }
          const clean = (x) => String(x == null ? '' : x).replace(/[^\x20-\x7E]/g, '').trim();
          const doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' });
          doc.setFontSize(16); doc.text('At-Taqwa Somiti - Monthly Report', 40, 50); doc.setFontSize(11); doc.text(r.month, 40, 68);
          const head = { headStyles: { fillColor: [15, 91, 70] }, styles: { fontSize: 9 } };
          doc.autoTable(Object.assign({ startY: 85, head: [['Collections', 'Tk']], body: [['Member deposits', tk(c.deposits)], ['Service charge', tk(c.serviceCharge)], ].concat(fundRows.map(([n, v]) => [cap(n), tk(v)])).concat([['Total received', tk(c.deposits + c.serviceCharge + fundSum)]]).concat(Object.keys(c.byAccount).map((a) => ['Into ' + a, tk(c.byAccount[a])])) }, head));
          doc.autoTable(Object.assign({ head: [['Money out', 'Tk']], body: [['Somiti expenses', tk(e.Somiti)], ['Masjid fund expenses', tk(e.Mosjid)], ['Dars fund expenses', tk(e.Dars || 0)], ['Member withdrawals', tk(e.Withdrawal || 0)], ['Voided entries (count)', String(r.voided)]] }, head));
          if (e.rows.length) doc.autoTable(Object.assign({ head: [['Date', 'Expense', 'Fund', 'Tk']], body: e.rows.map((x) => [x.date, clean(x.purpose), x.fund, tk(x.amount)]) }, head));
          if (r.balances) doc.autoTable(Object.assign({ head: [['Balance now', 'Tk']], body: Object.keys(r.balances).map((a) => [a, tk(r.balances[a])]) }, head));
          doc.autoTable(Object.assign({ head: [['Member ID', 'Name', 'Months due', 'Status']], body: r.due.map((x) => [x.mid, clean(x.name), String(x.due), x.inactive ? 'Inactive' : 'Due']) }, head));
          doc.autoTable(Object.assign({ head: [['Dashboard', 'Value']], body: r.dashboard.flatMap((sct) => sct.items.map((i) => [clean(i.label), clean(i.value)])) }, head));
          doc.save('Somiti-report-' + ym + '.pdf');
        } catch (err) { toast(err.message); }
      };
    } catch (e) { fail(e); }
  }

  async function viewHealth() {
    if (!state.user || state.user.role !== 'admin') { location.hash = '#/more'; return; }
    busy();
    try {
      const list = await api('dataHealth');
      view.innerHTML = '<a class="back" href="#/more"><i>' + IC.back + '</i>More</a><h2>Data check (' + list.length + ')</h2>' +
        (list.length ? '<div class="card">' + list.map((x) => '<div class="ent"><div><b>' + esc(x.name) + '</b> <span class="muted">' + esc(x.mid) + '</span><div class="muted">' + esc(x.issue) + '</div></div>' + (/^ATFS-/.test(x.mid) ? '<a class="btn sm sec" href="#/member/' + esc(x.mid) + '">Fix</a>' : /^(ADMIN|MGT)/.test(x.mid) ? '<a class="btn sm sec" href="#/users">Fix</a>' : '') + '</div>').join('') + '</div>' : '<div class="card">✅ Everything looks complete</div>');
    } catch (e) { fail(e); }
  }

  async function viewClose(args) {
    if (!state.user || state.user.role !== 'admin') { location.hash = '#/more'; return; }
    const mid = args[0]; busy();
    try {
      const [p, money] = await Promise.all([api('closePreview', { mid }), moneyAccounts()]);
      view.innerHTML = '<a class="back" href="#/ledger/' + esc(mid) + '"><i>' + IC.back + '</i>Ledger</a><h2>Close account</h2><div class="card">' +
        '<div class="kv"><span class="l">Member</span><span class="v">' + esc(p.mid + ' · ' + p.name) + '</span></div><div class="kv"><span class="l">Months paid</span><span class="v">' + p.months + '</span></div>' +
        '<div class="kv"><span class="l">Deposit to pay back</span><span class="v total">' + tk(p.deposits) + ' Tk</span></div><div class="muted">Service charges are Somiti income and are not paid back.</div></div>' +
        (!p.ready ? '<div class="card" style="background:var(--redbg)">⚠️ The one-time Dashboard update (applyDashboardV2) has not been run yet.</div>' :
          p.otherAccounts.length ? '<div class="card" style="background:var(--redbg)">⚠️ This member is Account Holder for ' + esc(p.otherAccounts.join(', ')) + '. Move those accounts to another holder first (More › Users › Link / transfer).</div>' :
          '<div class="card"><label>Paid to</label><input id="pto" value="' + esc(p.name) + '"><div class="muted">' + (p.nominee ? 'Nominee: ' + esc(p.nominee) : 'No nominee recorded') + '</div><label>Paid from</label><select id="pfrom">' + moneyOpts(money) + '</select><label>Date</label><input id="pdate" type="date" value="' + today() + '"><label>Reason</label><input id="prs" placeholder="e.g. Member left / passed away (paid to nominee)"><button class="btn" id="pgo" style="background:var(--red)">Close account & record payout</button><div id="perr" class="err"></div></div>');
      if ($('#pgo')) $('#pgo').onclick = async () => {
        if (!$('#prs').value.trim()) { $('#perr').textContent = 'Reason is required'; $('#prs').focus(); return; }
        const cf = await sheet({ title: 'Close ' + p.mid + '?', danger: true, ok: 'Close account', text: 'Pay back ' + tk(p.deposits) + ' Tk to ' + $('#pto').value + '.\nTheir login will be switched off. This cannot be undone from the app.',
          fields: [{ id: 'c', label: 'Type ' + p.mid + ' to confirm', required: true, placeholder: p.mid }] });
        if (!cf) return;
        if (cf.c.toUpperCase() !== p.mid) { toast('Member ID did not match. Nothing was closed.', 5000); return; }
        try {
          const r = await api('closeAccount', { mid, paidTo: $('#pto').value, paidFrom: $('#pfrom').value, date: $('#pdate').value, reason: $('#prs').value, confirmAmount: p.deposits }); state.accounts = null;
          view.innerHTML = '<div class="card"><h2>✅ Account closed</h2><div class="kv"><span class="l">Paid</span><span class="v">' + tk(r.paid) + ' Tk</span></div><div class="kv"><span class="l">Voucher</span><span class="v">' + esc(r.voucher) + '</span></div><div class="kv"><span class="l">Paid to</span><span class="v">' + esc(r.paidTo) + '</span></div><a class="btn" href="#/accounts">Back to accounts</a></div>';
        } catch (e) { $('#perr').textContent = e.message; }
      };
    } catch (e) { fail(e); }
  }

  async function viewBackups() {
    if (!state.user || state.user.role !== 'admin') { location.hash = '#/more'; return; }
    busy();
    try {
      const b = await api('backupStatus');
      const row = (l, v) => '<div class="kv"><span class="l">' + l + '</span><span class="v" style="font-weight:500">' + esc(v) + '</span></div>';
      view.innerHTML = '<a class="back" href="#/more"><i>' + IC.back + '</i>More</a><h2>Backups</h2><div class="card">' +
        row('GitHub repo', b.repo || 'not set') + row('GitHub token', b.hasToken ? 'set' : 'missing') +
        row('Last full backup', b.full) + row('Last quick backup', b.quick) + row('Last Drive copy', b.drive) +
        row('Waiting to back up', b.pending ? 'yes (within 10 min)' : 'no') + row('Schedules', b.triggers.length ? b.triggers.join(', ') : 'not installed') + '</div>' +
        '<button class="btn" id="bn">Back up now</button><div id="berr" class="err"></div>';
      $('#bn').onclick = async () => { const x = $('#bn'); x.disabled = true; x.textContent = 'Backing up…'; try { await api('backupNow'); toast('Done'); viewBackups(); } catch (e) { $('#berr').textContent = e.message; x.disabled = false; x.textContent = 'Back up now'; } };
    } catch (e) { fail(e); }
  }

  async function viewUsers() {
    if (!state.user || state.user.role !== 'admin') { location.hash = '#/more'; return; }
    busy();
    try {
      const users = await api('users');
      view.innerHTML = '<a class="back" href="#/more"><i>' + IC.back + '</i>Settings</a><h2>Users (' + users.length + ')</h2>' +
        '<input class="search" id="q" placeholder="Search name or ID"><div id="ul"></div>' +
        '<h3>Add management / admin user</h3><div class="card"><label>User ID</label><input id="nid" placeholder="e.g. MGT-01" autocapitalize="characters"><label>Name</label><input id="nname"><label>Mobile</label><input id="nphone" inputmode="tel"><label>Role</label><select id="nrole"><option value="management">Management</option><option value="admin">Admin</option></select><button class="btn" id="nadd">Add user</button><div id="nerr" class="err"></div></div>';
      const draw = () => {
        const q = $('#q').value.toLowerCase();
        $('#ul').innerHTML = users.filter((u) => !q || (u.name + ' ' + u.id).toLowerCase().indexOf(q) >= 0).map((u) =>
          '<div class="card"><div class="row" style="justify-content:space-between"><div><b>' + esc(u.name) + '</b><div class="muted">' + esc(u.id) + ' · ' + esc(u.role) + ' · ' + esc(u.phone) + '</div></div><span class="chip ' + (u.status === 'active' ? 'ok' : '') + '">' + esc(u.status === 'active' ? (u.hasPin ? 'login on' : 'no PIN yet') : 'no login') + '</span></div>' +
          (u.accounts.length ? '<div class="muted" style="margin-top:6px">Accounts: ' + esc(u.accounts.join(', ')) + '</div>' : '') +
          (u.role === 'management' ? '<div class="muted" style="margin-top:6px">Extra access: <label style="display:inline"><input type="checkbox" data-perm="payments" data-u="' + esc(u.id) + '" style="width:auto"' + (/payments/.test(u.perms) ? ' checked' : '') + '> payments</label> <label style="display:inline"><input type="checkbox" data-perm="expenses" data-u="' + esc(u.id) + '" style="width:auto"' + (/expenses/.test(u.perms) ? ' checked' : '') + '> expenses</label></div>' : '') +
          '<div class="row" style="margin-top:10px;flex-wrap:wrap">' +
          (u.status === 'active' ? '<button class="btn sm" data-reset="' + esc(u.id) + '">Reset PIN + SMS</button>' : '') +
          (/^ATFS-/.test(u.id) ? '<button class="btn sm sec" data-link="' + esc(u.id) + '">Link / transfer</button>' : '') +
          '<button class="btn sm sec" data-phone="' + esc(u.id) + '">Edit phone</button>' +
          '</div></div>').join('');
        $('#ul').querySelectorAll('[data-reset]').forEach((b) => b.onclick = async () => {
          const id = b.dataset.reset;
          if (!await ask('Make a new PIN for ' + id + ' and send it by SMS?\nTheir old PIN stops working.', 'Make new PIN')) return;
          try {
            const r = await api('resetPin', { userId: id, sendSms: true });
            await showPin(id, r.pin, 'SMS: ' + (r.waOnly ? 'not possible (foreign number)' : (r.sms || 'not sent')));
            if (r.wa && (r.waOnly || await ask('Also send the PIN on WhatsApp?', 'Open WhatsApp'))) window.open(r.wa, '_blank');
            viewUsers();
          } catch (e) { toast(e.message); }
        });
        $('#ul').querySelectorAll('[data-link]').forEach((b) => b.onclick = async () => {
          const mid = b.dataset.link;
          const holders = users.filter((x) => x.status === 'active' && /^ATFS-/.test(x.id) && x.id !== mid).map((x) => [x.id, x.id + ' · ' + x.name]);
          const f = await sheet({ title: 'Link / transfer ' + mid, text: 'Choose the Account Holder who will see this account in their login.',
            fields: [{ id: 'to', label: 'Account Holder', options: [[mid, mid + ' · itself (undo a link)']].concat(holders), value: holders.length ? holders[0][0] : mid }, { id: 'reason', label: 'Reason', required: true, placeholder: 'e.g. Child account' }], ok: 'Move account' });
          if (!f) return;
          const to = f.to, reason = f.reason;
          try {
            // Ask the server exactly what this will do, show it, and only then save.
            const pv = await apiLive('setHolder', { mid, holderUserId: to, dryRun: true });
            const others = pv.moved.filter((x) => x !== mid);
            const lines = [pv.undo ? mid + ' becomes its own account again.' : mid + ' will move under ' + pv.to + ' · ' + pv.toName + '.'];
            if (others.length) lines.push((pv.undo ? 'These come back with it: ' : 'Its ' + others.length + ' account' + (others.length > 1 ? 's move too: ' : ' moves too: ')) + others.join(', ') + '.');
            if (pv.loginOff) lines.push(mid + "'s own login will switch OFF. " + pv.to + ' will see ' + (others.length ? 'all of these' : 'it') + ' in their app.');
            if (pv.loginOn) lines.push(mid + "'s own login will switch back ON (same PIN as before).");
            lines.push('No money moves. You can undo this later from the same button.');
            if (!await sheet({ title: pv.undo ? 'Undo this link?' : 'Move ' + pv.moved.length + ' account' + (pv.moved.length > 1 ? 's' : '') + '?', text: lines.join('\n\n'), ok: pv.undo ? 'Undo link' : 'Move', danger: pv.loginOff })) return;
            const r = await api('setHolder', { mid, holderUserId: to, reason }); toast('Moved ' + r.moved.join(', ') + ' to ' + r.to, 5000); viewUsers();
          } catch (e) { toast(e.message, 6000); }
        });
        $('#ul').querySelectorAll('[data-phone]').forEach((b) => b.onclick = async () => {
          const id = b.dataset.phone; const cur = (users.find((x) => x.id === id) || {}).phone || '';
          const f = await sheet({ title: 'Mobile number for ' + id, fields: [{ id: 'ph', label: 'Mobile (01XXXXXXXXX, or with country code)', type: 'tel', inputmode: 'tel', value: cur }], ok: 'Save' });
          if (!f) return;
          try { await api('setUserPhone', { userId: id, phone: f.ph }); toast('Saved'); viewUsers(); } catch (e) { toast(e.message); }
        });
        $('#ul').querySelectorAll('[data-perm]').forEach((c) => c.onchange = async () => {
          const id = c.dataset.u;
          const perms = Array.from($('#ul').querySelectorAll('[data-u="' + id + '"]')).filter((x) => x.checked).map((x) => x.dataset.perm);
          try { await api('setPerms', { userId: id, perms }); toast('Access updated'); } catch (e) { toast(e.message); }
        });
      };
      $('#q').oninput = draw; draw();
      $('#nadd').onclick = async () => {
        try {
          const r = await api('addStaff', { userId: $('#nid').value.trim().toUpperCase(), name: $('#nname').value.trim(), phone: $('#nphone').value.trim(), role: $('#nrole').value });
          await showPin($('#nid').value.trim().toUpperCase(), r.pin, 'Give it to them privately.'); viewUsers();
        } catch (e) { $('#nerr').textContent = e.message; }
      };
    } catch (e) { fail(e); }
  }

  /* ---------- start ---------- */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
    // The app opens from the saved copy at once; when a newer version has been downloaded, offer it.
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data !== 'update' || document.getElementById('upd')) return;
      const b = document.createElement('button'); b.id = 'upd'; b.className = 'upd'; b.type = 'button'; b.textContent = 'New version ready · tap to update';
      b.onclick = () => location.reload(); document.body.appendChild(b);
    });
  }
  go();
  if (state.token) apiLive('me').then((m) => {
    if (!m || !m.user || !state.user) return;
    const before = JSON.stringify(state.user.funds || []);
    state.user = Object.assign({}, state.user, { funds: m.user.funds || [], role: m.user.role, perms: m.user.perms, name: m.user.name }); store.set('user', state.user);
    if (JSON.stringify(state.user.funds) !== before) { renderChrome(); if (/^#\/(funds|fund|give)/.test(location.hash) && !myFundIds().length) location.hash = '#/accounts'; }
  }).catch(() => {});
})();
