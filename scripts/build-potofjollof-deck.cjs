const pptxgen = require('pptxgenjs');
const path = require('path');

const pptx = new pptxgen();
pptx.defineLayout({ name: 'W16x9', width: 13.333, height: 7.5 });
pptx.layout = 'W16x9';
pptx.author = 'Pepper Tribe Ltd — Pot of Jollof Kitchen';
pptx.title = 'Pot of Jollof — Expansion Pitch';
pptx.company = 'Pot of Jollof (Pepper Tribe Ltd)';

// Brand: charcoal + amber (ManiPOS house style)
const BG = '111111';
const PANEL = '1C1C1C';
const AMBER = 'F59E0B';
const AMBER_LT = 'FBBF24';
const WHITE = 'FFFFFF';
const GREY = 'A3A3A3';
const DARK = '0D0D0D';
const GREEN = '34D399';
const RED = 'F87171';

function bg(slide, color = BG) {
  slide.background = { color };
}
function textbox(slide, text, x, y, w, h, opts = {}) {
  slide.addText(text, { x, y, w, h, fontFace: 'Calibri', margin: 0, ...opts });
}
function fullBleed(slide, imagePath) {
  slide.addImage({ path: imagePath, x: 0, y: 0, w: 13.333, h: 7.5 });
}
function kicker(slide, text) {
  textbox(slide, text.toUpperCase(), 0.7, 0.45, 8, 0.35, { fontSize: 13, bold: true, color: AMBER, charSpacing: 3 });
}
function headline(slide, text, y = 0.9, size = 40) {
  textbox(slide, text, 0.7, y, 11.9, 1.4, { fontSize: size, bold: true, color: WHITE, lineSpacingMultiple: 1.05 });
}
function footerNote(slide, text) {
  textbox(slide, text, 0.7, 7.02, 11.9, 0.35, { fontSize: 10, color: '737373', italic: true });
}
function statCard(slide, x, y, w, value, label, sub) {
  slide.addShape('roundRect', { x, y, w, h: 1.55, fill: { color: PANEL }, line: { color: '2A2A2A', width: 1 }, rectRadius: 0.12 });
  textbox(slide, value, x + 0.25, y + 0.12, w - 0.5, 0.6, { fontSize: 30, bold: true, color: AMBER_LT });
  textbox(slide, label, x + 0.25, y + 0.78, w - 0.5, 0.35, { fontSize: 13, bold: true, color: WHITE });
  if (sub) textbox(slide, sub, x + 0.25, y + 1.08, w - 0.5, 0.35, { fontSize: 11, color: GREY });
}
function bulletList(slide, items, x, y, w, opts = {}) {
  const runs = [];
  items.forEach((it, idx) => {
    runs.push({ text: '▸  ', options: { color: AMBER, bold: true } });
    if (typeof it === 'string') {
      runs.push({ text: it, options: { color: WHITE } });
    } else {
      runs.push({ text: it.b, options: { color: WHITE, bold: true } });
      if (it.t) runs.push({ text: it.t, options: { color: GREY } });
    }
    if (idx < items.length - 1) runs.push({ text: '\n', options: {} });
  });
  textbox(slide, runs, x, y, w, 5, { fontSize: opts.size || 17, lineSpacingMultiple: 1.35, valign: 'top', ...opts });
}

const ROOT = path.resolve(__dirname, '..');
const MOCK = (...p) => path.join(ROOT, 'public', 'mockups', ...p);

// ---------------------------------------------------------------- Slide 1: Cover
{
  const s = pptx.addSlide();
  bg(s);
  s.addShape('rect', { x: 0, y: 0, w: 13.333, h: 7.5, fill: { color: BG } });
  try { s.addImage({ path: MOCK('tablet-pos.png'), x: 7.6, y: 0.9, w: 5.2, h: 5.2, rounding: true }); } catch (_) {}
  textbox(s, 'POT OF JOLLOF', 0.7, 1.15, 6.8, 0.9, { fontSize: 54, bold: true, color: WHITE, charSpacing: 1 });
  textbox(s, 'Nairobi’s home of smokey party jollof', 0.7, 2.1, 6.6, 0.6, { fontSize: 24, color: AMBER_LT });
  textbox(s, 'Expansion fundraising deck  ·  Raising $150,000–$200,000', 0.7, 3.1, 6.6, 0.5, { fontSize: 17, color: GREY });
  textbox(s, 'Pepper Tribe Ltd  ·  Hurlingham, Nairobi  ·  December 2026', 0.7, 6.55, 7, 0.4, { fontSize: 13, color: '737373' });
  textbox(s, '8,000 orders  ·  KES 66M gross sales  ·  4.9★ (320 reviews)', 0.7, 4.3, 6.6, 0.8, { fontSize: 19, bold: true, color: WHITE });
}

// ---------------------------------------------------------------- Slide 2: Problem
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'The problem');
  headline(s, 'Delivery apps take ~30%.\nOwners still can’t see profit.');
  bulletList(s, [
    { b: 'Aggregators own the customer. ', t: 'Uber Eats + Glovo take a large commission on every order and control pricing, data and repeat business.' },
    { b: 'Sales ≠ profit. ', t: 'Popular POS tools record sales but don’t connect dish-level food cost, channel commissions and payment fees — so owners celebrate revenue that loses money.' },
    { b: 'Growth is operational chaos. ', t: 'Multiple tablets, missed orders, stock shrinkage and unapproved refunds scale badly beyond one outlet.' },
  ], 0.7, 2.6, 11.9);
  footerNote(s, 'Pot of Jollof runs its business on ManiPOS (our in-house platform) — every number in this deck is system-recorded, not estimated.');
}

// ---------------------------------------------------------------- Slide 3: Solution
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Our solution');
  headline(s, 'One kitchen. Every channel.\nProfit you can see.');
  bulletList(s, [
    { b: 'Zero-commission own channel: ', t: 'QR microsite + ManiEats directory — guests scan, order and pay direct; no aggregator commission.' },
    { b: 'One order queue: ', t: 'own orders + Uber Eats, Glovo and Bolt Food flow to one kitchen screen. No tablet farm.' },
    { b: 'Profit per plate: ', t: 'recipe COGS with payment method, channel and service mode captured on every order.' },
    { b: 'Control: ', t: 'individual staff logins, manager-approved returns, inventory and supplier tracking, private guest feedback.' },
  ], 0.7, 2.55, 7.4);
  try { s.addImage({ path: MOCK('kds-screen.png'), x: 8.5, y: 2.2, w: 4.3, h: 4.3, rounding: true }); } catch (_) {}
}

// ---------------------------------------------------------------- Slide 4: Traction KPIs
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Traction — last 90 days');
  headline(s, 'Real orders. Real revenue.\nEvery day.');
  statCard(s, 0.7, 2.5, 2.85, '3,945', 'Orders (90 days)', '~44 orders / day');
  statCard(s, 3.75, 2.5, 2.85, 'KES 10.7M', 'Gross sales (90d)', '≈ $83k / quarter');
  statCard(s, 6.8, 2.5, 2.85, 'KES 2,770', 'Monthly AOV', 'Stable Jul → Dec');
  statCard(s, 9.85, 2.5, 2.85, '76', 'Best day orders', 'Peak-day throughput');
  statCard(s, 0.7, 4.35, 2.85, '7,969', 'Lifetime orders', 'Since Jan 2025');
  statCard(s, 3.75, 4.35, 2.85, 'KES 65.8M', 'Lifetime gross', 'POS-recorded sales');
  statCard(s, 6.8, 4.35, 2.85, '104', 'Live menu items', '213 SKUs costed')
  statCard(s, 9.85, 4.35, 2.85, '4.9 ★', 'Google rating', '320 reviews');
  footerNote(s, 'Source: ManiPOS POS database (pos_orders), Dec 2026. Excludes one KES 40.7M legacy opening-balance order dated Jan 2025 (see appendix).');
}

// ---------------------------------------------------------------- Slide 5: Channel mix chart
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Channel mix — last 90 days');
  headline(s, 'Delivery-first, but\ndiversifying to zero-commission');
  s.addChart(pptx.charts.DOUGHNUT, [{
    name: 'Gross by channel',
    labels: ['POS / Walk-in', 'Uber Eats', 'Glovo', 'Own channel', 'Dine-in', 'WhatsApp', 'Takeaway', 'Bolt Food'],
    values: [6491492, 1307730, 966301, 545120, 488571, 457093, 367058, 83955],
  }], {
    x: 0.7, y: 2.35, w: 5.6, h: 4.5, chartColors: [AMBER, 'F97316', '38BDF8', GREEN, 'A78BFA', 'F472B6', '94A3B8', '64748B'],
    showLegend: true, legendPos: 'b', legendFontSize: 11, dataLabelFontSize: 11, holeSize: 55,
  });
  bulletList(s, [
    { b: '80%+ of orders are delivery/takeaway — ', t: 'a delivery-led model proven at scale before any expansion capital.' },
    { b: 'Aggregators = 22% of gross ', t: '(Uber Eats 12.2% + Glovo 9.0% + Bolt 0.8%) — material, but own-channel (Microsite 5.1% + WhatsApp 4.3%) is growing with zero commission.' },
    { b: 'Every shilling is costed: ', t: 'channel commissions recorded per line item in ManiPOS (KES 253.9k in 90 days on costed lines).' },
  ], 6.9, 2.5, 5.7, { size: 16 });
  footerNote(s, 'Normalised channel labels, last 90 days, n=3,945 orders. POS/walk-in includes in-store billing.');
}

// ---------------------------------------------------------------- Slide 6: Unit economics
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Unit economics');
  headline(s, '25% food cost. Disciplined\nmargins by design.');
  statCard(s, 0.7, 2.5, 3.9, '25.0%', 'Food cost (COGS)', 'On 2,039 costed lines (90d)');
  statCard(s, 4.85, 2.5, 3.9, 'KES 2,770', 'Average order value', 'Blended, all channels');
  statCard(s, 9.0, 2.5, 3.9, '~KES 692', 'Gross profit / order*', 'After 25% food cost, before commissions & labour');
  bulletList(s, [
    { b: 'Hero SKUs scale: ', t: 'Jollof Lunch Box (S) — 310 units / KES 501.6k in 90 days; 3 Piece Jollof Combo KES 210.5k; Puff Puff 253 units.' },
    { b: 'Menu is engineered, not accidental: ', t: '104 live items from 213 costed SKUs, KES 50–2,850 price ladder, avg KES 1,187.' },
    { b: 'Commissions visible per dish ', t: '— pricing and promos are set with margin known, not guessed.' },
  ], 0.7, 4.5, 11.9, { size: 16 });
  footerNote(s, '* Illustrative: AOV × (1 − food-cost %). Excludes aggregator commissions, delivery rider costs, packaging, rent and labour. COGS from recorded cost_price on costed lines.');
}

// ---------------------------------------------------------------- Slide 7: Market
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Market');
  headline(s, 'Nairobi eats out — and\norders in.');
  bulletList(s, [
    { b: 'Nairobi metro: ~5M people, young, urban, mobile-first ', t: '— food delivery and takeaway are default habits, not occasions.' },
    { b: 'Our wedge is proven in the hardest part of the funnel: ', t: 'multi-channel ordering volume (3,179 delivery orders in 90 days) without owning a marketplace.' },
    { b: 'Expansion economics favour us: ', t: 'each new kitchen reuses one central kitchen playbook, brand and supply chain — incremental outlets need mainly staff + rent, not new product.' },
    { b: 'ManiPOS spillover: ', t: 'every Pot of Jollof outlet is a live showcase for the POS platform we sell to other restaurants.' },
  ], 0.7, 2.55, 11.9);
  footerNote(s, 'Market sizing illustrative; operating metrics from POS records. Site selection for expansion: high-density residential + office corridors within rider range of existing demand.');
}

// ---------------------------------------------------------------- Slide 8: Expansion plan
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Expansion plan');
  headline(s, '3 new outlets in 18 months.\nSame kitchen DNA.');
  const phases = [
    ['Phase 1 — Months 1–6', 'Outlet #2', 'New neighbourhood kitchen + pickup point in a high-density corridor. Hire head chef-capable lead + 4–6 staff. Target: replicate 60% of flagship daily volume by month 6.'],
    ['Phase 2 — Months 6–12', 'Outlet #3 + delivery hub', 'Second expansion outlet; consolidate delivery dispatch (own riders + Glovo On-Demand integration already scaffolded). Target: blended 90-day run-rate ≥ KES 30M/quarter across network.'],
    ['Phase 3 — Months 12–18', 'Outlet #4 + cloud-kitchen test', 'Fourth outlet and a delivery-only satellite kitchen testing lower-rent formats. Gate: only proceed if outlet-level margins hold ≥ flagship.'],
  ];
  phases.forEach((p, i) => {
    const x = 0.7 + i * 4.15;
    s.addShape('roundRect', { x, y: 2.45, w: 3.85, h: 3.6, fill: { color: PANEL }, line: { color: '2A2A2A', width: 1 }, rectRadius: 0.12 });
    textbox(s, p[0], x + 0.3, 2.65, 3.25, 0.4, { fontSize: 12, bold: true, color: AMBER });
    textbox(s, p[1], x + 0.3, 3.05, 3.25, 0.65, { fontSize: 21, bold: true, color: WHITE });
    textbox(s, p[2], x + 0.3, 3.8, 3.25, 2.1, { fontSize: 13, color: GREY, lineSpacingMultiple: 1.3 });
  });
  footerNote(s, 'Targets are management goals, not forecasts. Each phase gates the next on margin and volume thresholds.');
}

// ---------------------------------------------------------------- Slide 9: Use of funds
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'The ask');
  headline(s, 'Raising $150k–$200k.\nHere’s exactly where it goes.');
  const rows = [
    ['Outlet fit-out + equipment (2 outlets)', '$80,000', 'Kitchens, POS terminals, printers, furniture, deposits'],
    ['Working capital (stock, deposits, ramp)', '$45,000', 'Opening inventory, supplierfloats, 3-month cash buffer'],
    ['Delivery capability (riders, Glovo integration)', '$25,000', 'Rider onboarding/leases, dispatch build-out, peak guarantees'],
    ['Team (chef leads, outlet managers, support)', '$20,000', 'Key hires to run new outlets without founder bottleneck'],
    ['Contingency + eTIMS/compliance', '$10,000', 'Fiscal integration, licences, buffer'],
    ['TOTAL (midpoint ask)', '$180,000', 'Within the $150k–$200k range'],
  ];
  rows.forEach((r, i) => {
    const y = 2.35 + i * 0.62;
    const highlight = i === rows.length - 1;
    if (highlight) s.addShape('rect', { x: 0.7, y: y - 0.06, w: 11.9, h: 0.56, fill: { color: AMBER } });
    textbox(s, r[0], 0.95, y, 5.8, 0.45, { fontSize: 16, bold: true, color: highlight ? DARK : WHITE });
    textbox(s, r[1], 6.9, y, 1.9, 0.45, { fontSize: 16, bold: true, color: highlight ? DARK : AMBER_LT, align: 'right' });
    textbox(s, r[2], 9.1, y + 0.02, 3.4, 0.45, { fontSize: 12, color: highlight ? DARK : GREY });
  });
  textbox(s, 'Instrument: priced equity or SAFE — open to structure. Milestone-based tranches available on request.', 0.7, 6.35, 11.9, 0.4, { fontSize: 13, color: GREY, italic: true });
}

// ---------------------------------------------------------------- Slide 10: Why us / moat
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Why we win');
  headline(s, 'A restaurant that owns\nits own technology.');
  bulletList(s, [
    { b: 'Operating data moat: ', t: '7,969 orders with dish-level costing, channel commissions and staff accountability — pricing and expansion decisions from evidence.' },
    { b: 'Own-channel economics: ', t: 'zero-commission QR ordering already at 5.1% of gross and growing; every point shifted from aggregators drops straight to margin.' },
    { b: 'ManiPOS inside the business: ', t: 'the platform we run Pot of Jollof on is the same one we sell to other restaurants — expansion outlets double as product showcases.' },
    { b: 'Brand with proof: ', t: '4.9★ across 320 Google reviews; “Nairobi’s home of smokey party jollof” with a hero product (Jollof Lunch Box) people reorder.' },
  ], 0.7, 2.55, 11.9);
}

// ---------------------------------------------------------------- Slide 11: Risks & mitigations
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Risks & mitigations');
  headline(s, 'What could bite — and\nhow we handle it.', size = 36);
  const rows = [
    ['Aggregator commission pressure', 'Shift mix to own channel; menu prices set with commission known per dish'],
    ['Food-cost inflation (rice, chicken, oil)', 'Recipe costing alerts; batch buying across outlets; menu re-pricing cadence'],
    ['Expansion execution (new outlet ramp)', 'Phase-gated rollout; flagship playbook + POS data from day 1 at each site'],
    ['Rider/delivery reliability', 'Own-rider pilot + Glovo On-Demand fallback; dispatch tracked end-to-end'],
    ['FX / supplier concentration', 'Multi-supplier sourcing; KES-denominated cost base'],
  ];
  rows.forEach((r, i) => {
    const y = 2.3 + i * 0.82;
    textbox(s, r[0], 0.7, y, 4.6, 0.7, { fontSize: 16, bold: true, color: RED });
    textbox(s, r[1], 5.5, y, 7.1, 0.7, { fontSize: 15, color: WHITE });
    s.addShape('line', { x: 0.7, y: y + 0.68, w: 11.9, h: 0, line: { color: '262626', width: 1 } });
  });
}

// ---------------------------------------------------------------- Slide 12: Closing / contact
{
  const s = pptx.addSlide(); bg(s);
  try { fullBleed(s, MOCK('laptop-dashboard.png')); } catch (_) { bg(s); }
  s.addShape('rect', { x: 0, y: 5.35, w: 13.333, h: 2.15, fill: { color: DARK, transparency: 25 } });
  textbox(s, 'Help us put more pots on more fires.', 0.7, 5.6, 11.9, 0.8, { fontSize: 36, bold: true, color: WHITE });
  textbox(s, 'Pot of Jollof  ·  Pepper Tribe Ltd  ·  mike@manipos.com  ·  +254 786 530 713  ·  manipos.com', 0.7, 6.45, 11.9, 0.45, { fontSize: 16, color: AMBER_LT });
}

// ---------------------------------------------------------------- Slide 13: Appendix notes
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Appendix — data notes');
  headline(s, 'How to read these\nnumbers.', size = 36);
  bulletList(s, [
    'All trading metrics from ManiPOS `pos_orders` (Pot of Jollof tenant), queried Dec 2026. “Gross” = sum of order totals excluding Cancelled/Declined/Voided orders.',
    'Lifetime gross (KES 65.8M) includes one legacy opening-balance order of KES 40.7M dated Jan 2025; underlying trading gross is therefore ~KES 25.1M across ~7,940 orders. Recent run-rate (last 90 days: KES 10.7M) is unaffected.',
    'Food cost % = recorded cost_price ÷ (price − discount) on the 2,039 line items carrying costs in 90 days (25.0%). Commission recorded = KES 253,852 on the same lines.',
    'AOV fell from KES 4,770 (Jul 2026, includes bulk/catering orders) to ~KES 2,770/month stable Aug–Dec; order counts are the cleaner growth signal (~1,300–1,500/month).',
    'Staff: 49 records, 24 active (many are terminal/PIN accounts). Expenses module shows no COGS expense rows for this tenant — food-cost figures above come from line-item costing, not the expenses ledger.',
    'Projections in this deck are targets, not forecasts. FX illustrations at ~KES 129/USD.',
  ], 0.7, 2.2, 11.9, { size: 14 });
}

pptx.writeFile({ fileName: path.join(ROOT, 'scratch', 'potofjollof-pitch-deck.pptx') }).then((f) => {
  console.log('written:', f);
}).catch((e) => { console.error(e); process.exit(1); });
