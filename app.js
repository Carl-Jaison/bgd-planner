/* ================================================================ state */
let TOKEN = '';
let ME = null;
let SNAP = null;
let DONORS = null;
let TASKS = null;
let MEMBERS = null;
let PASSWORD = null;
const POPS = {};
let popSeq = 0;
const LOADED = {};
const TASK_STATUSES = ['To do', 'Marked for Later', 'Doing', 'Done'];
const PRI_RANK = { High: 0, Medium: 1, Low: 2 };
let taskFocus = { mode: 'week', date: todayIso() };
let taskFilter = { assignee: '', q: '' };

/* ============================================================== helpers */
const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function store(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
function load(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
function can(role) { const r = { Viewer: 1, Editor: 2, Owner: 3 }; return ME && r[ME.role] >= r[role]; }
const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
function rupees(n) { return '₹' + inr.format(n || 0); }
function short(n) {
  n = n || 0;
  if (Math.abs(n) >= 1e7) return '₹' + (n / 1e7).toFixed(2).replace(/\.?0+$/, '') + ' Cr';
  if (Math.abs(n) >= 1e5) return '₹' + (n / 1e5).toFixed(1).replace(/\.0$/, '') + ' L';
  return rupees(n);
}
function todayIso() { const d = new Date(); return isoOf(d); }
function isoOf(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function parseIso(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function niceDate(s) { if (!s) return ''; const d = parseIso(s); return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); }
function timeAgo(iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return mins + ' min ago';
  const h = Math.round(mins / 60);
  return h < 24 ? h + ' h ago' : new Date(iso).toLocaleString('en-IN');
}

function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (isErr ? ' err' : '');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.add('hidden'), isErr ? 6000 : 2500);
}

/* Talks to the Apps Script data API. Sent as plain text so the browser makes a
   simple request (no pre-flight) and no Google cookies are involved. */
function post(method, args) {
  return fetch(window.BGD_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ method: method, token: TOKEN, args: args || {} }),
    redirect: 'follow',
    credentials: 'omit',
  }).then((res) => {
    if (!res.ok) throw new Error('The planner server did not respond (' + res.status + '). Please try again.');
    return res.json();
  }).then((r) => {
    if (r && r.error) throw new Error(r.error);
    return r;
  });
}

function api(method, args) {
  return post(method, args).then((r) => {
    if (r && r.authError) { showLogin(); throw new Error('Please sign in.'); }
    return r.data;
  }).catch((e) => {
    if (e.message !== 'Please sign in.') toast(e.message || String(e), true);
    throw e;
  });
}

function openModal(html, narrow) {
  $('#modal-body').innerHTML = html;
  $('.modal-box').classList.toggle('narrow', !!narrow);
  $('#modal').classList.remove('hidden');
}
function closeModal() { $('#modal').classList.add('hidden'); $('#modal-body').innerHTML = ''; }
$('.modal-close').addEventListener('click', closeModal);
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

/* A clickable number that opens a list of people. */
function pop(title, people, cls) {
  const id = 'p' + (++popSeq);
  POPS[id] = { title: title, people: people };
  return { id: id, n: people.length };
}
function tile(label, value, color, popRef, sub) {
  const inner = '<div class="num ' + (color || 'c-ink') + '">' + esc(value) + '</div><div class="lbl">' + esc(label) + '</div>' + (sub ? '<div class="sub">' + esc(sub) + '</div>' : '');
  return popRef ? '<button class="tile" data-pop="' + popRef.id + '">' + inner + '</button>' : '<div class="tile">' + inner + '</div>';
}
function numLink(popRef) {
  return popRef.n ? '<button class="numlink" data-pop="' + popRef.id + '">' + popRef.n + '</button>' : '<span class="numlink zero">0</span>';
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-pop]');
  if (b && POPS[b.dataset.pop]) showPeople(POPS[b.dataset.pop]);
});

function rsvpPill(r) {
  if (r === 'YES') return '<span class="pill yes">Yes</span>';
  if (r === 'NO') return '<span class="pill no">No</span>';
  if (r === 'MAYBE') return '<span class="pill maybe">Maybe</span>';
  return '<span class="pill">No reply</span>';
}

function showPeople(p) {
  const sortKey = (n) => n.replace(/^((dr|mr|mrs|ms|prof|sir|lord|his excellency|amb|gen|general|lt|maj|adm|admiral|vice|air)\.?\s+|\(retd\)\s*)+/i, '');
  const list = p.people.slice().sort((a, b) => sortKey(a.name).localeCompare(sortKey(b.name)));
  openModal(
    '<h2>' + esc(p.title) + '</h2><div class="muted">' + list.length + (list.length === 1 ? ' person' : ' people') + '</div>' +
    '<div class="modal-tools"><input id="pp-q" placeholder="Search name, place, list or notes…"><button class="btn" id="pp-copy">Copy names</button></div>' +
    '<div class="card"><table><thead><tr><th>Name</th><th>Location</th><th>List</th><th>RSVP</th><th>Flight</th></tr></thead><tbody id="pp-body"></tbody></table></div>'
  );
  const draw = () => {
    const q = $('#pp-q').value.trim().toLowerCase();
    const rows = list.filter((x) => !q || [x.name, x.location, x.lists.join(' '), x.designation, x.notes].join(' ').toLowerCase().includes(q));
    $('#pp-body').innerHTML = rows.map((x) =>
      '<tr><td><strong>' + esc(x.name) + '</strong><div class="muted small">' + esc(x.designation) + '</div>' +
      (x.notes ? '<details><summary>Notes</summary><div class="notes">' + esc(x.notes) + '</div></details>' : '') + '</td>' +
      '<td>' + esc(x.location || '—') + (x.locationUnclear ? ' <span class="pill maybe">check</span>' : '') + '</td>' +
      '<td>' + esc(x.lists.join(', ')) + '<div class="muted small">' + esc(x.category) + '</div></td>' +
      '<td>' + rsvpPill(x.rsvp) + (x.inviteDate ? '<div class="muted small">Invited ' + esc(x.inviteDate) + '</div>' : '') + '</td>' +
      '<td class="small">' + (x.needsFlight ? esc(x.flightClass) + '<div class="muted">' + esc(x.region) + '</div>' : '<span class="muted">—</span>') + '</td></tr>'
    ).join('') || '<tr><td colspan="5" class="muted">No matches.</td></tr>';
  };
  $('#pp-q').addEventListener('input', draw);
  $('#pp-copy').addEventListener('click', () => {
    const text = list.map((x) => x.name).join('\n');
    navigator.clipboard.writeText(text).then(() => toast('Copied ' + list.length + ' names'), () => toast('Could not copy', true));
  });
  draw();
  $('#pp-q').focus();
}

/* ================================================================ login */
function showLogin() {
  $('#boot').classList.add('hidden');
  $('#app').classList.add('hidden');
  $('#login').classList.remove('hidden');
  if (loginReady) return;
  loginReady = true;
  post('config').then((cfg) => loginStep(cfg.passwordSet ? 'password' : 'email', cfg.passwordSet))
    .catch((e) => { loginReady = false; loginStep('password', true); $('#login-msg').textContent = e.message; });
}
/* Everyone uses the shared password; Owners can switch to an emailed code. */
let loginReady = false;
function loginStep(step, hasPassword) {
  $('#login-step-password').classList.toggle('hidden', step !== 'password');
  $('#login-step-email').classList.toggle('hidden', step !== 'email');
  $('#login-step-code').classList.add('hidden');
  $('#google-signin').classList.add('hidden');
  $('#login-use-password').classList.toggle('hidden', !hasPassword);
  $('#login-msg').textContent = '';
  if (step === 'email') setupGoogleSignIn();
  $(step === 'password' ? '#login-password' : '#login-email').focus();
}
$('#login-owner').addEventListener('click', () => loginStep('email', true));
$('#login-use-password').addEventListener('click', () => loginStep('password', true));
$('#login-step-password').addEventListener('submit', (e) => {
  e.preventDefault();
  $('#login-password-go').disabled = true;
  $('#login-msg').textContent = 'Checking…';
  post('passwordSignIn', { password: $('#login-password').value }).then((r) => {
    $('#login-password-go').disabled = false;
    if (!r.ok) { $('#login-msg').textContent = r.message; $('#login-password').select(); return; }
    $('#login-password').value = '';
    $('#login-msg').textContent = '';
    TOKEN = r.token; store('bgd-token', TOKEN);
    start();
  }).catch((err) => { $('#login-password-go').disabled = false; $('#login-msg').textContent = err.message; });
});
$('#login-send').addEventListener('click', () => {
  const email = $('#login-email').value.trim();
  $('#login-send').disabled = true;
  $('#login-msg').textContent = 'Sending…';
  post('requestLoginCode', { email: email }).then((r) => {
    $('#login-send').disabled = false;
    $('#login-msg').textContent = r.message;
    if (r.sent) { $('#login-step-email').classList.add('hidden'); $('#login-step-code').classList.remove('hidden'); $('#login-code').focus(); }
  }).catch((e) => { $('#login-send').disabled = false; $('#login-msg').textContent = e.message; });
});
$('#login-email').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#login-send').click(); });
$('#login-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#login-verify').click(); });
$('#login-back').addEventListener('click', () => { $('#login-step-code').classList.add('hidden'); $('#login-step-email').classList.remove('hidden'); $('#login-msg').textContent = ''; });
$('#login-verify').addEventListener('click', () => {
  const email = $('#login-email').value.trim();
  const code = $('#login-code').value.trim();
  $('#login-verify').disabled = true;
  post('verifyLoginCode', { email: email, code: code }).then((r) => {
    $('#login-verify').disabled = false;
    if (!r.ok) { $('#login-msg').textContent = r.message; return; }
    TOKEN = r.token; store('bgd-token', TOKEN);
    start();
  }).catch((e) => { $('#login-verify').disabled = false; $('#login-msg').textContent = e.message; });
});
$('#signout').addEventListener('click', () => {
  store('bgd-token', null); TOKEN = '';
  try { if (window.google && google.accounts) google.accounts.id.disableAutoSelect(); } catch (e) {}
  location.reload();
});

/* "Sign in with Google" — shown only once a Google client ID is configured on the server. */
let googleReady = false;
function setupGoogleSignIn() {
  if (googleReady) return;
  googleReady = true;
  post('config').then((cfg) => {
    if (!cfg || !cfg.googleClientId) return;
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => {
      google.accounts.id.initialize({
        client_id: cfg.googleClientId,
        callback: (resp) => {
          $('#login-msg').textContent = 'Signing you in…';
          post('googleSignIn', { credential: resp.credential }).then((r) => {
            if (!r.ok) { $('#login-msg').textContent = r.message; return; }
            TOKEN = r.token; store('bgd-token', TOKEN);
            start();
          }).catch((e) => { $('#login-msg').textContent = e.message; });
        },
      });
      google.accounts.id.renderButton($('#google-btn'), { theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill', width: 316 });
      $('#google-signin').classList.remove('hidden');
    };
    document.head.appendChild(s);
  }).catch(() => {});
}

/* ================================================================= tabs */
$$('.tab-btn').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
function showTab(name) {
  $$('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab-panel').forEach((p) => p.classList.toggle('hidden', p.id !== 'tab-' + name));
  store('bgd-tab', name);
  if (!LOADED[name]) { LOADED[name] = true; loaders[name](); }
}
const loaders = {
  dashboard: () => loadSnapshot(false),
  rooms: () => (SNAP ? renderRooms() : loadSnapshot(false)),
  budget: () => loadBudget(), // budget.js
  donors: () => loadDonors(),
  tasks: () => loadTasks(),
  members: () => loadMembers(),
};

/* ============================================================ snapshot */
function loadSnapshot(force) {
  ['#tab-dashboard', '#tab-rooms'].forEach((s) => { if (!SNAP || force) $(s).innerHTML = '<p class="muted">' + (force ? 'Re-reading the spreadsheets…' : 'Loading…') + '</p>'; });
  return api('getDashboard', { force: force }).then((snap) => {
    SNAP = snap;
    renderDashboard();
    renderRooms();
    if (force) toast('Updated from the ' + (SNAP.sheetName || 'spreadsheets'));
  }).catch(() => {});
}
function refreshBtn() {
  return '<span class="muted small">Updated ' + esc(timeAgo(SNAP.generatedAt)) + '</span> <button class="btn small" data-refresh>Refresh from sheets</button>';
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-refresh]')) loadSnapshot(true); });

function stats(people) {
  const invited = people.filter((p) => p.invited);
  return {
    all: people,
    invited: invited,
    yes: people.filter((p) => p.rsvp === 'YES'),
    no: people.filter((p) => p.rsvp === 'NO'),
    maybe: people.filter((p) => p.rsvp === 'MAYBE'),
    awaiting: invited.filter((p) => !p.rsvp),
  };
}

/* Countries for the foreign-based view. Order matters: first match wins. */
const COUNTRIES = [
  ['USA', 'North America', /\busa\b|\bu\.s\.|\bus\b|united states|washington|new york|california|stanford|cambridge, usa|boston|chicago|princeton|\bla\b|los angeles|san francisco|san diego|arlington|fairfax|maryland|bloomington|evanston|portland|new orleans|new haven|austin|philadelphia|ithaca|monterey|newport|berkeley|new jersey/i],
  ['Canada', 'North America', /canada|ottawa|toronto|vancouver|victoria|montreal/i],
  ['UK', 'Europe & UK', /\buk\b|united kingdom|london|oxford|cambridge, uk|bath\b|birmingham|edinburgh/i],
  ['France', 'Europe & UK', /france|paris/i], ['Germany', 'Europe & UK', /germany|berlin|kiel|munich/i],
  ['Belgium', 'Europe & UK', /belgium|brussels/i], ['Netherlands', 'Europe & UK', /netherlands|amsterdam|the hague/i],
  ['Switzerland', 'Europe & UK', /switzerland|geneva|basel|bern\b|zurich/i], ['Italy', 'Europe & UK', /italy|rome/i],
  ['Spain', 'Europe & UK', /spain|madrid/i], ['Sweden', 'Europe & UK', /sweden|stockholm|gothenburg/i],
  ['Norway', 'Europe & UK', /norway|oslo/i], ['Denmark', 'Europe & UK', /denmark|copenhagen/i],
  ['Finland', 'Europe & UK', /finland|helsinki/i], ['Poland', 'Europe & UK', /poland|warsaw/i],
  ['Bulgaria', 'Europe & UK', /bulgaria|sofia/i], ['Ukraine', 'Europe & UK', /ukraine|kyiv/i],
  ['Russia', 'Europe & UK', /russia|moscow/i], ['Türkiye', 'Middle East', /turk|ankara|istanbul/i],
  ['Israel', 'Middle East', /israel|tel aviv|jerusalem/i], ['UAE', 'Middle East', /\buae\b|dubai|abu dhabi/i],
  ['Iran', 'Middle East', /iran|tehran/i], ['Afghanistan', 'South Asia', /afghanistan|kabul/i],
  ['Sri Lanka', 'South Asia', /sri lanka|colombo/i], ['Nepal', 'South Asia', /nepal|kathmandu/i],
  ['Bhutan', 'South Asia', /bhutan|thimphu/i], ['Maldives', 'South Asia', /maldives/i], ['Bangladesh', 'South Asia', /bangladesh|dhaka/i],
  ['Singapore', 'Southeast Asia', /singapore/i], ['Indonesia', 'Southeast Asia', /indonesia|jakarta/i],
  ['Thailand', 'Southeast Asia', /thailand|bangkok|chiang mai/i],
  ['Japan', 'East Asia', /japan|tokyo|kobe/i], ['China', 'East Asia', /china|beijing|shanghai/i],
  ['Hong Kong', 'East Asia', /hong kong/i], ['Taiwan', 'East Asia', /taiwan|taipei/i], ['South Korea', 'East Asia', /korea|seoul/i],
  ['Australia', 'Australia & NZ', /australia|canberra|sydney|melbourne|brisbane|perth/i],
  ['New Zealand', 'Australia & NZ', /new zealand|auckland|wellington/i],
  ['Mauritius', 'Africa', /mauritius/i], ['Kenya', 'Africa', /kenya|nairobi/i], ['Zimbabwe', 'Africa', /zimbabwe/i], ['Botswana', 'Africa', /botswana/i],
  ['Barbados', 'Latin America & Caribbean', /barbados/i], ['Brazil', 'Latin America & Caribbean', /brazil|sao paulo/i],
  ['Argentina', 'Latin America & Caribbean', /argentina/i],
];
function countryOf(loc) {
  for (const [c, r, re] of COUNTRIES) if (re.test(loc || '')) return { country: c, region: r };
  return { country: 'Other / unclear', region: 'Other / unclear' };
}
let dashView = load('bgd-dash-view') === 'foreign' ? 'foreign' : 'all';
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-dashview]');
  if (!b || b.dataset.dashview === dashView) return;
  dashView = b.dataset.dashview;
  store('bgd-dash-view', dashView === 'all' ? null : dashView);
  renderDashboard();
});

function renderDashboard() {
  const ALL = SNAP.people;
  const FOREIGN = ALL.filter((p) => p.region === 'International');
  const foreign = dashView === 'foreign';
  const P = foreign ? FOREIGN : ALL;
  const s = stats(P);
  const multi = P.filter((p) => p.lists.length > 1).length;
  const conv = s.invited.length ? Math.round((s.yes.length / s.invited.length) * 100) : 0;
  const set = SNAP.settings;
  const roomsLeft = set.totalRooms - set.staffRooms - P.filter((p) => p.needsRoom).length;
  const flights = P.filter((p) => p.needsFlight);

  const breakdown = (title, groups) => {
    let rows = groups.map((g) => {
      const t = stats(g.people);
      return '<tr><td>' + esc(g.label) + '</td>' +
        ['all', 'invited', 'yes', 'no', 'maybe', 'awaiting'].map((k) => '<td class="n">' + numLink(pop(fx + g.label + ' · ' + LABELS[k], t[k])) + '</td>').join('') + '</tr>';
    }).join('');
    return '<div class="card"><table><thead><tr><th>' + esc(title) + '</th><th class="n">People</th><th class="n">Invited</th><th class="n">Confirmed</th><th class="n">Declined</th><th class="n">Maybe</th><th class="n">Awaiting</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
  };
  const byList = SNAP.lists.map((l) => ({ label: l, people: P.filter((p) => p.lists.indexOf(l) >= 0) })).filter((g) => g.people.length);
  const cats = ['Cat A', 'Cat B', 'Cat C', 'Press', 'Other', 'Unspecified'];
  const byCat = cats.map((c) => ({ label: c, people: P.filter((p) => p.category === c) })).filter((g) => g.people.length);

  const unknownLoc = ALL.filter((p) => p.region === 'Unknown').length;
  const switcher = '<div class="seg" role="tablist">' +
    '<button class="seg-btn' + (foreign ? '' : ' active') + '" data-dashview="all">All invitees <span>' + ALL.length + '</span></button>' +
    '<button class="seg-btn' + (foreign ? ' active' : '') + '" data-dashview="foreign">Foreign-based <span>' + FOREIGN.length + '</span></button></div>';
  const fx = foreign ? 'Foreign-based · ' : '';

  let countrySections = '';
  if (foreign) {
    const groupBy = (key) => {
      const m = {};
      P.forEach((p) => { const k = countryOf(p.location)[key]; (m[k] = m[k] || []).push(p); });
      return Object.keys(m).map((k) => ({ label: k, people: m[k] }))
        .sort((a, b) => (a.label === 'Other / unclear') - (b.label === 'Other / unclear') || stats(b.people).yes.length - stats(a.people).yes.length || b.people.length - a.people.length);
    };
    countrySections =
      '<div class="section"><div class="section-head"><h2 class="section-title">By region</h2></div>' + breakdown('Region', groupBy('region')) + '</div>' +
      '<div class="section"><div class="section-head"><h2 class="section-title">By country</h2></div>' + breakdown('Country', groupBy('country')) +
      '<p class="note">Country is read from the Location column. Sorted by confirmed guests, then by people on the lists.</p></div>';
  }

  $('#tab-dashboard').innerHTML =
    warnings(SNAP.warnings) +
    '<div class="dash-switch">' + switcher + '<span class="spacer"></span>' + refreshBtn() + '</div>' +
    '<div class="section"><div class="section-head"><h2 class="section-title">' + (foreign ? 'Foreign-based invitees — invite status' : 'Invite status — all lists combined') + '</h2></div>' +
    '<div class="tiles">' +
      tile(foreign ? 'Foreign-based people' : 'Total people', P.length, 'c-ink', pop(foreign ? 'Foreign-based invitees' : 'Everyone on the invitee lists', P)) +
      tile('Invited', s.invited.length, 'c-amber', pop(fx + 'Invited', s.invited)) +
      tile('Confirmed', s.yes.length, 'c-green', pop(fx + 'Confirmed (RSVP yes)', s.yes)) +
      tile('Declined', s.no.length, 'c-red', pop(fx + 'Declined', s.no)) +
      tile('Maybe / TBC', s.maybe.length, 'c-amber', pop(fx + 'Maybe / TBC', s.maybe)) +
      tile('Awaiting reply', s.awaiting.length, 'c-ink', pop(fx + 'Invited, no reply yet', s.awaiting)) +
      tile('Conversion rate', conv + '%', 'c-green', null, 'Confirmed ÷ Invited') +
    '</div>' +
    '<p class="note">Reads ' + (SNAP.sheetName ? 'the <strong>' + esc(SNAP.sheetName) + '</strong>: ' : '') + esc(SNAP.lists.join(', ')) + ' (launch lists are excluded). ' +
      (multi ? multi + ' people appear on more than one list and are counted once. ' : '') +
      '"Invited" means Invite Status is SENT or an RSVP has been recorded. Click any number to see the names.' +
      (foreign ? ' Foreign-based means the Location column names a place outside India. ' + unknownLoc + ' people with no location (or "to verify") are left out of this view.' : '') + '</p>' +
    '</div>' +

    '<div class="section"><div class="section-head"><h2 class="section-title">Rooms &amp; flights at a glance</h2></div><div class="tiles">' +
      (foreign ? '' : tile('Rooms remaining', roomsLeft, roomsLeft < 0 ? 'c-red' : 'c-green', null, 'of ' + (set.totalRooms - set.staffRooms) + ' for attendees')) +
      tile('Rooms assigned', P.filter((p) => p.needsRoom).length, 'c-ink', pop(fx + 'Rooms assigned to attendees', P.filter((p) => p.needsRoom))) +
      tile('Flights needed', flights.length, 'c-blue', pop(fx + 'Confirmed guests who need a flight', flights)) +
      (foreign ? ['Business', 'Premium Economy', 'Economy', 'Not decided'].map((c) => {
        const f = flights.filter((p) => p.flightClass === c);
        return f.length ? tile(c === 'Not decided' ? 'Class not set' : c, f.length, 'c-blue', pop(fx + c + ' flights', f)) : '';
      }).join('') : '') +
    '</div></div>' +
    countrySections +

    '<div class="section"><div class="section-head"><h2 class="section-title">By list</h2></div>' + breakdown('List', byList) +
    '<p class="note">Someone on two lists is counted in both rows here.</p></div>' +
    '<div class="section"><div class="section-head"><h2 class="section-title">By category</h2></div>' + breakdown('Category', byCat) + '</div>';
}
const LABELS = { all: 'Everyone', invited: 'Invited', yes: 'Confirmed', no: 'Declined', maybe: 'Maybe', awaiting: 'Awaiting reply' };

function warnings(list) {
  return (list && list.length) ? '<div class="warn">' + list.map(esc).join('<br>') + '</div>' : '';
}

/* =============================================================== rooms */
function renderRooms() {
  if (!SNAP) return;
  const P = SNAP.people;
  const set = SNAP.settings;
  const forAttendees = set.totalRooms - set.staffRooms;
  const assigned = P.filter((p) => p.needsRoom);
  const maybe = P.filter((p) => p.maybeRoom);
  const remaining = forAttendees - assigned.length;
  const check = P.filter((p) => (p.needsRoom || p.maybeRoom || p.needsFlight) && (p.locationUnclear || p.region === 'Unknown'));
  const pct = (n) => Math.max(0, Math.min(100, (n / Math.max(1, set.totalRooms)) * 100)) + '%';

  const flights = P.filter((p) => p.needsFlight);
  const fTile = (cls, region, label) => {
    const ppl = flights.filter((p) => p.flightClass === cls && p.region === region);
    return tile(label, ppl.length, 'c-ink', pop(label + ' flights', ppl));
  };
  const unknownRegion = flights.filter((p) => p.region === 'Unknown');

  $('#tab-rooms').innerHTML =
    warnings(SNAP.warnings) +
    '<div class="section"><div class="section-head"><h2 class="section-title">Rooms</h2><span class="spacer"></span>' +
      (can('Owner') ? '<button class="btn small" id="edit-rooms">Change room numbers</button> ' : '') + refreshBtn() + '</div>' +
    '<div class="tiles">' +
      tile('Total rooms', set.totalRooms, 'c-ink') +
      tile('Staff rooms', set.staffRooms, 'c-amber') +
      tile('Assigned to attendees', assigned.length, 'c-green', pop('Rooms assigned to attendees', assigned)) +
      tile('Rooms remaining', remaining, remaining < 0 ? 'c-red' : 'c-ink', null, remaining < 0 ? 'Over by ' + (-remaining) : 'of ' + forAttendees + ' for attendees') +
      tile('Maybe — may need a room', maybe.length, 'c-amber', pop('Outstation guests who said Maybe', maybe), 'If all confirm: ' + (remaining - maybe.length) + ' left') +
      tile('Location to check', check.length, check.length ? 'c-red' : 'c-ink', pop('Location missing or unclear', check), 'Counted for now; please confirm city') +
    '</div>' +
    '<div class="bar" aria-hidden="true"><div style="width:' + pct(set.staffRooms) + ';background:var(--amber)"></div><div style="width:' + pct(assigned.length) + ';background:var(--green)"></div><div style="width:' + pct(maybe.length) + ';background:#e9c98a"></div></div>' +
    '<div class="legend"><span><i style="background:var(--amber)"></i>Staff</span><span><i style="background:var(--green)"></i>Assigned</span><span><i style="background:#e9c98a"></i>Maybe</span><span><i style="background:var(--chip)"></i>Free</span></div>' +
    '<p class="note">A room is counted when someone based outside Bangalore has RSVP\'d Yes, unless their sheet says accommodation was not offered ("Acco offered?" = NO) or their notes say no accommodation is needed. "Based in Bangalore" comes from the "Based in Bangalore?" answer or the location column.</p>' +
    '</div>' +

    '<div class="section"><div class="section-head"><h2 class="section-title">Flights (confirmed guests)</h2></div>' +
    '<div class="tiles">' +
      tile('Flights needed', flights.length, 'c-blue', pop('Confirmed guests who need a flight', flights)) +
      fTile('Business', 'International', 'Business · International') +
      fTile('Business', 'Domestic', 'Business · Domestic') +
      fTile('Premium Economy', 'International', 'Premium Eco · International') +
      fTile('Premium Economy', 'Domestic', 'Premium Eco · Domestic') +
      fTile('Economy', 'International', 'Economy · International') +
      fTile('Economy', 'Domestic', 'Economy · Domestic') +
      fTile('Not decided', 'International', 'Class not set · International') +
      fTile('Not decided', 'Domestic', 'Class not set · Domestic') +
      (unknownRegion.length ? tile('Origin unknown', unknownRegion.length, 'c-red', pop('Flight needed, location unknown', unknownRegion)) : '') +
    '</div>' +
    '<p class="note">Business class is read from "Air Fare – Offered/Accepted" = B, or notes mentioning business class (including requests). Premium economy and economy are read from the same places. People whose sheet says no flight ("Airfare offered?" = NO, "hotel only", "only accommodation") are left out. Domestic means the location is in India.</p>' +
    '</div>';

  const er = $('#edit-rooms');
  if (er) er.addEventListener('click', editRooms);
}

function editRooms() {
  const s = SNAP.settings;
  openModal('<h2>Room numbers</h2>' +
    '<div class="form-grid"><div><label>Total rooms in the block</label><input id="r-total" type="number" min="0" value="' + s.totalRooms + '"></div>' +
    '<div><label>Rooms kept for staff</label><input id="r-staff" type="number" min="0" value="' + s.staffRooms + '"></div></div>' +
    '<div class="form-actions"><button class="btn" id="r-cancel">Cancel</button><button class="btn primary" id="r-save">Save</button></div>', true);
  $('#r-cancel').onclick = closeModal;
  $('#r-save').onclick = () => {
    api('saveSettings', { totalRooms: $('#r-total').value, staffRooms: $('#r-staff').value }).then((set) => {
      SNAP.settings = set; closeModal(); renderRooms(); renderDashboard(); toast('Saved');
    });
  };
}

/* ============================================================== donors */
function loadDonors() {
  $('#tab-donors').innerHTML = '<p class="muted">Loading…</p>';
  return api('getDonors').then((d) => { DONORS = d; renderDonors(); }).catch(() => {});
}
function renderDonors() {
  const rows = DONORS.rows;
  const isPipeline = (g) => /not confirmed/i.test(g);
  const firm = rows.filter((r) => !isPipeline(r.group));
  const sum = (arr, k) => arr.reduce((a, r) => a + (r[k] || 0), 0);
  const committed = sum(firm, 'committed');
  const received = sum(rows, 'received');
  const deducted = sum(rows, 'tds') + sum(rows, 'gst');
  const pending = sum(firm, 'pending');
  const pipeline = sum(rows.filter((r) => isPipeline(r.group)), 'committed');
  const editable = can('Editor');

  let body = '';
  DONORS.groups.forEach((g) => {
    const gr = rows.filter((r) => r.group === g);
    if (!gr.length) return;
    body += '<tr class="group"><td colspan="9">' + esc(g) + '</td></tr>';
    gr.forEach((r) => {
      body += '<tr class="' + (editable ? 'clickable' : '') + '" data-donor="' + esc(r.name) + '">' +
        '<td><strong>' + esc(r.name) + '</strong>' + (r.status ? '<div class="muted small">' + esc(r.status) + '</div>' : '') + (r.notes ? '<div class="muted small">' + esc(r.notes) + '</div>' : '') + '</td>' +
        '<td class="n">' + (r.committed ? rupees(r.committed) : '<span class="muted">—</span>') + '</td>' +
        '<td class="n">' + (r.received ? rupees(r.received) : '<span class="muted">—</span>') + '</td>' +
        '<td class="n">' + (r.tds ? rupees(r.tds) : '<span class="muted">—</span>') + '</td>' +
        '<td class="n">' + (r.gst ? rupees(r.gst) : '<span class="muted">—</span>') + '</td>' +
        '<td class="n">' + (r.total ? rupees(r.total) : '<span class="muted">—</span>') + '</td>' +
        '<td class="n">' + (r.pending ? rupees(r.pending) : '<span class="muted">—</span>') + '</td>' +
        '<td>' + esc(r.date ? niceDate(r.date) : '') + '</td>' +
        '<td class="muted small">' + (r.updatedBy ? esc(r.updatedBy) + '<br>' + esc(r.updatedOn) : '') + '</td></tr>';
    });
    body += '<tr class="total"><td>Subtotal</td><td class="n">' + rupees(sum(gr, 'committed')) + '</td><td class="n">' + rupees(sum(gr, 'received')) + '</td><td class="n">' + rupees(sum(gr, 'tds')) + '</td><td class="n">' + rupees(sum(gr, 'gst')) + '</td><td class="n">' + rupees(sum(gr, 'total')) + '</td><td class="n">' + rupees(sum(gr, 'pending')) + '</td><td colspan="2"></td></tr>';
  });

  $('#tab-donors').innerHTML =
    warnings(DONORS.warnings) +
    '<div class="section"><div class="section-head"><h2 class="section-title">Donors &amp; sponsors</h2><span class="spacer"></span>' +
      (editable ? '<button class="btn small" id="add-donor">Add donor</button> ' : '') + '<button class="btn small" id="reload-donors">Refresh from sheet</button></div>' +
    '<div class="tiles">' +
      tile('Committed', short(committed), 'c-ink', null, 'Principals + confirmed') +
      tile('Received', short(received), 'c-green') +
      tile('TDS + GST deducted', short(deducted), 'c-amber') +
      tile('Pending', short(pending), pending ? 'c-red' : 'c-ink', null, 'Committed − received − deductions') +
      tile('Pipeline (not confirmed)', short(pipeline), 'c-blue') +
    '</div></div>' +
    '<div class="card"><table><thead><tr><th>Donor / sponsor</th><th class="n">Committed</th><th class="n">Received</th><th class="n">TDS</th><th class="n">GST</th><th class="n">Total</th><th class="n">Pending</th><th>Date of payment</th><th>Last updated</th></tr></thead><tbody>' + body + '</tbody></table></div>' +
    '<p class="note">Names, groups and committed amounts come from the "Funding Disbursement" tab. Received, TDS, GST and payment date are entered here' + (editable ? ' — click a row to update it' : '') + '. Total = Received + TDS + GST (the full amount the donor has paid, including what they withheld as tax). Pending = Committed − Total.</p>';

  $('#reload-donors').onclick = loadDonors;
  const add = $('#add-donor');
  if (add) add.onclick = () => editDonor(null);
  if (editable) $$('#tab-donors tr[data-donor]').forEach((tr) => tr.addEventListener('click', () => editDonor(DONORS.rows.find((r) => r.name === tr.dataset.donor))));
}

function editDonor(r) {
  const isNew = !r;
  r = r || { name: '', group: 'Added in app', committed: '', received: '', tds: '', gst: '', date: '', notes: '', source: 'app' };
  const fromSheet = r.source === 'sheet';
  openModal('<h2>' + (isNew ? 'Add donor' : esc(r.name)) + '</h2>' +
    (fromSheet ? '<div class="muted small">Name and committed amount come from the Funding Disbursement tab — change them there.</div>' : '') +
    '<div class="form-grid">' +
      (isNew ? '<div><label>Name</label><input id="d-name"></div>' : '') +
      (fromSheet ? '' : '<div><label>Committed (₹)</label><input id="d-committed" type="number" min="0" value="' + (r.committed || '') + '"></div>') +
      '<div><label>Received (₹)</label><input id="d-received" type="number" min="0" value="' + (r.received || '') + '"></div>' +
      '<div><label>TDS deducted (₹)</label><input id="d-tds" type="number" min="0" value="' + (r.tds || '') + '"></div>' +
      '<div><label>GST deducted (₹)</label><input id="d-gst" type="number" min="0" value="' + (r.gst || '') + '"></div>' +
      '<div><label>Date of payment</label><input id="d-date" type="date" value="' + esc(r.date) + '"></div>' +
    '</div>' +
    '<label>Notes (e.g. UTR / reference, split payments)</label><textarea id="d-notes">' + esc(r.notes) + '</textarea>' +
    '<div class="form-actions"><button class="btn" id="d-cancel">Cancel</button><button class="btn primary" id="d-save">Save</button></div>', true);
  $('#d-cancel').onclick = closeModal;
  $('#d-save').onclick = () => {
    const name = isNew ? $('#d-name').value.trim() : r.name;
    if (!name) { toast('Please enter a name', true); return; }
    api('saveDonor', {
      name: name, group: r.group,
      committed: fromSheet ? null : $('#d-committed').value,
      received: $('#d-received').value, tds: $('#d-tds').value, gst: $('#d-gst').value,
      date: $('#d-date').value, notes: $('#d-notes').value,
    }).then((d) => { DONORS = d; closeModal(); renderDonors(); toast('Saved'); });
  };
}

/* =============================================================== tasks */
function loadTasks() {
  $('#tab-tasks').innerHTML = '<p class="muted">Loading…</p>';
  return api('getTasks').then((t) => { TASKS = t; renderTasks(); }).catch(() => {});
}

function focusRange() {
  const d = parseIso(taskFocus.date);
  if (taskFocus.mode === 'day') return { from: taskFocus.date, to: taskFocus.date, label: niceDate(taskFocus.date) };
  const mon = new Date(d); mon.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
  return { from: isoOf(mon), to: isoOf(sun), label: 'week of ' + niceDate(isoOf(mon)) };
}

function renderTasks() {
  const editable = can('Editor');
  const assignees = Array.from(new Set(TASKS.map((t) => t.assignee).filter(Boolean))).sort();
  const q = taskFilter.q.toLowerCase();
  const shown = TASKS.filter((t) => (!taskFilter.assignee || t.assignee === taskFilter.assignee) &&
    (!q || [t.title, t.details, t.assignee, t.category].join(' ').toLowerCase().includes(q)));

  const r = focusRange();
  const today = todayIso();
  const focus = shown.filter((t) => t.status !== 'Done' && t.due && t.due <= r.to && (t.due >= r.from || t.due < today))
    .sort((a, b) => (PRI_RANK[a.priority] - PRI_RANK[b.priority]) || a.due.localeCompare(b.due));

  const card = (t) => {
    const overdue = t.due && t.due < today && t.status !== 'Done';
    return '<div class="task" data-task="' + esc(t.id) + '"' + (editable ? ' draggable="true"' : '') + '>' +
      '<div class="t">' + esc(t.title) + '</div>' +
      '<div class="meta"><span class="pill ' + t.priority.toLowerCase() + '">' + esc(t.priority) + '</span>' +
      (t.assignee ? '<span>' + esc(t.assignee) + '</span>' : '') +
      (t.due ? '<span class="' + (overdue ? 'overdue' : '') + '">' + (overdue ? 'Overdue · ' : 'Due ') + esc(niceDate(t.due)) + '</span>' : '') +
      (t.category ? '<span>· ' + esc(t.category) + '</span>' : '') + '</div></div>';
  };

  $('#tab-tasks').innerHTML =
    (editable ? '<div class="section-title dump-title">Dump your notes</div>' +
      '<div class="dump"><textarea id="t-dump" placeholder="Paste or type anything: meeting notes, a to-do list, loose thoughts. Each line becomes a task. Dates (by 5 Dec, Friday, next week), names (@Manoj, Manoj to…), urgent/ASAP and later/hold/maybe are picked up. You can check everything before it is added.">' + esc(taskDump) + '</textarea>' +
      '<div class="dump-actions"><button class="btn primary" id="t-sort">Sort into tasks</button><span class="muted small" id="t-dump-msg"></span></div></div>' : '') +
    '<div class="toolbar">' +
      (editable ? '<button class="btn primary" id="t-add">Add task</button><button class="btn" id="t-import">Import from a sheet</button>' : '') +
      '<input id="t-q" placeholder="Search tasks…" value="' + esc(taskFilter.q) + '" style="width:220px">' +
      '<select id="t-assignee"><option value="">Everyone</option>' + assignees.map((a) => '<option' + (a === taskFilter.assignee ? ' selected' : '') + '>' + esc(a) + '</option>').join('') + '</select>' +
      '<span class="grow"></span>' +
      '<span class="muted small">Priorities for</span>' +
      '<button class="btn small' + (taskFocus.mode === 'day' && taskFocus.date === today ? ' on' : '') + '" id="f-today">Today</button>' +
      '<button class="btn small' + (taskFocus.mode === 'week' && focusRange().from === weekStart(today) ? ' on' : '') + '" id="f-week">This week</button>' +
      '<select id="f-mode"><option value="day"' + (taskFocus.mode === 'day' ? ' selected' : '') + '>Day</option><option value="week"' + (taskFocus.mode === 'week' ? ' selected' : '') + '>Week of</option></select>' +
      '<input type="date" id="f-date" value="' + esc(taskFocus.date) + '">' +
    '</div>' +
    '<div class="focus"><strong>Top priorities — ' + esc(r.label) + '</strong> <span class="muted small">(open tasks due in this period plus anything overdue, highest priority first)</span>' +
      (focus.length ? '<ol>' + focus.slice(0, focusShowAll ? focus.length : 15).map((t) => '<li data-task="' + esc(t.id) + '"><span class="pill ' + t.priority.toLowerCase() + '">' + esc(t.priority) + '</span> <span class="t">' + esc(t.title) + '</span> <span class="muted small">' + esc(t.assignee || 'Unassigned') + ' · ' + (t.due < today ? '<span class="overdue">overdue since ' + esc(niceDate(t.due)) + '</span>' : esc(niceDate(t.due))) + '</span></li>').join('') + '</ol>' +
        (focus.length > 15 ? '<button class="btn link" id="f-more">' + (focusShowAll ? 'Show fewer' : 'Show ' + (focus.length - 15) + ' more') + '</button>' : '') : '<div class="muted" style="margin-top:6px">Nothing due in this period.</div>') +
    '</div>' +
    '<div class="board">' + TASK_STATUSES.map((s) => {
      const items = shown.filter((t) => t.status === s).sort((a, b) => (PRI_RANK[a.priority] - PRI_RANK[b.priority]) || (a.due || '9999').localeCompare(b.due || '9999'));
      return '<div class="col" data-status="' + esc(s) + '"><div class="col-head"><span>' + esc(s) + '</span><span class="muted">' + items.length + '</span></div>' + items.map(card).join('') + '</div>';
    }).join('') + '</div>';

  // events
  const rerender = () => renderTasks();
  $('#t-q').addEventListener('input', (e) => { taskFilter.q = e.target.value; clearTimeout(window._tq); window._tq = setTimeout(() => { rerender(); const i = $('#t-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); });
  $('#t-assignee').onchange = (e) => { taskFilter.assignee = e.target.value; rerender(); };
  if ($('#f-more')) $('#f-more').onclick = () => { focusShowAll = !focusShowAll; rerender(); };
  $('#f-today').onclick =() => { taskFocus = { mode: 'day', date: today }; rerender(); };
  $('#f-week').onclick = () => { taskFocus = { mode: 'week', date: today }; rerender(); };
  $('#f-mode').onchange = (e) => { taskFocus.mode = e.target.value; rerender(); };
  $('#f-date').onchange = (e) => { if (e.target.value) { taskFocus.date = e.target.value; rerender(); } };
  if (editable) {
    $('#t-add').onclick = () => editTask(null);
    $('#t-import').onclick = importTasks;
    $('#t-dump').addEventListener('input', (e) => { taskDump = e.target.value; });
    $('#t-sort').onclick = () => {
      const items = sortNotes(taskDump);
      if (!items.length) { $('#t-dump-msg').textContent = 'Type or paste some notes first.'; return; }
      reviewSorted(items);
    };
  }
  $$('#tab-tasks [data-task]').forEach((el) => el.addEventListener('click', () => editTask(TASKS.find((t) => t.id === el.dataset.task))));

  if (editable) {
    $$('#tab-tasks .task').forEach((el) => el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', el.dataset.task); }));
    $$('#tab-tasks .col').forEach((col) => {
      col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drop'); });
      col.addEventListener('dragleave', () => col.classList.remove('drop'));
      col.addEventListener('drop', (e) => {
        e.preventDefault(); col.classList.remove('drop');
        const t = TASKS.find((x) => x.id === e.dataTransfer.getData('text/plain'));
        if (!t || t.status === col.dataset.status) return;
        const before = t.status;
        t.status = col.dataset.status; renderTasks(); // optimistic
        api('saveTask', t).then((all) => { TASKS = all; renderTasks(); }).catch(() => { t.status = before; renderTasks(); });
      });
    });
  }
}
function weekStart(iso) { const d = parseIso(iso); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return isoOf(d); }

function editTask(t) {
  const editable = can('Editor');
  const isNew = !t;
  t = t || { id: '', title: '', details: '', assignee: '', due: '', priority: 'Medium', category: '', status: 'To do' };
  const dis = editable ? '' : ' disabled';
  const names = Array.from(new Set(TASKS.map((x) => x.assignee).filter(Boolean))).sort();
  openModal('<h2>' + (isNew ? 'New task' : (editable ? 'Edit task' : 'Task')) + '</h2>' +
    '<label>Title</label><input id="k-title" value="' + esc(t.title) + '"' + dis + '>' +
    '<div class="form-grid">' +
      '<div><label>Assignee</label><input id="k-assignee" list="k-names" value="' + esc(t.assignee) + '"' + dis + '><datalist id="k-names">' + names.map((n) => '<option value="' + esc(n) + '">').join('') + '</datalist></div>' +
      '<div><label>Due date</label><input id="k-due" type="date" value="' + esc(t.due) + '"' + dis + '></div>' +
      '<div><label>Priority</label><select id="k-priority"' + dis + '>' + ['High', 'Medium', 'Low'].map((p) => '<option' + (p === t.priority ? ' selected' : '') + '>' + p + '</option>').join('') + '</select></div>' +
      '<div><label>Status</label><select id="k-status"' + dis + '>' + TASK_STATUSES.map((s) => '<option' + (s === t.status ? ' selected' : '') + '>' + s + '</option>').join('') + '</select></div>' +
      '<div><label>Category</label><input id="k-category" value="' + esc(t.category) + '" placeholder="e.g. Venue, Guests, Finance"' + dis + '></div>' +
    '</div>' +
    '<label>Details</label><textarea id="k-details"' + dis + '>' + esc(t.details) + '</textarea>' +
    (t.createdBy ? '<div class="muted small" style="margin-top:8px">Added by ' + esc(t.createdBy) + ' on ' + esc(t.createdOn) + (t.updatedOn ? ' · last changed ' + esc(t.updatedOn) : '') + '</div>' : '') +
    '<div class="form-actions">' + (editable && !isNew ? '<button class="btn danger left" id="k-delete">Delete</button>' : '') +
      '<button class="btn" id="k-cancel">' + (editable ? 'Cancel' : 'Close') + '</button>' + (editable ? '<button class="btn primary" id="k-save">Save</button>' : '') + '</div>', true);
  $('#k-cancel').onclick = closeModal;
  if (!editable) return;
  $('#k-title').focus();
  $('#k-save').onclick = () => {
    const rec = { id: t.id, title: $('#k-title').value.trim(), assignee: $('#k-assignee').value.trim(), due: $('#k-due').value,
      priority: $('#k-priority').value, status: $('#k-status').value, category: $('#k-category').value.trim(), details: $('#k-details').value };
    if (!rec.title) { toast('Please add a title', true); return; }
    api('saveTask', rec).then((all) => { TASKS = all; closeModal(); renderTasks(); toast('Saved'); });
  };
  const del = $('#k-delete');
  if (del) del.onclick = () => {
    if (!confirm('Delete this task?')) return;
    api('deleteTask', { id: t.id }).then((all) => { TASKS = all; closeModal(); renderTasks(); toast('Deleted'); });
  };
}

/* ------------------------------------------- notes dump → tasks ---- */
// Rule-based (no AI service needed): one task per line or bullet; short
// heading lines ("Venue:") become the category for the lines under them.
let taskDump = '';
let focusShowAll = false; // "Show N more" under Top priorities
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const NOT_NAMES = /^(need|needs|want|have|has|try|how|what|why|when|who|remember|plan|going|also|remind|note|nothing|time|we|i|you|they|need|ask|tell|call|email|send|get|make|check|talk|invite|book|follow|reach|write|draft|share|set|fix|find|confirm|decide|add|build|keep|start|look|go|be|due|by|and|or|the|a|an|this|that|it)$/i;

function sortNotes(text) {
  const today = parseIso(todayIso());
  let lines = String(text || '').split(/\r?\n/);
  // A single pasted paragraph: split it into sentences.
  if (lines.filter((l) => l.trim()).length === 1) lines = lines.join(' ').split(/(?<=[.!?])\s+(?=[A-Z@])/);
  let category = '';
  const out = [];
  const BULLET = /^\s*(?:[-*•·▪◦‣>]+|\d+[.)]|\[[ xX]?\]|☐|☑|✓|✔)\s*/;
  lines.forEach((raw, idx) => {
    let line = raw.trim();
    if (!line) return;
    const next = lines.slice(idx + 1).find((l) => l.trim()) || '';
    const heading = line.match(/^#+\s*(.+)$/) || (line.length <= 40 && line.match(/^([^.!?]{2,38}):$/)) ||
      (line.length <= 30 && /[A-Z]/.test(line) && line === line.toUpperCase() && !/\d{2}/.test(line) && [line]) ||
      // a short line with no punctuation sitting on top of a bulleted list
      (!BULLET.test(line) && BULLET.test(next) && line.split(/\s+/).length <= 3 && !/[.!?,;]$/.test(line) && [line]);
    if (heading) { category = cap(heading[1] || heading[0]).replace(/:$/, ''); return; }

    let status = 'To do';
    if (/^\s*(\[x\]|✓|✔|☑)/i.test(line) || /\((done|completed)\)\s*$/i.test(line)) status = 'Done';
    line = line.replace(/^\s*(?:[-*•·▪◦‣>]+|\d+[.)]|[a-z][.)]|\[[ xX]?\]|☐|☑|✓|✔)\s*/, '').replace(/\((done|completed)\)\s*$/i, '').trim();
    if (!line) return;

    let assignee = '';
    let m = line.match(/@([A-Z][\w.'-]*(?:\s[A-Z][\w.'-]*)?)/);
    if (m) { assignee = m[1]; line = (line.endsWith(m[0]) ? line.replace(m[0], '') : line.replace(m[0], m[1])).replace(/[\s,;–-]+$/, '').trim(); }
    m = !assignee && line.match(/\b(?:owner|assigned to|assignee|who)\s*[:\-]\s*([A-Z][\w.'-]*(?:\s[A-Z][\w.'-]*)?)\)?/i);
    if (m) { assignee = m[1]; line = line.replace(m[0], '').replace(/[\s(,;–-]+$/, '').replace(/^[\s,;:–-]+/, '').trim(); }
    m = !assignee && line.match(/^([A-Z][a-z][\w'-]*)(?:\s+(?:&|and)\s+([A-Z][a-z][\w'-]*))?\s+(?:to|will|should|must)\s+\w/);
    if (m && !NOT_NAMES.test(m[1])) assignee = m[2] ? m[1] + ' & ' + m[2] : m[1];

    const low = line.toLowerCase();
    let priority = 'Medium';
    if (/\b(urgent|asap|critical|top priority|high priority|immediately|important)\b|!!/.test(low)) priority = 'High';
    else if (/\b(low priority|nice to have|if time|whenever|no rush)\b/.test(low)) priority = 'Low';
    if (status !== 'Done' && /\b(later|on hold|hold for now|park(ed)?|someday|maybe|consider|explore|think about|revisit|idea|option|tbd|tbc|eventually|future)\b|\?\s*$/.test(low)) status = 'Marked for Later';

    out.push({ title: (line.charAt(0).toUpperCase() + line.slice(1)).slice(0, 300), due: findDate(low, today), priority, status, assignee, category, keep: true });
  });
  return out;
}

function cap(s) { s = String(s).trim().toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); }

function findDate(low, today) {
  const add = (n) => { const d = new Date(today); d.setDate(d.getDate() + n); return isoOf(d); };
  const dow = today.getDay();
  const nextDow = (i, skipWeek) => add(((i - dow + 7) % 7 || 7) + (skipWeek ? 7 : 0));
  const ymd = (y, mo, d) => {
    if (mo < 0 || mo > 11 || d < 1 || d > 31) return '';
    if (y == null) { y = today.getFullYear(); if (new Date(y, mo, d) < new Date(today.getFullYear(), today.getMonth() - 1, 1)) y++; }
    return isoOf(new Date(y < 100 ? 2000 + y : y, mo, d));
  };
  if (/\b(today|eod|end of (the )?day|tonight)\b/.test(low)) return add(0);
  if (/\btomorrow\b/.test(low)) return add(1);
  if (/\b(this week|end of (the )?week|eow|by friday)\b/.test(low) && !/next/.test(low)) return nextDow(5) > add(6) ? add(0) : (dow === 5 ? add(0) : nextDow(5));
  if (/\bnext week\b/.test(low)) return isoOf(new Date(parseIso(nextDow(1)).getTime() + 4 * 86400000)); // Friday of next week
  if (/\b(end of (the )?month|eom|month end)\b/.test(low)) return isoOf(new Date(today.getFullYear(), today.getMonth() + 1, 0));
  let m = low.match(/\bin (\d+) (day|week)s?\b/);
  if (m) return add(Number(m[1]) * (m[2] === 'week' ? 7 : 1));
  m = low.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (m) return ymd(+m[1], m[2] - 1, +m[3]);
  m = low.match(/\b(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2,4}))?\b/); // dd/mm
  if (m) return ymd(m[3] ? +m[3] : null, m[2] - 1, +m[1]);
  m = low.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3})[a-z]*\.?(?:,?\s+(\d{4}))?/);
  if (m && MONTHS.indexOf(m[2]) >= 0) return ymd(m[3] ? +m[3] : null, MONTHS.indexOf(m[2]), +m[1]);
  m = low.match(/\b([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4}))?/);
  if (m && MONTHS.indexOf(m[1]) >= 0) return ymd(m[3] ? +m[3] : null, MONTHS.indexOf(m[1]), +m[2]);
  m = low.match(/\b(next )?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  if (m) return nextDow(WEEKDAYS.indexOf(m[2]), !!m[1]);
  return '';
}

function reviewSorted(items) {
  const names = Array.from(new Set(TASKS.map((x) => x.assignee).concat(items.map((x) => x.assignee)).filter(Boolean))).sort();
  const row = (t, i) => '<tr data-i="' + i + '">' +
    '<td><input type="checkbox" class="s-keep" checked></td>' +
    '<td><input class="s-title" value="' + esc(t.title) + '"></td>' +
    '<td><select class="s-status">' + TASK_STATUSES.map((s) => '<option' + (s === t.status ? ' selected' : '') + '>' + s + '</option>').join('') + '</select></td>' +
    '<td><input type="date" class="s-due" value="' + esc(t.due) + '"></td>' +
    '<td><select class="s-priority">' + ['High', 'Medium', 'Low'].map((p) => '<option' + (p === t.priority ? ' selected' : '') + '>' + p + '</option>').join('') + '</select></td>' +
    '<td><input class="s-assignee" list="s-names" value="' + esc(t.assignee) + '"></td>' +
    '<td><input class="s-category" value="' + esc(t.category) + '"></td></tr>';
  openModal('<h2>Check before adding</h2>' +
    '<p class="muted">Found ' + items.length + ' task' + (items.length === 1 ? '' : 's') + '. Fix anything that was misread, untick what you don\'t want, then add.</p>' +
    '<div class="sort-wrap"><table class="sort-table"><thead><tr><th></th><th>Task</th><th>Column</th><th>Due</th><th>Priority</th><th>Assignee</th><th>Category</th></tr></thead><tbody>' +
    items.map(row).join('') + '</tbody></table></div>' +
    '<datalist id="s-names">' + names.map((n) => '<option value="' + esc(n) + '">').join('') + '</datalist>' +
    '<div class="form-actions"><button class="btn" id="s-cancel">Back</button><button class="btn primary" id="s-add">Add ' + items.length + ' tasks</button></div>');
  const count = () => { const n = $$('.s-keep').filter((c) => c.checked).length; $('#s-add').textContent = 'Add ' + n + ' task' + (n === 1 ? '' : 's'); $('#s-add').disabled = !n; };
  $$('.s-keep').forEach((c) => c.addEventListener('change', count));
  $('#s-cancel').onclick = closeModal;
  $('#s-add').onclick = () => {
    const tasks = $$('.sort-table tbody tr').filter((tr) => tr.querySelector('.s-keep').checked).map((tr) => ({
      title: tr.querySelector('.s-title').value.trim(), status: tr.querySelector('.s-status').value,
      due: tr.querySelector('.s-due').value, priority: tr.querySelector('.s-priority').value,
      assignee: tr.querySelector('.s-assignee').value.trim(), category: tr.querySelector('.s-category').value.trim(),
    })).filter((t) => t.title);
    if (!tasks.length) return;
    $('#s-add').disabled = true;
    api('addTasks', { tasks }).then((r) => {
      TASKS = r.tasks; taskDump = ''; closeModal(); renderTasks(); toast('Added ' + r.added + ' task' + (r.added === 1 ? '' : 's'));
    }).catch(() => { $('#s-add').disabled = false; });
  };
}

function importTasks() {
  openModal('<h2>Import tasks</h2>' +
    '<p class="muted">In any Google Sheet, select the rows <strong>including the header row</strong>, copy, and paste below. Recognised columns: Title / Task / Actionable, Owner / Assignee, Due date, Priority / Importance, Category, Status, Notes / Details. Dates like 05/12/2026, 5 Dec 2026 or "Dec 2026" (→ 1 Dec) are understood.</p>' +
    '<textarea id="i-text" placeholder="Paste here…" style="min-height:220px"></textarea>' +
    '<div class="form-actions"><button class="btn" id="i-cancel">Cancel</button><button class="btn primary" id="i-go">Import</button></div>', true);
  $('#i-cancel').onclick = closeModal;
  $('#i-go').onclick = () => {
    $('#i-go').disabled = true;
    api('importTasks', { text: $('#i-text').value }).then((r) => { TASKS = r.tasks; closeModal(); renderTasks(); toast('Imported ' + r.imported + ' tasks'); })
      .catch(() => { $('#i-go').disabled = false; });
  };
}

/* ============================================================= members */
function loadMembers() {
  $('#tab-members').innerHTML = '<p class="muted">Loading…</p>';
  return Promise.all([api('getMembers'), api('getPassword')]).then(([m, pw]) => { MEMBERS = m; PASSWORD = pw; renderMembers(); }).catch(() => {});
}
function renderMembers() {
  const set = PASSWORD.isSet;
  // With a shared password, the email list only matters for Owners.
  const people = set ? MEMBERS.filter((m) => m.role === 'Owner') : MEMBERS;
  $('#tab-members').innerHTML =
    '<div class="section"><div class="section-head"><h2 class="section-title">Shared password</h2></div>' +
    '<div class="card" style="padding:16px 20px"><form id="pw-form"><div class="form-grid" style="grid-template-columns:2fr 2fr 1fr auto;align-items:end">' +
      '<div><label>' + (set ? 'New password (leave blank to keep the current one)' : 'Password') + '</label><input id="pw-new" type="password" autocomplete="new-password" placeholder="At least 10 characters"></div>' +
      '<div><label>Type it again</label><input id="pw-again" type="password" autocomplete="new-password"></div>' +
      '<div><label>People who use it can</label><select id="pw-role"><option value="Editor"' + (PASSWORD.role === 'Editor' ? ' selected' : '') + '>View and edit</option><option value="Viewer"' + (PASSWORD.role === 'Viewer' ? ' selected' : '') + '>View only</option></select></div>' +
      '<div><button type="submit" class="btn primary" id="pw-save" style="margin-top:12px">' + (set ? 'Save' : 'Set password') + '</button></div>' +
    '</div></form><p class="note">' + (set ? 'Password last set ' + esc(PASSWORD.setOn) + '. Anyone with the link and the password can get in. Changing it signs out everyone using the old one.'
      : 'No password yet, so people still sign in with an emailed code. Once you set one, anyone with the link and the password can get in, and the emailed code works only for Owners.') + '</p></div></div>' +
    '<div class="section"><div class="section-head"><h2 class="section-title">' + (set ? 'Owners' : 'People with access') + '</h2></div>' +
    (set ? '<p class="note" style="margin:0 0 10px">Owners can also use "Owner sign-in" on the sign-in page, which emails them a code. Only Owners can open this tab and change the password.</p>' : '') +
    '<div class="card"><table><thead><tr><th>Email</th><th>Name</th><th>Role</th><th>Added</th><th></th></tr></thead><tbody>' +
    people.map((m) => '<tr><td>' + esc(m.email) + '</td><td>' + esc(m.name) + '</td><td><select data-role="' + esc(m.email) + '">' +
      ['Viewer', 'Editor', 'Owner'].map((r) => '<option' + (r === m.role ? ' selected' : '') + '>' + r + '</option>').join('') + '</select></td>' +
      '<td class="muted small">' + esc(m.addedBy || '') + '<br>' + esc(m.addedOn || '') + '</td>' +
      '<td>' + (m.email === ME.email ? '<span class="muted small">you</span>' : '<button class="btn link danger" data-remove="' + esc(m.email) + '">Remove</button>') + '</td></tr>').join('') +
    '</tbody></table></div></div>' +
    '<div class="section' + (set ? ' hidden' : '') + '"><div class="section-head"><h2 class="section-title">Invite someone</h2></div>' +
    '<div class="card" style="padding:16px 20px"><div class="form-grid" style="grid-template-columns:2fr 2fr 1fr auto;align-items:end">' +
      '<div><label>Email</label><input id="m-email" type="email" placeholder="name@example.com"></div>' +
      '<div><label>Name</label><input id="m-name" placeholder="Full name"></div>' +
      '<div><label>Role</label><select id="m-role"><option>Viewer</option><option>Editor</option><option>Owner</option></select></div>' +
      '<div><button class="btn primary" id="m-add" style="margin-top:12px">Add</button></div>' +
    '</div><p class="note">Then send them this page\'s link. They sign in by entering their email and the 6-digit code it receives — no Google or Claude account needed. ' +
    '<strong>Viewer</strong>: can see everything. <strong>Editor</strong>: can also change tasks and donor payments. <strong>Owner</strong>: can also manage people and room numbers.</p></div></div>';

  $('#pw-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const pw = $('#pw-new').value.trim();
    if (pw !== $('#pw-again').value.trim()) { toast('The two passwords don\'t match', true); return; }
    if (!(set && !pw) && pw.length < 10) { toast('Please use at least 10 characters', true); return; }
    $('#pw-save').disabled = true;
    api('setPassword', { password: pw, role: $('#pw-role').value }).then((r) => { PASSWORD = r; renderMembers(); toast(pw ? 'Password set' : 'Saved'); })
      .catch(() => { $('#pw-save').disabled = false; });
  });
  $('#m-add').onclick = () => {
    api('saveMember', { email: $('#m-email').value, name: $('#m-name').value, role: $('#m-role').value })
      .then((m) => { MEMBERS = m; renderMembers(); toast('Added'); });
  };
  $$('#tab-members select[data-role]').forEach((s) => s.addEventListener('change', () => {
    const m = MEMBERS.find((x) => x.email === s.dataset.role);
    api('saveMember', { email: m.email, name: m.name, role: s.value }).then((all) => { MEMBERS = all; renderMembers(); toast('Role updated'); }).catch(() => renderMembers());
  }));
  $$('#tab-members [data-remove]').forEach((b) => b.addEventListener('click', () => {
    if (!confirm('Remove ' + b.dataset.remove + '? They will lose access immediately.')) return;
    api('removeMember', { email: b.dataset.remove }).then((all) => { MEMBERS = all; renderMembers(); toast('Removed'); });
  }));
}

/* =============================================================== start */
function start() {
  api('whoami').then((me) => {
    ME = me;
    $('#boot').classList.add('hidden');
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
    $('#who').textContent = me.email + ' · ' + me.role;
    $$('.owner-only').forEach((el) => el.classList.toggle('hidden', !can('Owner')));
    let tab = load('bgd-tab') || 'dashboard';
    if (tab === 'members' && !can('Owner')) tab = 'dashboard';
    showTab(tab);
  }).catch(() => {});
}
TOKEN = load('bgd-token');
start();
