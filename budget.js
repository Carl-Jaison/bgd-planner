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

// All lines, including flight lines built from the BGD Invitee Sheet and contingency.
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
      basis: 'Live from the BGD Invitee Sheet × fare assumption for ' + g.region, status: 'Estimate', group: g,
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
      '<div class="b-chips">' + ['Total budget', 'Hotel', 'Shobiz', 'Flights by region', 'Who is flying business?', 'Cost per guest', 'What is not costed yet?', 'Biggest items'].map((c) => '<button class="chip" data-ask="' + esc(c) + '">' + esc(c) + '</button>').join('') + '</div>' +
    '</div>' +

    '<div class="card"><div class="b-tools">' +
      (editable ? '<button class="btn small primary" id="b-add">Add line</button><button class="btn small" id="b-fares">Fare assumptions &amp; contingency</button>' : '<button class="btn small" id="b-fares">Fare assumptions</button>') +
      '<span class="grow"></span><button class="btn small" id="b-reload">Refresh</button></div>' +
      '<table class="b-table"><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Rate</th><th class="n"></th><th class="n">Amount (' + esc(SCEN_LABEL[S].toLowerCase()) + ')</th><th class="n">Share</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
    '<p class="note">Flights are worked out live from the BGD Invitee Sheet: Business class for guests offered it (from the Airfare column or notes), Premium Economy for everyone else, at the return fare for the region they are based in. <strong>Confirmed guests</strong> counts only those who said Yes; <strong>Everyone invited</strong> adds those still to reply (an upper limit). Other lines are typed in and are the same in both views.</p>';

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
    '</tbody></table><p class="note">To change a fare, use "Fare assumptions". To change who is counted, update the BGD Invitee Sheet (RSVP, location, airfare offered or notes) and refresh.</p>');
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

/* How a question is answered, in order:
 *   1. Questions about something other than costs (greetings, payments, sponsorship).
 *   2. Fixed questions: not costed yet, per guest/day, biggest items, contingency, GST, fare assumptions.
 *   3. Named items: words like "LED", "ballroom", "cocktail" are looked up in line names.
 *   4. Flights: class, region, who is flying, how many.
 *   5. A vendor (Taj, Shobiz) or a whole section (hotel, food, travel…).
 *   6. The overall total.
 * Each answer starts by saying what it matched, so a wrong match is easy to spot. */

const REGION_WORDS = [
  ['North America', /\b(usa|u s a?|america|american|united states|canada|canadian|north america)\b|\b(from|in|the) us\b/],
  ['Europe & UK', /\b(europe|european|uk|britain|british|london|france|germany|eu)\b/],
  ['India (domestic)', /\b(domestic|within india|from india|in india|indian cities|delhi|mumbai|kolkata|chennai|hyderabad)\b/],
  ['Australia & NZ', /\b(australia|nz|new zealand)\b/],
  ['East Asia', /\b(east asia|japan|korea|taiwan|china|hong kong)\b/],
  ['Southeast Asia', /\b(south ?east asia|singapore|asean|thailand)\b/],
  ['South Asia', /\b(south asia|sri lanka|nepal|bangladesh)\b/],
  ['Middle East', /\b(middle east|gulf|dubai|uae)\b/],
  ['Africa', /\bafrica\b/],
  ['Location unknown', /\b(unknown location|location unknown|no location)\b/],
];

// Whole sections or groups of sub-headings. Checked in this order.
const BUDGET_TOPICS = [
  { name: 'Venue & meeting rooms', re: /\b(venue|halls?|meeting rooms?|breakout|break-out|ballrooms? hire)\b/, test: (l) => l.sub === 'Hall & meeting rooms' },
  { name: 'Food & drink', re: /\b(food|meals?|lunch|dinners?|breakfast|catering|f&b|f b|coffee|tea|reception|beverages?|drinks?|liquor)\b/, test: (l) => l.sub === 'Meals & coffee breaks' || l.sub === 'Receptions & dinners' },
  { name: 'Accommodation', re: /\b(hotels?|rooms?|room nights?|stay|accommodation|lodging|nights?)\b/, test: (l) => l.section === 'Accommodation' },
  { name: 'Airport transfers & local transport', re: /\b(transfers?|cars?|cabs?|taxis?|pick ?ups?|local transport)\b/, test: (l) => l.sub === 'Airport transfers & local transport' },
  { name: 'Travel', re: /\btravel\b/, test: (l) => l.section === 'Travel' },
  { name: 'Event management & production', re: /\b(event management|production)\b/, test: (l) => l.section === 'Event management & production' },
  { name: 'Programme & guest experience', re: /\b(programme|program|guest experience)\b/, test: (l) => l.section === 'Programme & guest experience' },
  { name: 'Communications & outreach', re: /\b(communications?|outreach|media|pr|website|digital)\b/, test: (l) => l.section === 'Communications & outreach' },
  { name: 'Staff & administration', re: /\b(admin|administration|insurance|permits?)\b/, test: (l) => l.section === 'Staff & administration' },
];
const BUDGET_VENDORS = [
  { name: 'Shobiz (event management agency)', re: /\b(shobiz|agency|event (management )?(company|firm|agency|vendor)|event manager)\b/, test: (l) => /shobiz/i.test(l.basis + ' ' + l.item) },
  { name: 'Taj Bangalore', re: /\btaj\b/, test: (l) => /\btaj\b/i.test(l.basis + ' ' + l.item) },
];

// Words that carry no meaning for finding a line.
const Q_STOP = new Set(('a about all am an and any are as at be been budget budgeted by can could cost costs costing current currently did do does doing ' +
  'estimate estimated event expense expenses for from get give going has have how i if in into is it item items its just line lines me ' +
  'much my need needed of on or our out over overall paying pay price priced please show spend spending spent so tell than that the their them ' +
  'there these they this those to total us want was we were what whats which who will with would you your amount charge charges charging ' +
  'rs inr rupees lakh lakhs crore crores many number fee fees').split(' '));
// Words handled by the flight and topic rules, so they don't count as naming an item.
const Q_GENERIC = new Set(('flight flights fare fares airfare airfares fly flying ticket tickets business premium economy class ' +
  'hotel hotels room rooms night nights stay accommodation food meal meals lunch dinner dinners breakfast catering coffee tea drink drinks beverage ' +
  'venue hall halls meeting breakout travel transfer transfers car cars cab taxi transport guest guests people person delegate delegates ' +
  'taj shobiz agency management company production programme program section sub heading').split(' '));

function stemWord(w) {
  w = w.replace(/'s$/, '');
  if (w.length > 4 && /ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (w.length > 3 && /s$/.test(w) && !/ss$/.test(w)) return w.slice(0, -1);
  return w;
}
function qWords(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9&]+/g, ' ').split(' ').filter(Boolean).map(stemWord);
}
// Does a query word match a word in the text? "photo" matches "photography".
function wordHit(t, words) {
  return words.some((w) => w === t || (t.length >= 4 && w.startsWith(t)));
}

function answerBudget(q) {
  const raw = String(q || '').trim();
  const low = ' ' + raw.toLowerCase().replace(/[’`]/g, "'").replace(/[^a-z0-9&'\s.-]/g, ' ').replace(/\./g, ' ') + ' ';
  const M = budgetModel();
  const S = budgetScenario || 'confirmed';
  const G = BUDGET.guests;
  const both = (c, e) => '<strong>' + rupees(c) + '</strong> for confirmed guests' + (e !== c ? ', and up to <strong>' + rupees(e) + '</strong> if everyone invited comes' : '');
  const matched = (what) => '<span class="muted small">Matched: ' + esc(what) + '</span><br>';
  const lineTxt = (l) => {
    const q2 = l.kind === 'flight' ? (S === 'confirmed' ? l.nConf : l.nExp) : l.qty;
    const calc = q2 !== '' && q2 != null && l.rate !== '' && l.rate != null ? ' (' + inr.format(q2) + ' ' + esc(l.unit || '') + ' × ' + rupees(l.rate) + (l.gst ? ' + ' + esc(l.gst) + '% GST' : '') + ')' : (l.gst ? ' (incl. ' + esc(l.gst) + '% GST)' : '');
    return esc(l.item) + ': ' + rupees(l[S]) + calc;
  };
  const listLines = (ls, max) => '<ul>' + ls.slice(0, max || 12).map((l) => '<li>' + lineTxt(l) + '</li>').join('') + (ls.length > (max || 12) ? '<li>…and ' + (ls.length - (max || 12)) + ' more</li>' : '') + '</ul>';
  const sumOf = (ls, s) => ls.reduce((a, l) => a + (l[s] || 0), 0);
  const costed = M.lines.filter((l) => l.confirmed || l.expected);

  // 1. Not about costs.
  if (/^\s*(hi|hello|hey|thanks|thank you|ok|okay)\b/.test(low) || /\b(help|what can i ask|examples?)\b/.test(low)) {
    return 'Ask about any cost in the budget, for example: "total budget", "hotel", "food", "LED walls", "photography", "Shobiz", "business class flights", "who is flying from Europe", "cost per guest", "biggest items", "what is not costed yet", "total without GST".';
  }
  if (/\b(paid|payments?|instal+ments?|tranches?|deposit|advance|invoices?|due date|when (is|are|do|does) .* (due|pay))\b/.test(low)) {
    return 'Payments aren\'t tracked in the budget yet; it only holds costs. A payments tracker for vendor instalments and sponsorship is planned. Line notes (click ▸) say which contract or quote each figure comes from.';
  }
  if (/\b(sponsors?|sponsorship|donors?|donations?|funding|funds raised|raised|income|revenue)\b/.test(low)) {
    return 'The budget only covers costs. Sponsorship and donor money is on the <strong>Donors &amp; Sponsors</strong> tab.';
  }

  // 2. Fixed questions.
  if (/\b(not costed|uncosted|no figure|missing|gaps?|not yet costed|still to (be )?cost|left to cost|what's left|blank)\b/.test(low)) {
    const gaps = [];
    M.sections.forEach((s) => s.subs.forEach((sb) => { if (sb.empty) gaps.push(s.name + ' › ' + sb.name); }));
    return matched('sub-headings with no figure') + (gaps.length ? gaps.length + ' sub-headings have no figure yet:<ul>' + gaps.map((g) => '<li>' + esc(g) + '</li>').join('') + '</ul>' : 'Every sub-heading has a figure.');
  }
  if (/\bper (person|head|guest|participant|delegate|attendee|pax|capita)\b|\beach (guest|person)\b/.test(low)) {
    return matched('total ÷ guests') + 'Total budget per guest: <strong>' + rupees(M.total.confirmed / Math.max(1, G.confirmed)) + '</strong> across ' + G.confirmed + ' confirmed guests, or <strong>' + rupees(M.total.expected / Math.max(1, G.expected)) + '</strong> across ' + G.expected + ' if everyone invited so far comes. Staff and other attendees are not counted.';
  }
  if (/\bper day\b|\ba day\b|\bdaily\b/.test(low)) {
    return matched('total ÷ 3 event days (15–17 March)') + 'About <strong>' + rupees(M.total.confirmed / 3) + '</strong> per day for confirmed guests (' + rupees(M.total.expected / 3) + ' if everyone invited comes).';
  }
  if (/\b(biggest|largest|top|most expensive|highest|costliest|major)\b/.test(low)) {
    const top = costed.slice().sort((a, b) => b[S] - a[S]).slice(0, 8);
    return matched('largest lines (' + SCEN_LABEL[S].toLowerCase() + ')') + (top.length ? '<ol>' + top.map((l) => '<li>' + esc(l.section) + ' › ' + lineTxt(l) + '</li>').join('') + '</ol>' : 'No costed items yet.');
  }
  if (/\bcontingency\b/.test(low)) return matched('contingency') + 'Contingency is ' + M.pct + '% of the subtotal: ' + both(M.cont.confirmed, M.cont.expected) + '.';
  if (/\b(gst|tax|taxes)\b/.test(low)) {
    const g = (s) => M.lines.filter((l) => l.kind === 'manual' && l.gst).reduce((a, l) => a + (l[s] - Math.round(l[s] / (1 + l.gst / 100))), 0);
    if (/\b(without|excluding|excl|before|ex|pre|minus|less)\b/.test(low)) {
      return matched('total without GST') + 'Total without GST: ' + both(M.total.confirmed - g('confirmed'), M.total.expected - g('expected')) + ' (contingency included). GST in the typed-in lines is ' + rupees(g(S)) + '; flight fares are taken as all-in.';
    }
    return matched('GST') + 'GST in the typed-in lines: ' + both(g('confirmed'), g('expected')) + '. Flight fares are taken as all-in.';
  }
  if (/\b(assumptions?|fare table|rates? used|how (are|is|were|was) .*(calculated|worked out|estimated))\b/.test(low)) {
    return matched('fare assumptions') + 'Flights are worked out from the BGD Invitee Sheet: Business for guests offered it, Premium Economy for everyone else, at a return fare for the region they are based in:<ul>' + BUDGET.fares.map((f) => '<li>' + esc(f.region) + ': ' + rupees(f.business) + ' / ' + rupees(f.premium) + '</li>').join('') + '</ul>Change them under "Fare assumptions".';
  }
  if (/\bhow many (people|guests|attendees|participants|delegates|speakers)\b/.test(low) && !/\b(flights?|fly|flying|business|premium|economy|tickets?)\b/.test(low)) {
    return matched('guest counts') + '<strong>' + G.confirmed + '</strong> guests have confirmed and <strong>' + G.expected + '</strong> have been invited and not declined. The event is planned for 300–350 people in all.';
  }

  // 3. Named items: words that aren't generic, looked up in line and sub-heading names.
  const rawWords = low.replace(/[^a-z0-9&]+/g, ' ').split(' ').filter((w) => w.length > 1 && !Q_STOP.has(w) && !/^\d+$/.test(w));
  const tokens = rawWords.map(stemWord);
  const specific = tokens.filter((t) => !Q_GENERIC.has(t));
  const said = rawWords.filter((w) => !Q_GENERIC.has(stemWord(w))).join(' ');
  if (specific.length) {
    const scored = M.lines.filter((l) => l.kind === 'manual').map((l) => {
      // A word in the item name counts double; words that only name the topic break ties.
      const iw = qWords(l.item), sw = qWords(l.sub);
      const n = specific.reduce((a, t) => a + (wordHit(t, iw) ? 2 : wordHit(t, sw) ? 1 : 0), 0);
      return { l: l, n: n ? n + tokens.filter((t) => Q_GENERIC.has(t) && wordHit(t, iw)).length / 10 : 0 };
    }).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || b.l[S] - a.l[S]);
    const emptySubs = [];
    M.sections.forEach((s) => s.subs.forEach((sb) => { if (sb.empty && specific.some((t) => wordHit(t, qWords(sb.name)))) emptySubs.push(s.name + ' › ' + sb.name); }));
    if (scored.length) {
      const best = scored[0].n;
      const main = scored.filter((x) => x.n === best).map((x) => x.l);
      const also = scored.filter((x) => x.n < best).map((x) => x.l);
      return matched('lines mentioning “' + said + '”') +
        (main.length > 1 ? main.length + ' lines, together ' : '') + both(sumOf(main, 'confirmed'), sumOf(main, 'expected')) + listLines(main) +
        (also.length ? 'Also related:' + listLines(also, 6) : '') +
        (emptySubs.length ? 'Not costed yet: ' + emptySubs.map(esc).join(', ') + '.' : '');
    }
    if (emptySubs.length) return matched('sub-heading') + esc(emptySubs.join(', ')) + (emptySubs.length > 1 ? ' have' : ' has') + ' no figure yet.' + notesMention(M, specific);
    const inNotes = notesMention(M, specific);
    if (inNotes) return matched('line notes mentioning “' + said + '”') + 'No line is named that, but it is mentioned in these notes:' + inNotes;
  }

  // 4. Flights.
  const regionHit = REGION_WORDS.find((r) => r[1].test(low));
  const region = regionHit ? regionHit[0] : '';
  const wantsB = /\bbusiness\b/.test(low), wantsP = /\b(premium|economy)\b/.test(low);
  const cls = wantsB && !wantsP ? 'Business' : wantsP && !wantsB ? 'Premium Economy' : '';
  const flightQ = wantsB || wantsP || !!region || /\b(flights?|airfares?|fares?|fly|flying|flown|air tickets?|tickets?|airlines?)\b/.test(low);
  if (flightQ) {
    const flights = BUDGET.flights;
    const pick = (scen, c) => flights.filter((p) => (scen === 'expected' || p.confirmed) && (!region || p.region === region) && (!(c || cls) || p.cls === (c || cls)));
    const fsum = (arr) => arr.reduce((a, p) => a + p.fare, 0);
    const desc = (c) => ((c || cls) ? (c || cls) + ' ' : '') + 'flights' + (region ? ' from ' + region : '');
    if (/\b(who|which guests|names?|list)\b/.test(low)) {
      const c = pick('confirmed'), e = pick('expected').filter((p) => !p.confirmed);
      const li = (arr) => arr.map((p) => esc(p.name) + ' (' + esc(p.location || 'location unknown') + (cls ? '' : ', ' + p.cls) + ')').join('; ');
      return matched(desc()) + (c.length ? 'Confirmed (' + c.length + '): ' + li(c) + '.' : 'No confirmed guests match.') + (e.length ? '<br><br>Still to reply (' + e.length + '): ' + li(e) + '.' : '');
    }
    if (/\b(how many|number of|count)\b/.test(low)) {
      return matched(desc()) + '<strong>' + pick('confirmed').length + '</strong> confirmed guests need ' + desc() + ' (' + pick('expected').length + ' if everyone invited comes).';
    }
    if (/\b(by region|regions?|where from|breakdown|split)\b/.test(low) && !region) {
      const regs = {};
      flights.filter((p) => !cls || p.cls === cls).forEach((p) => { const r = regs[p.region] = regs[p.region] || { c: 0, e: 0, nc: 0, ne: 0 }; r.e += p.fare; r.ne++; if (p.confirmed) { r.c += p.fare; r.nc++; } });
      return matched(desc() + ' by region') + '<ul>' + Object.entries(regs).sort((a, b) => b[1].e - a[1].e).map(([r, v]) => '<li>' + esc(r) + ': ' + v.nc + ' confirmed, ' + rupees(v.c) + ' (up to ' + v.ne + ' guests, ' + rupees(v.e) + ')</li>').join('') + '</ul>';
    }
    if (wantsB && wantsP) {
      return matched('Business vs Premium Economy' + (region ? ' from ' + region : '')) + '<ul>' + ['Business', 'Premium Economy'].map((c) => '<li>' + c + ': ' + pick('confirmed', c).length + ' confirmed guests, ' + both(fsum(pick('confirmed', c)), fsum(pick('expected', c))) + ' (' + pick('expected', c).length + ' guests)</li>').join('') + '</ul>';
    }
    return matched(desc()) + pick('confirmed').length + ' confirmed guests: ' + both(fsum(pick('confirmed')), fsum(pick('expected'))) + ' (' + pick('expected').length + ' guests).' + (cls || region ? '' : ' Fares are return tickets; see "Fare assumptions".');
  }

  // 5. A vendor or a section.
  // "Taj rooms" means the Taj lines in Accommodation; "event management agency" means all of Shobiz.
  const vendor = BUDGET_VENDORS.find((t) => t.re.test(low));
  const topic = BUDGET_TOPICS.find((t) => t.re.test(low));
  const group = vendor && topic && topic.name !== 'Event management & production'
    ? { name: vendor.name + ' — ' + topic.name, test: (l) => vendor.test(l) && topic.test(l) }
    : vendor || topic;
  if (group) {
    const ls = costed.filter(group.test);
    if (!ls.length) return matched(group.name) + 'Nothing has been costed for that yet.';
    return matched(group.name) + both(sumOf(ls, 'confirmed'), sumOf(ls, 'expected')) + listLines(ls.slice().sort((a, b) => b[S] - a[S]));
  }

  // 6. The overall total, with a yes/no if the question names an amount.
  const amtQ = low.match(/(\d+(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|l)\b/);
  if (amtQ) {
    const limit = parseFloat(amtQ[1]) * (/^c/.test(amtQ[2]) ? 1e7 : 1e5);
    const t = M.total[S];
    return matched('total vs ' + rupees(limit)) + 'The total is ' + rupees(t) + ' for ' + SCEN_LABEL[S].toLowerCase() + ', which is <strong>' + rupees(Math.abs(t - limit)) + (t > limit ? ' over' : ' under') + '</strong> ' + rupees(limit) + '.';
  }
  if (/\b(total|overall|whole|entire|grand|budget|how much|cost|sum|spend)\b/.test(low)) {
    return matched('total budget') + 'Total budget: ' + both(M.total.confirmed, M.total.expected) + ', including ' + M.pct + '% contingency.<ul>' +
      M.sections.filter((s) => s.confirmed || s.expected).map((s) => '<li>' + esc(s.name) + ': ' + rupees(s[S]) + '</li>').join('') + '</ul>';
  }
  return 'I couldn\'t match that to anything in the budget. Try naming an item ("LED walls", "cocktail dinner"), a section ("hotel", "food", "travel"), a vendor ("Taj", "Shobiz"), or ask "what is not costed yet?".';
}

// Lines whose notes mention the words, e.g. items a quote lists as not included.
function notesMention(M, words) {
  const ls = M.lines.filter((l) => l.kind === 'manual' && l.basis && words.every((t) => wordHit(t, qWords(l.basis))));
  return ls.length ? '<ul>' + ls.slice(0, 5).map((l) => '<li><strong>' + esc(l.item) + '</strong>: “' + esc(l.basis) + '”</li>').join('') + '</ul>' : '';
}
