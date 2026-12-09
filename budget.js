/* BGD Planner — Budget tab: grouped budget with live flight costs, and a
 * question box that answers from the budget data (plain rules, no AI). */

let BUDGET = null;
let budgetScenario = null; // 'confirmed' or 'expected', remembered per browser
const budgetOpen = {}; // section → collapsed?
const budgetChat = [];  // {q, a} for this visit
const budgetNotesOpen = new Set();  // line IDs whose description is expanded

function loadBudget() {
  budgetScenario = budgetScenario || load('bgd-budget-scenario') || 'confirmed';
  $('#tab-budget').innerHTML = '<p class="muted">Loading…</p>';
  return api('getBudget').then((b) => { BUDGET = b; renderBudget(); }).catch(() => {});
}

/* ---------------------------------------------------- the numbers -- */

const SCEN_LABEL = { confirmed: 'Confirmed guests', expected: 'Everyone invited' };

// All lines, including flight lines built from the invitee sheets and contingency.
function budgetModel() {
  const B = BUDGET;
  const lines = B.lines.map((l) => Object.assign({ kind: 'manual' }, l));
  const groups = {};
  B.flights.forEach((p) => {
    const domestic = p.region === 'India (domestic)';
    const key = p.cls + '|' + p.region;
    const g = groups[key] = groups[key] || { cls: p.cls, region: p.region, domestic: domestic, fare: p.fare, people: [], nConf: 0, nExp: 0 };
    g.people.push(p); g.nExp++; if (p.confirmed) g.nConf++;
  });
  Object.values(groups).sort((a, b) => (a.cls === b.cls ? b.fare - a.fare : a.cls === 'Business' ? -1 : 1)).forEach((g) => {
    lines.push({
      kind: 'flight', id: 'fl:' + g.cls + '|' + g.region, section: 'Travel',
      sub: g.domestic ? 'Domestic flights' : 'International flights',
      item: g.cls + (g.domestic ? '' : ' · ' + g.region), unit: 'return fares', rate: g.fare,
      nConf: g.nConf, nExp: g.nExp, confirmed: g.nConf * g.fare, expected: g.nExp * g.fare,
      basis: 'Live from the invitee sheets × fare assumption for ' + g.region, status: 'Estimate', group: g,
    });
  });
  const sum = (arr, s) => arr.reduce((a, l) => a + (l[s] || 0), 0);
  const pct = B.contingencyPct || 0;
  const sub = { confirmed: sum(lines, 'confirmed'), expected: sum(lines, 'expected') };
  const cont = { confirmed: Math.round(sub.confirmed * pct / 100), expected: Math.round(sub.expected * pct / 100) };
  const total = { confirmed: sub.confirmed + cont.confirmed, expected: sub.expected + cont.expected };

  // Sections in the standard order, then any extra ones people typed in.
  const order = B.structure.map((s) => s[0]);
  lines.forEach((l) => { if (order.indexOf(l.section) < 0) order.push(l.section); });
  const sections = order.map((name) => {
    const std = (B.structure.find((s) => s[0] === name) || [name, []])[1];
    const subs = std.slice();
    lines.filter((l) => l.section === name).forEach((l) => { const k = l.sub || 'Other'; if (subs.indexOf(k) < 0) subs.push(k); });
    return {
      name: name,
      subs: subs.map((s) => {
        const ls = lines.filter((l) => l.section === name && (l.sub || 'Other') === s);
        return { name: s, lines: ls, confirmed: sum(ls, 'confirmed'), expected: sum(ls, 'expected'), empty: !ls.some((l) => l.confirmed || l.expected) };
      }),
      confirmed: sum(lines.filter((l) => l.section === name), 'confirmed'),
      expected: sum(lines.filter((l) => l.section === name), 'expected'),
    };
  });
  return { lines: lines, sections: sections, sub: sub, cont: cont, total: total, pct: pct };
}

/* ------------------------------------------------------- the page -- */

function renderBudget() {
  const M = budgetModel();
  const S = budgetScenario;
  const editable = can('Editor');
  const sec = (n) => M.sections.find((s) => s.name === n) || { confirmed: 0, expected: 0 };
  const gaps = M.sections.reduce((a, s) => a + s.subs.filter((x) => x.empty).length, 0);
  const amt = (v) => (v ? rupees(v) : '<span class="muted">—</span>');

  let rows = '';
  M.sections.forEach((s) => {
    const closed = budgetOpen[s.name];
    rows += '<tr class="b-sec" data-sec="' + esc(s.name) + '"><td colspan="4"><span class="caret">' + (closed ? '▸' : '▾') + '</span> ' + esc(s.name) + '</td><td class="n">' + amt(s[S]) + '</td><td class="n muted small">' + pctOf(s[S], M.total[S]) + '</td></tr>';
    if (closed) return;
    s.subs.forEach((sb) => {
      rows += '<tr class="b-sub"><td colspan="4">' + esc(sb.name) + (sb.empty ? ' <span class="pill">Not costed yet</span>' : '') +
        (editable ? ' <button class="btn link small" data-addline="' + esc(s.name) + '|' + esc(sb.name) + '">+ Add line</button>' : '') +
        '</td><td class="n">' + (sb.empty ? '' : amt(sb[S])) + '</td><td></td></tr>';
      sb.lines.forEach((l) => {
        if (l.kind === 'flight' && !l[S]) return; // nobody in this group for this view
        const qty = l.kind === 'flight' ? (S === 'confirmed' ? l.nConf : l.nExp) : l.qty;
        const qtyTxt = qty !== '' && qty != null ? inr.format(qty) + ' ' + esc(l.unit || '') : '';
        const rateTxt = l.rate !== '' && l.rate != null ? rupees(l.rate) : '';
        const hasNote = l.basis && l.kind !== 'flight';
        const noteOpen = hasNote && budgetNotesOpen.has(l.id);
        rows += '<tr class="b-line clickable" data-line="' + esc(l.id) + '"><td>' +
          (hasNote ? '<button class="b-caret' + (noteOpen ? ' open' : '') + '" data-note="' + esc(l.id) + '" aria-expanded="' + noteOpen + '" title="' + (noteOpen ? 'Hide' : 'Show') + ' details">▸</button>' : '<span class="b-caret-gap"></span>') +
          esc(l.item) +
          (l.kind === 'flight' ? ' <span class="pill low">live</span>' : ' <span class="pill' + (l.status === 'Contract' || l.status === 'Actual' ? ' yes' : l.status === 'Quote' ? ' maybe' : '') + '">' + esc(l.status) + '</span>') +
          (noteOpen ? '<div class="muted small b-note">' + esc(l.basis) + '</div>' : '') + '</td>' +
          '<td class="n">' + qtyTxt + '</td><td class="n">' + rateTxt + '</td><td class="n muted small">' + (l.gst ? esc(l.gst) + '% GST' : '') + '</td>' +
          '<td class="n">' + amt(l[S]) + '</td><td></td></tr>';
      });
    });
  });
  rows += '<tr class="b-sec"><td colspan="4">Subtotal</td><td class="n">' + rupees(M.sub[S]) + '</td><td></td></tr>';
  rows += '<tr class="b-line' + (editable ? ' clickable' : '') + '" id="b-cont"><td colspan="4">Contingency (' + M.pct + '% of the subtotal)</td><td class="n">' + rupees(M.cont[S]) + '</td><td></td></tr>';
  rows += '<tr class="b-grand"><td colspan="4">Total</td><td class="n">' + rupees(M.total[S]) + '</td><td></td></tr>';

  $('#tab-budget').innerHTML =
    '<div class="section"><div class="section-head"><h2 class="section-title">Event budget</h2><span class="spacer"></span>' +
      '<span class="muted small">Show costs for</span>' +
      '<button class="btn small' + (S === 'confirmed' ? ' on' : '') + '" data-scen="confirmed">Confirmed guests (' + BUDGET.guests.confirmed + ')</button>' +
      '<button class="btn small' + (S === 'expected' ? ' on' : '') + '" data-scen="expected">Everyone invited (' + BUDGET.guests.expected + ')</button>' +
    '</div>' +
    '<div class="tiles">' +
      tile('Total budget', short(M.total[S]), 'c-ink', null, 'incl. ' + M.pct + '% contingency') +
      tile('Travel', short(sec('Travel')[S]), 'c-blue', null, BUDGET.flights.filter((p) => S === 'expected' || p.confirmed).length + ' return flights') +
      tile('Accommodation', short(sec('Accommodation')[S]), 'c-green', null, sec('Accommodation')[S] ? '' : 'Awaiting Taj contract') +
      tile('Event management', short(sec('Event management & production')[S]), 'c-amber', null, sec('Event management & production')[S] ? '' : 'Awaiting agency estimate') +
      tile('Not costed yet', gaps, gaps ? 'c-red' : 'c-green', null, 'sub-headings with no figure') +
    '</div></div>' +

    '<div class="card b-chat"><div class="b-chat-head"><div class="section-title">Ask about the budget</div>' +
      (budgetChat.length ? '<button class="btn small" id="b-clear">Clear all</button>' : '') + '</div>' +
      '<div id="b-thread" class="b-thread">' + budgetChat.map(chatHtml).join('') + '</div>' +
      '<form id="b-ask" class="b-ask"><input id="b-q" placeholder="e.g. How much are business class flights? What\'s the cost per guest? What\'s not costed yet?" autocomplete="off"><button class="btn primary">Ask</button></form>' +
      '<div class="b-chips">' + ['Total budget', 'Flights by region', 'Who is flying business?', 'Cost per guest', 'What is not costed yet?', 'Biggest items'].map((c) => '<button class="chip" data-ask="' + esc(c) + '">' + esc(c) + '</button>').join('') + '</div>' +
    '</div>' +

    '<div class="card"><div class="b-tools">' +
      (editable ? '<button class="btn small primary" id="b-add">Add line</button><button class="btn small" id="b-fares">Fare assumptions &amp; contingency</button>' : '<button class="btn small" id="b-fares">Fare assumptions</button>') +
      '<span class="grow"></span><button class="btn small" id="b-reload">Refresh</button></div>' +
      '<table class="b-table"><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Rate</th><th class="n"></th><th class="n">Amount (' + esc(SCEN_LABEL[S].toLowerCase()) + ')</th><th class="n">Share</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
    '<p class="note">Flights are worked out live from the invitee sheets: Business class for guests offered it (from the Airfare column or notes), Premium Economy for everyone else, at the return fare for the region they are based in. <strong>Confirmed guests</strong> counts only those who said Yes; <strong>Everyone invited</strong> adds those still to reply (an upper limit). Other lines are typed in and are the same in both views.</p>';

  // events
  $$('#tab-budget [data-scen]').forEach((b) => b.onclick = () => { budgetScenario = b.dataset.scen; store('bgd-budget-scenario', budgetScenario); renderBudget(); });
  $$('#tab-budget tr.b-sec[data-sec]').forEach((tr) => tr.onclick = () => { budgetOpen[tr.dataset.sec] = !budgetOpen[tr.dataset.sec]; renderBudget(); });
  $$('#tab-budget tr[data-line]').forEach((tr) => tr.onclick = () => {
    const l = M.lines.find((x) => x.id === tr.dataset.line);
    if (l.kind === 'flight') showFlightGroup(l); else if (editable) editBudgetLine(l); else showBudgetLine(l);
  });
  $$('#tab-budget [data-note]').forEach((b) => b.onclick = (e) => {
    e.stopPropagation();
    const id = b.dataset.note;
    if (budgetNotesOpen.has(id)) budgetNotesOpen.delete(id); else budgetNotesOpen.add(id);
    const y = window.scrollY; renderBudget(); window.scrollTo(0, y);
  });
  $$('#tab-budget [data-addline]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); const [s, sb] = b.dataset.addline.split('|'); editBudgetLine({ section: s, sub: sb }); });
  if ($('#b-add')) $('#b-add').onclick = () => editBudgetLine(null);
  $('#b-fares').onclick = editFares;
  if (editable) $('#b-cont').onclick = editFares;
  $('#b-reload').onclick = loadBudget;
  $('#b-ask').onsubmit = (e) => { e.preventDefault(); askBudget($('#b-q').value); };
  $$('#tab-budget [data-ask]').forEach((b) => b.onclick = () => askBudget(b.dataset.ask));
  const th = $('#b-thread');
  $$('#tab-budget [data-delq]').forEach((b) => b.onclick = () => {
    const top = th.scrollTop;
    budgetChat.splice(+b.dataset.delq, 1);
    renderBudget();
    const t2 = $('#b-thread'); if (t2) t2.scrollTop = top;
  });
  if ($('#b-clear')) $('#b-clear').onclick = () => { budgetChat.length = 0; renderBudget(); };
  th.scrollTop = th.scrollHeight;
}

function pctOf(v, t) { return t && v ? Math.round((v / t) * 100) + '%' : ''; }

function showFlightGroup(l) {
  const S = budgetScenario;
  const ppl = l.group.people.filter((p) => S === 'expected' || p.confirmed).sort((a, b) => a.name.localeCompare(b.name));
  openModal('<h2>' + esc(l.item) + ' flights</h2>' +
    '<p class="muted">' + ppl.length + ' × ' + rupees(l.rate) + ' return = <strong>' + rupees(ppl.length * l.rate) + '</strong> (' + esc(SCEN_LABEL[S].toLowerCase()) + ')</p>' +
    '<table><thead><tr><th>Guest</th><th>Based in</th><th>RSVP</th></tr></thead><tbody>' +
    ppl.map((p) => '<tr><td>' + esc(p.name) + '</td><td>' + esc(p.location || '—') + '</td><td>' + rsvpPill(p.rsvp === 'Awaiting' ? '' : p.rsvp) + '</td></tr>').join('') +
    '</tbody></table><p class="note">To change a fare, use "Fare assumptions". To change who is counted, update the invitee sheet (RSVP, location, airfare offered or notes) and refresh.</p>');
}

function showBudgetLine(l) {
  openModal('<h2>' + esc(l.item) + '</h2><p class="muted">' + esc(l.section) + ' › ' + esc(l.sub || '') + '</p>' +
    '<p><strong>' + rupees(l.confirmed) + '</strong>' + (l.qty ? ' — ' + esc(l.qty) + ' ' + esc(l.unit) + ' × ' + rupees(l.rate) : '') + (l.gst ? ' + ' + esc(l.gst) + '% GST' : '') + '</p>' +
    (l.basis ? '<p>' + esc(l.basis) + '</p>' : '') + '<p class="muted small">' + esc(l.status) + (l.updatedBy ? ' · updated by ' + esc(l.updatedBy) + ' on ' + esc(l.updatedOn) : '') + '</p>', true);
}

function editBudgetLine(l) {
  const isNew = !l || !l.id;
  l = Object.assign({ section: 'Travel', sub: '', item: '', qty: '', unit: '', rate: '', amount: '', gst: '', basis: '', status: 'Estimate' }, l || {});
  const sections = BUDGET.structure.map((s) => s[0]);
  if (sections.indexOf(l.section) < 0) sections.push(l.section);
  const subsFor = (s) => ((BUDGET.structure.find((x) => x[0] === s) || [s, []])[1]);
  openModal('<h2>' + (isNew ? 'Add budget line' : 'Edit budget line') + '</h2>' +
    '<div class="form-grid">' +
      '<div><label>Section</label><select id="bl-sec">' + sections.map((s) => '<option' + (s === l.section ? ' selected' : '') + '>' + esc(s) + '</option>').join('') + '</select></div>' +
      '<div><label>Sub-heading</label><input id="bl-sub" list="bl-subs" value="' + esc(l.sub) + '"><datalist id="bl-subs"></datalist></div>' +
    '</div>' +
    '<label>Item</label><input id="bl-item" value="' + esc(l.item) + '" placeholder="e.g. Deluxe rooms, 3 nights">' +
    '<div class="form-grid">' +
      '<div><label>Quantity</label><input id="bl-qty" value="' + esc(l.qty) + '" inputmode="decimal"></div>' +
      '<div><label>Unit</label><input id="bl-unit" value="' + esc(l.unit) + '" placeholder="room nights, pax, days…"></div>' +
      '<div><label>Rate (₹ per unit)</label><input id="bl-rate" value="' + esc(l.rate) + '" inputmode="decimal"></div>' +
      '<div><label>…or lump sum (₹)</label><input id="bl-amount" value="' + esc(l.amount) + '" inputmode="decimal" placeholder="used if no qty × rate"></div>' +
      '<div><label>GST %</label><input id="bl-gst" value="' + esc(l.gst) + '" inputmode="decimal" placeholder="e.g. 18 (blank if included)"></div>' +
      '<div><label>Status</label><select id="bl-status">' + ['Estimate', 'Quote', 'Contract', 'Actual'].map((s) => '<option' + (s === l.status ? ' selected' : '') + '>' + s + '</option>').join('') + '</select></div>' +
    '</div>' +
    '<label>Basis / source</label><textarea id="bl-basis" placeholder="Where the figure comes from: contract clause, quote, assumption…">' + esc(l.basis) + '</textarea>' +
    '<p class="muted small" id="bl-preview"></p>' +
    '<div class="form-actions">' + (!isNew ? '<button class="btn danger left" id="bl-del">Delete</button>' : '') +
      '<button class="btn" id="bl-cancel">Cancel</button><button class="btn primary" id="bl-save">Save</button></div>', true);
  const fillSubs = () => { $('#bl-subs').innerHTML = subsFor($('#bl-sec').value).map((s) => '<option value="' + esc(s) + '">').join(''); };
  const preview = () => {
    const n = (id) => Number(String($(id).value).replace(/[^0-9.\-]/g, '')) || 0;
    const base = $('#bl-qty').value && $('#bl-rate').value ? n('#bl-qty') * n('#bl-rate') : n('#bl-amount');
    $('#bl-preview').textContent = base ? 'Line total: ' + rupees(Math.round(base * (1 + n('#bl-gst') / 100))) : '';
  };
  fillSubs(); preview();
  $('#bl-sec').onchange = fillSubs;
  ['#bl-qty', '#bl-rate', '#bl-amount', '#bl-gst'].forEach((id) => $(id).addEventListener('input', preview));
  $('#bl-cancel').onclick = closeModal;
  $('#bl-save').onclick = () => {
    const rec = { id: l.id, section: $('#bl-sec').value, sub: $('#bl-sub').value, item: $('#bl-item').value, qty: $('#bl-qty').value, unit: $('#bl-unit').value,
      rate: $('#bl-rate').value, amount: $('#bl-amount').value, gst: $('#bl-gst').value, status: $('#bl-status').value, basis: $('#bl-basis').value };
    if (!rec.item.trim()) { toast('Please name the item', true); return; }
    $('#bl-save').disabled = true;
    api('saveBudgetLine', rec).then((b) => { BUDGET = b; closeModal(); renderBudget(); toast('Saved'); }).catch(() => { $('#bl-save').disabled = false; });
  };
  if ($('#bl-del')) $('#bl-del').onclick = () => {
    if (!confirm('Delete this budget line?')) return;
    api('deleteBudgetLine', { id: l.id }).then((b) => { BUDGET = b; closeModal(); renderBudget(); toast('Deleted'); });
  };
}

function editFares() {
  const editable = can('Editor');
  const dis = editable ? '' : ' disabled';
  openModal('<h2>Fare assumptions</h2><p class="muted">Approximate return fares to Bengaluru for March 2027, by where the guest is based. Changing a figure updates every flight line.</p>' +
    '<table><thead><tr><th>Region</th><th class="n">Business (₹)</th><th class="n">Premium Economy (₹)</th></tr></thead><tbody>' +
    BUDGET.fares.map((f, i) => '<tr><td>' + esc(f.region) + '</td><td class="n"><input class="f-b" data-i="' + i + '" value="' + f.business + '"' + dis + ' style="width:120px;text-align:right"></td><td class="n"><input class="f-p" data-i="' + i + '" value="' + f.premium + '"' + dis + ' style="width:120px;text-align:right"></td></tr>').join('') +
    '</tbody></table>' +
    '<div class="form-grid"><div><label>Contingency (% of subtotal)</label><input id="f-cont" value="' + BUDGET.contingencyPct + '"' + dis + '></div></div>' +
    '<div class="form-actions"><button class="btn" id="f-cancel">' + (editable ? 'Cancel' : 'Close') + '</button>' + (editable ? '<button class="btn primary" id="f-save">Save</button>' : '') + '</div>');
  $('#f-cancel').onclick = closeModal;
  if (!editable) return;
  $('#f-save').onclick = () => {
    const fares = BUDGET.fares.map((f, i) => ({ region: f.region, business: $('.f-b[data-i="' + i + '"]').value, premium: $('.f-p[data-i="' + i + '"]').value }));
    $('#f-save').disabled = true;
    api('saveBudgetSettings', { fares: fares, contingencyPct: $('#f-cont').value }).then((b) => { BUDGET = b; closeModal(); renderBudget(); toast('Saved'); })
      .catch(() => { $('#f-save').disabled = false; });
  };
}

/* ------------------------------------------- question box (rules) -- */

function chatHtml(m, i) {
  return '<div class="b-pair"><div class="b-q-row"><button class="b-del" data-delq="' + i + '" title="Delete this question" aria-label="Delete this question">×</button>' +
    '<div class="b-msg q">' + esc(m.q) + '</div></div><div class="b-msg a">' + m.a + '</div></div>';
}

function askBudget(q) {
  q = String(q || '').trim();
  if (!q) return;
  budgetChat.push({ q: q, a: answerBudget(q) });
  renderBudget();
  const i = $('#b-q'); if (i) i.focus();
}

const REGION_WORDS = [
  ['North America', /\b(us|usa|america|american|united states|canada|north america)\b/],
  ['Europe & UK', /\b(europe|european|uk|britain|london|france|germany|eu)\b/],
  ['India (domestic)', /\b(domestic|india|indian|delhi|mumbai)\b/],
  ['Australia & NZ', /\b(australia|nz|new zealand)\b/],
  ['East Asia', /\b(east asia|japan|korea|taiwan|china|hong kong)\b/],
  ['Southeast Asia', /\b(south ?east asia|singapore|asean|thailand)\b/],
  ['South Asia', /\b(south asia|sri lanka|nepal|bangladesh)\b/],
  ['Middle East', /\b(middle east|gulf|dubai|uae)\b/],
  ['Africa', /\bafrica\b/],
  ['Location unknown', /\b(unknown|unclear|verify)\b/],
];
const TOPIC_WORDS = [
  [/\b(hotel|room|rooms|stay|accommodation|taj|lodging)\b/, (l) => l.section === 'Accommodation'],
  [/\b(flight|flights|airfare|air ?fare|fares?|tickets?|fly|flying|travel)\b/, (l) => l.section === 'Travel'],
  [/\b(food|meals?|lunch|dinner|catering|f&b|coffee|reception|beverage)\b/, (l) => /food|meal|reception|dinner/i.test(l.section + ' ' + l.sub + ' ' + l.item)],
  [/\b(venue|hall|halls|meeting rooms?)\b/, (l) => /venue|hall/i.test(l.section + ' ' + l.sub + ' ' + l.item)],
  [/\b(event management|agency|production|av|audio|stage|branding|signage|video|photo|streaming|manpower)\b/, (l) => l.section === 'Event management & production'],
  [/\b(gifts?|kits?|printing|stationery|interpretation)\b/, (l) => l.section === 'Programme & guest experience'],
  [/\b(design|website|media|pr|communications?|outreach)\b/, (l) => l.section === 'Communications & outreach'],
  [/\b(staff|volunteers?|insurance|permits?|admin)\b/, (l) => l.section === 'Staff & administration'],
  [/\b(visa|visas|protocol|transfers?|cars?|transport|airport)\b/, (l) => /visa|transfer|transport/i.test(l.sub + ' ' + l.item)],
];

function answerBudget(q) {
  const low = ' ' + q.toLowerCase().replace(/[^\w&\s?'-]/g, ' ') + ' ';
  const M = budgetModel();
  const both = (c, e) => '<strong>' + rupees(c) + '</strong> for confirmed guests' + (e !== c ? ', and up to <strong>' + rupees(e) + '</strong> if everyone invited comes' : '');
  const flights = BUDGET.flights;
  const region = (REGION_WORDS.find((r) => r[1].test(low)) || [])[0];
  const cls = /business/.test(low) ? 'Business' : /premium|economy/.test(low) ? 'Premium Economy' : '';
  const pick = (scen) => flights.filter((p) => (scen === 'expected' || p.confirmed) && (!region || p.region === region) && (!cls || p.cls === cls));
  const fsum = (arr) => arr.reduce((a, p) => a + p.fare, 0);
  const desc = (cls ? cls + ' ' : '') + 'flights' + (region ? ' from ' + region : '');

  if (/\b(help|what can i ask|examples?)\b/.test(low)) {
    return 'You can ask about totals, any section (flights, hotel, event management, food…), business vs premium economy, flights by region, who is flying, cost per guest, the biggest items, what is not costed yet, GST, contingency or the fare assumptions.';
  }
  if (/\b(not costed|missing|gaps?|pending|to be added|not yet|blank|empty|outstanding)\b/.test(low)) {
    const gaps = [];
    M.sections.forEach((s) => s.subs.forEach((sb) => { if (sb.empty) gaps.push(s.name + ' › ' + sb.name); }));
    return gaps.length ? gaps.length + ' sub-headings have no figure yet:<ul>' + gaps.map((g) => '<li>' + esc(g) + '</li>').join('') + '</ul>' : 'Every sub-heading has a figure.';
  }
  if (/\b(per (person|head|guest|participant|delegate|attendee|pax)|each guest|cost per)\b/.test(low)) {
    const g = BUDGET.guests;
    return 'Total budget per guest: <strong>' + rupees(M.total.confirmed / Math.max(1, g.confirmed)) + '</strong> across ' + g.confirmed + ' confirmed guests, or <strong>' + rupees(M.total.expected / Math.max(1, g.expected)) + '</strong> across ' + g.expected + ' if everyone invited comes. (Staff and walk-in attendees are not counted.)';
  }
  if (/\b(biggest|largest|top|most expensive|highest|main costs?|major)\b/.test(low)) {
    const top = M.lines.filter((l) => l.confirmed || l.expected).sort((a, b) => b.expected - a.expected).slice(0, 6);
    return top.length ? 'Largest items:<ol>' + top.map((l) => '<li>' + esc(l.section + ' › ' + l.item) + ': ' + both(l.confirmed, l.expected) + '</li>').join('') + '</ol>' : 'No costed items yet.';
  }
  if (/\bcontingency\b/.test(low)) return 'Contingency is ' + M.pct + '% of the subtotal: ' + both(M.cont.confirmed, M.cont.expected) + '.';
  if (/\b(gst|tax)\b/.test(low)) {
    const g = (s) => M.lines.filter((l) => l.kind === 'manual' && l.gst).reduce((a, l) => a + (l[s] - Math.round(l[s] / (1 + l.gst / 100))), 0);
    return 'GST included in typed-in lines: ' + both(g('confirmed'), g('expected')) + '. Flight fares are taken as all-in.';
  }
  if (/\b(assumptions?|fare table|rates? used|how (are|is|were) .*(calculated|worked out))\b/.test(low)) {
    return 'Return fares used (Business / Premium Economy):<ul>' + BUDGET.fares.map((f) => '<li>' + esc(f.region) + ': ' + rupees(f.business) + ' / ' + rupees(f.premium) + '</li>').join('') + '</ul>Change them under "Fare assumptions".';
  }
  if (/\b(who|which guests|names|list)\b/.test(low) && (cls || region || /\b(fly|flying|flights?|travel)\b/.test(low))) {
    const c = pick('confirmed'), e = pick('expected').filter((p) => !p.confirmed);
    const li = (arr) => arr.map((p) => esc(p.name) + ' (' + esc(p.location || 'location unknown') + ')').join('; ');
    return (c.length ? 'Confirmed, ' + desc + ' (' + c.length + '): ' + li(c) + '.' : 'No confirmed guests match ' + desc + '.') +
      (e.length ? '<br><br>Still to reply (' + e.length + '): ' + li(e) + '.' : '');
  }
  if (/\b(how many|number of|count)\b/.test(low) && (cls || region || /\b(flights?|guests?|people|fly)\b/.test(low))) {
    return pick('confirmed').length + ' confirmed guests need ' + desc + ' (' + pick('expected').length + ' if everyone invited comes).';
  }
  if (cls || region || /\b(by region|regions?|where from)\b/.test(low)) {
    if (/\b(by region|regions?|where from)\b/.test(low) && !region) {
      const regs = {};
      flights.forEach((p) => { const r = regs[p.region] = regs[p.region] || { c: 0, e: 0, nc: 0, ne: 0 }; r.e += p.fare; r.ne++; if (p.confirmed) { r.c += p.fare; r.nc++; } });
      return 'Flights by region:<ul>' + Object.entries(regs).sort((a, b) => b[1].e - a[1].e).map(([r, v]) => '<li>' + esc(r) + ': ' + v.nc + ' confirmed, ' + rupees(v.c) + ' (up to ' + v.ne + ' guests, ' + rupees(v.e) + ')</li>').join('') + '</ul>';
    }
    return desc.charAt(0).toUpperCase() + desc.slice(1) + ': ' + pick('confirmed').length + ' guests, ' + both(fsum(pick('confirmed')), fsum(pick('expected'))) + ' (' + pick('expected').length + ' guests).';
  }
  // A section or topic named in the question.
  const topic = TOPIC_WORDS.find((t) => t[0].test(low));
  if (topic) {
    const ls = M.lines.filter(topic[1]);
    const c = ls.reduce((a, l) => a + (l.confirmed || 0), 0), e = ls.reduce((a, l) => a + (l.expected || 0), 0);
    if (!c && !e) return 'Nothing has been costed for that yet.' + (/hotel|room|taj|accommodation/.test(low) ? ' The Taj contract still needs to be added.' : /agency|event management|production/.test(low) ? ' The event management estimate still needs to be added.' : '');
    return both(c, e) + '.<ul>' + ls.filter((l) => l.confirmed || l.expected).map((l) => '<li>' + esc(l.sub + ' › ' + l.item) + ': ' + rupees(l[budgetScenario]) + '</li>').join('') + '</ul>';
  }
  if (/\b(total|overall|whole|entire|grand|budget|how much|cost)\b/.test(low)) {
    return 'Total budget: ' + both(M.total.confirmed, M.total.expected) + ', including ' + M.pct + '% contingency.<ul>' +
      M.sections.filter((s) => s.confirmed || s.expected).map((s) => '<li>' + esc(s.name) + ': ' + rupees(s[budgetScenario]) + '</li>').join('') + '</ul>';
  }
  // Last resort: match words against item names.
  const words = low.split(/\s+/).filter((w) => w.length > 3);
  const hits = M.lines.filter((l) => words.some((w) => (l.item + ' ' + l.sub + ' ' + (l.basis || '')).toLowerCase().includes(w)));
  if (hits.length) return hits.map((l) => esc(l.section + ' › ' + l.item) + ': ' + both(l.confirmed, l.expected)).join('<br>');
  return 'I couldn\'t match that to the budget. Try asking about a section (flights, hotel, event management), "cost per guest", "biggest items" or "what is not costed yet".';
}
