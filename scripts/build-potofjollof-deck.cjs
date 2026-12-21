const pptxgen = require('pptxgenjs');
const path = require('path');

const pptx = new pptxgen();
pptx.defineLayout({ name: 'W16x9', width: 13.333, height: 7.5 });
pptx.layout = 'W16x9';
pptx.author = 'Pot of Jollof';
pptx.title = 'Pot of Jollof — Expansion Pitch';
pptx.company = 'Pot of Jollof';

const BG = '111111';
const PANEL = '1C1C1C';
const AMBER = 'F59E0B';
const AMBER_LT = 'FBBF24';
const WHITE = 'FFFFFF';
const GREY = 'A3A3A3';
const DARK = '0D0D0D';
const GREEN = '34D399';
const RED = 'F87171';

function bg(slide, color = BG) { slide.background = { color }; }
function textbox(slide, text, x, y, w, h, opts = {}) {
  slide.addText(text, { x, y, w, h, fontFace: 'Calibri', margin: 0, ...opts });
}
function fullBleed(slide, imagePath) { slide.addImage({ path: imagePath, x: 0, y: 0, w: 13.333, h: 7.5 }); }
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
const LOGO = path.join(ROOT, 'public', 'jollof_logo_transparent.png');

// Verified operating data (Pot of Jollof company sales records, Dec 2026)
// Business history per founder: opened 18 Oct 2020; revenue KES 0.6M → 12M → 22M → 32M → 44M → 65M (years 1–6); 100k+ orders lifetime.

// ---------------------------------------------------------------- Slide 1: Cover
{
  const s = pptx.addSlide();
  bg(s);
  s.addShape('rect', { x: 0, y: 0, w: 13.333, h: 7.5, fill: { color: BG } });
  try { s.addImage({ path: LOGO, x: 8.55, y: 1.0, w: 4.1, h: 4.1 }); } catch (_) {}
  textbox(s, 'EST. 2020', 8.55, 5.3, 4.1, 0.5, { fontSize: 16, bold: true, color: AMBER_LT, align: 'center', charSpacing: 3 });
  textbox(s, 'POT OF JOLLOF', 0.7, 1.15, 6.8, 0.9, { fontSize: 54, bold: true, color: WHITE, charSpacing: 1 });
  textbox(s, 'Nairobi’s home of smokey party jollof', 0.7, 2.1, 6.6, 0.6, { fontSize: 24, color: AMBER_LT });
  textbox(s, 'Expansion fundraising deck  ·  Raising $200,000', 0.7, 3.1, 6.6, 0.5, { fontSize: 17, color: GREY });
  textbox(s, 'Hurlingham, Nairobi  ·  Est. October 2020', 0.7, 6.55, 7, 0.4, { fontSize: 13, color: '737373' });
  textbox(s, '100,000+ orders  ·  KES 175M lifetime revenue  ·  4.7★ on Google', 0.7, 4.3, 6.6, 0.8, { fontSize: 19, bold: true, color: WHITE });
}

// ---------------------------------------------------------------- Slide 2: Problem
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'The problem');
  headline(s, 'Delivery apps can take ~30%.\nFood costs keep rising.');
  bulletList(s, [
    { b: 'Aggregators own the customer. ', t: 'Delivery marketplaces can take up to ~30% commission and control pricing, promotions and the customer relationship. Our workaround on Uber Eats: our own couriers deliver those orders, cutting the commission to 14%.' },
    { b: 'Sales ≠ profit. ', t: 'A busy kitchen can still lose money when dish food cost, channel commission and delivery fees aren’t tracked dish by dish.' },
    { b: 'One outlet is hard to run well. ', t: 'Stock shrinkage, missed orders, refund leakage and inconsistent portions scale badly beyond a single site.' },
    { b: 'Packaging is part of the problem. ', t: 'Delivery-led growth means thousands of single-use meal boxes and carrier bags. We are moving to more environmentally friendly packaging — properly branded Pot of Jollof boxes and bags that keep food hot and intact, look professional, and reduce plastic waste as we scale.' },
    { b: 'The opportunity: ', t: 'a proven single kitchen doing KES 65M a year — replicate the same menu, recipes, buying and cost discipline in new neighbourhoods.' },
  ], 0.7, 2.6, 11.9);
  footerNote(s, 'Pot of Jollof is the business raising capital in this deck. Figures are from company sales and cost records.');
}

// ---------------------------------------------------------------- Slide 3: Operating model
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Our operating model');
  headline(s, 'One proven kitchen model,\nready to replicate.');
  bulletList(s, [
    { b: 'Direct orders we own: ', t: 'guests order through our own website, WhatsApp and in-store — no commission on those orders, and we keep the customer.' },
    { b: 'Aggregators for reach, not dependence: ', t: 'Uber Eats, Glovo and Bolt Food bring new customers. On Uber Eats our own couriers deliver the orders, so commission is 14% instead of standard marketplace rates — and menu prices are set knowing each channel’s commission.' },
    { b: 'One menu, standard recipes: ', t: 'every dish has a fixed recipe and costed portion, so quality and food cost stay the same whichever outlet cooks it.' },
    { b: 'Discipline that protects margin: ', t: '35% base food cost, total operating cost held at 55–60% of sales, manager-approved refunds and daily stock counts.' },
    { b: 'Built to open again: ', t: 'central buying from the same suppliers, a trained playbook for each outlet, and chef leads promoted from the flagship kitchen.' },
    { b: 'Branded, sustainable packaging: ', t: 'meal boxes and carrier bags carry the Pot of Jollof brand to every doorstep, using more environmentally friendly materials instead of generic single-use plastic.' },
  ], 0.7, 2.55, 11.9);
  footerNote(s, 'The raise funds more Pot of Jollof kitchens using this model — not software or technology development.');
}

// ---------------------------------------------------------------- Slide 4: Six-year growth
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Six-year trajectory');
  headline(s, 'From KES 0.6M to KES 65M a year.\n100,000+ orders served.');
  s.addChart(pptx.charts.BAR, [{
    name: 'Annual revenue (KES millions)',
    labels: ['Year 1\n(2020–21)', 'Year 2', 'Year 3', 'Year 4', 'Year 5', 'Year 6\n(2025–26)'],
    values: [0.6, 12, 22, 32, 44, 65],
  }], {
    x: 0.7, y: 2.4, w: 6.4, h: 4.3, chartColors: [AMBER],
    showLegend: false, showTitle: false, dataLabelFontSize: 12, catAxisLabelFontSize: 11, valAxisLabelFontSize: 11,
    valAxisTitle: 'KES millions',
  });
  bulletList(s, [
    { b: 'Opened 18 October 2020 ', t: 'in Hurlingham, Nairobi — six consecutive years of revenue growth, no down year.' },
    { b: '100,000+ orders lifetime ', t: 'across dine-in, takeaway and every delivery channel.' },
    { b: 'Current run-rate: ', t: 'KES 10.7M gross in the last 90 days (~KES 42M annualised) with 3,945 orders/quarter.' },
    { b: 'Proven through cycles: ', t: 'growth held through post-Covid normalisation, FX moves and food-price inflation.' },
  ], 7.5, 2.5, 5.1, { size: 16 });
  footerNote(s, 'Annual revenue per company records (Years 1–6). Recent-quarter figures from Pot of Jollof sales records, Dec 2026.');
}

// ---------------------------------------------------------------- Slide 5: Traction KPIs (90d)
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Traction — last 90 days');
  headline(s, 'Real orders. Real revenue.\nEvery day.');
  statCard(s, 0.7, 2.5, 2.85, '3,945', 'Orders (90 days)', '~44 orders / day');
  statCard(s, 3.75, 2.5, 2.85, 'KES 10.7M', 'Gross sales (90d)', '≈ $83k / quarter');
  statCard(s, 6.8, 2.5, 2.85, 'KES 2,770', 'Average order value', 'Stable Aug → Dec');
  statCard(s, 9.85, 2.5, 2.85, '76', 'Best day orders', 'Peak-day throughput');
  statCard(s, 0.7, 4.35, 2.85, '100k+', 'Lifetime orders', 'Since Oct 2020');
  statCard(s, 3.75, 4.35, 2.85, 'KES 175M', 'Lifetime revenue', 'Years 1–6 combined');
  statCard(s, 6.8, 4.35, 2.85, '104', 'Live menu items', '213 SKUs costed');
  statCard(s, 9.85, 4.35, 2.85, '4.7 ★', 'Google rating', 'Uber Eats 4.5★ · Bolt 4.6★');
  footerNote(s, '90-day figures: Pot of Jollof sales records, Dec 2026. Lifetime: company trading records (see appendix).');
}

// ---------------------------------------------------------------- Slide 6: Channel mix
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Channel mix — last 90 days');
  headline(s, 'Delivery-first, but\ndiversifying to zero-commission');
  s.addChart(pptx.charts.DOUGHNUT, [{
    name: 'Gross by channel',
    labels: ['Walk-in / Counter', 'Uber Eats', 'Glovo', 'Own channel', 'Dine-in', 'WhatsApp', 'Takeaway', 'Bolt Food'],
    values: [6491492, 1307730, 966301, 545120, 488571, 457093, 367058, 83955],
  }], {
    x: 0.7, y: 2.35, w: 5.6, h: 4.5, chartColors: [AMBER, 'F97316', '38BDF8', GREEN, 'A78BFA', 'F472B6', '94A3B8', '64748B'],
    showLegend: true, legendPos: 'b', legendFontSize: 11, dataLabelFontSize: 11, holeSize: 55,
  });
  bulletList(s, [
    { b: '80%+ of orders are delivery/takeaway — ', t: 'a delivery-led model proven at scale before any expansion capital. 3,179 delivery orders in 90 days.' },
    { b: 'Aggregators = 22% of gross ', t: '(Uber Eats 12.2% + Glovo 9.0% + Bolt 0.8%) — material, but our Uber Eats orders are delivered by our own couriers at a reduced 14% commission, and direct orders (our website 5.1% + WhatsApp 4.3%) grow at zero commission.' },
    { b: 'Every shilling is costed: ', t: 'channel commissions recorded per line item (KES 253.9k in 90 days on costed lines).' },
  ], 6.9, 2.5, 5.7, { size: 16 });
  footerNote(s, 'Normalised channel labels, last 90 days, n=3,945 orders. Walk-in/counter includes in-store sales.');
}

// ---------------------------------------------------------------- Slide 7: Unit economics
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Unit economics');
  headline(s, '35% food cost. All-in ≤60%.\nDiscipline by design.');
  statCard(s, 0.7, 2.45, 3.9, '35%', 'Base food cost (COGS)', 'Menu engineered to this ceiling');
  statCard(s, 4.85, 2.45, 3.9, '≤55–60%', 'Total operating cost', 'COGS + labour + rent + delivery');
  statCard(s, 9.0, 2.45, 3.9, 'KES 2,770', 'Average order value', 'Blended, all channels');
  const bw = 11.9;
  const segs = [
    ['Food cost (COGS) 35%', 35, AMBER],
    ['Labour ~12%', 12, '38BDF8'],
    ['Rent & utilities ~8%', 8, 'A78BFA'],
    ['Delivery & packaging ~4%', 4, GREEN],
    ['Outlet operating margin ~41%', 41, '334155'],
  ];
  let cx = 0.7;
  segs.forEach(([label, pct]) => {
    const w = (bw * pct) / 100;
    s.addShape('rect', { x: cx, y: 4.35, w, h: 0.62, fill: { color: segs.find((x) => x[0] === label)[2] }, line: { color: BG, width: 1.5 } });
    textbox(s, label, cx + 0.08, 4.42, w - 0.16, 0.5, { fontSize: 10.5, bold: true, color: pct < 10 ? WHITE : DARK, align: 'center', valign: 'middle' });
    cx += w;
  });
  textbox(s, 'Cost stack per KES 100 of sales (management targets, enforced through standard recipes and weekly food-cost reviews)', 0.7, 5.08, 11.9, 0.35, { fontSize: 11, color: GREY, italic: true });
  bulletList(s, [
    { b: 'Hero SKUs scale: ', t: 'Jollof Lunch Box (S) — 310 units / KES 501.6k in 90 days; 3 Piece Jollof Combo KES 210.5k; Puff Puff 253 units.' },
    { b: 'Menu engineered to the ceiling: ', t: '104 live items from 213 costed SKUs, KES 50–2,850 ladder — re-priced whenever a dish breaches 35%.' },
  ], 0.7, 5.5, 11.9, { size: 15 });
  footerNote(s, '35% is the ceiling every dish is priced to. Recorded dish costs currently run below it (25% in the last 90 days on costed dishes). Labour/rent splits are management targets — see appendix.');
}

// ---------------------------------------------------------------- Slide 8: Market
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Market');
  headline(s, 'Nairobi eats out — and\norders in.');
  bulletList(s, [
    { b: 'Nairobi metro: ~5M people, young, urban, mobile-first ', t: '— food delivery and takeaway are default habits, not occasions.' },
    { b: 'Our wedge is proven in the hardest part of the funnel: ', t: 'multi-channel ordering volume (~44 orders/day) without owning a marketplace.' },
    { b: 'Expansion economics favour us: ', t: 'each new kitchen reuses one central playbook, brand and supply chain — incremental outlets need mainly staff + rent, not new product.' },
    { b: 'Six years of compounding: ', t: 'revenue grew 100×+ from Year 1 to Year 6 in one outlet — demand headroom funds the next outlets.' },
  ], 0.7, 2.55, 11.9);
  footerNote(s, 'Market sizing illustrative; operating metrics from Pot of Jollof sales records. Site selection: high-density residential + office corridors within rider range.');
}

// ---------------------------------------------------------------- Slide 9: Expansion plan
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Expansion plan');
  headline(s, '3 new outlets in 18 months.\nSame kitchen DNA.');
  const phases = [
    ['Phase 1 — Months 1–6', 'Outlet #2', 'New neighbourhood kitchen + pickup point in a high-density corridor. Hire head chef-capable lead + 4–6 staff. Target: replicate 60% of flagship daily volume by month 6.'],
    ['Phase 2 — Months 6–12', 'Outlet #3 + delivery hub', 'Second expansion outlet; expand our own rider fleet and dispatch so fewer orders depend on Glovo On-Demand (kept for overflow and peak only). Target: blended run-rate ≥ KES 30M/quarter across the network.'],
    ['Phase 3 — Months 12–18', 'Outlet #4 + cloud-kitchen test', 'Fourth outlet and a delivery-only satellite kitchen testing lower-rent formats. Gate: only proceed if outlet margins hold ≥ flagship.'],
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

// ---------------------------------------------------------------- Slide 10: Use of funds
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'The ask');
  headline(s, 'Raising $200k.\nHere’s exactly where it goes.');
  const rows = [
    ['Outlet fit-out + equipment (2 outlets)', '$90,000', 'Kitchens, equipment, furniture, signage, deposits'],
    ['Working capital (stock, ramp buffer)', '$45,000', 'Opening inventory, supplier floats, 3-month cash buffer'],
    ['Logistics capacity (own courier fleet)', '$35,000', 'Bike leases/deposits, rider hiring, dispatch — less reliance on Glovo On-Demand'],
    ['Team (chef leads, outlet managers, support)', '$20,000', 'Key hires to run new outlets without founder bottleneck'],
    ['Contingency + licensing/compliance', '$10,000', 'Fiscal integration, licences, buffer'],
    ['TOTAL', '$200,000', 'Amount being raised'],
  ];
  rows.forEach((r, i) => {
    const y = 2.35 + i * 0.62;
    const highlight = i === rows.length - 1;
    if (highlight) s.addShape('rect', { x: 0.7, y: y - 0.06, w: 11.9, h: 0.56, fill: { color: AMBER } });
    textbox(s, r[0], 0.95, y, 5.8, 0.45, { fontSize: 16, bold: true, color: highlight ? DARK : WHITE });
    textbox(s, r[1], 6.9, y, 1.9, 0.45, { fontSize: 16, bold: true, color: highlight ? DARK : AMBER_LT, align: 'right' });
    textbox(s, r[2], 9.1, y + 0.02, 3.4, 0.45, { fontSize: 12, color: highlight ? DARK : GREY });
  });
  textbox(s, 'Includes the branded sustainable packaging rollout — Pot of Jollof meal boxes and carrier bags in more environmentally friendly materials — within the fit-out and working-capital budgets above.', 0.7, 6.02, 11.9, 0.35, { fontSize: 12, color: AMBER_LT, italic: true });
  textbox(s, 'Instrument: priced equity or SAFE — open to structure. Milestone-based tranches available on request.', 0.7, 6.45, 11.9, 0.4, { fontSize: 13, color: GREY, italic: true });
}

// ---------------------------------------------------------------- Slide 11: Why us / moat
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Why we win');
  headline(s, 'A proven kitchen,\nwith costs under control.');
  bulletList(s, [
    { b: 'Six years of trading evidence: ', t: '100,000+ orders and revenue growth every year — pricing, portions and expansion decisions come from real sales history, not guesswork.' },
    { b: 'Direct-order economics: ', t: 'our own website, WhatsApp and in-store orders are already 9.4% of gross at zero commission, and our own couriers deliver Uber Eats orders at 14% commission — every point shifted away from third-party delivery drops straight to margin.' },
    { b: 'Margin discipline: ', t: 'every dish is costed to a 35% food-cost ceiling, with total operating cost held at 55–60% — the same discipline travels to each new outlet.' },
    { b: 'Brand with proof: ', t: '4.7★ on Google, 4.5★ on Uber Eats, 4.6★ on Bolt Food and 95%+ on Glovo; “Nairobi’s home of smokey party jollof” with a hero product (Jollof Lunch Box) people reorder.' },
  ], 0.7, 2.55, 11.9);
}

// ---------------------------------------------------------------- Slide 12: Risks & mitigations
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Risks & mitigations');
  headline(s, 'What could bite — and\nhow we handle it.', 0.9, 36);
  const rows = [
    ['Aggregator commission pressure', 'Shift mix to own channel; menu prices set with commission known per dish'],
    ['Food-cost inflation (rice, chicken, oil)', '35% COGS ceiling enforced via recipe costing; batch buying across outlets; re-pricing cadence'],
    ['Expansion execution (new outlet ramp)', 'Phase-gated rollout; flagship playbook and opening checklist from day 1 at each site'],
    ['Rider/delivery reliability', 'Expand own rider fleet with this raise; keep Glovo On-Demand only for overflow/peak — less exposure to third-party pricing and availability'],
    ['FX / supplier concentration', 'Multi-supplier sourcing; KES-denominated cost base'],
  ];
  rows.forEach((r, i) => {
    const y = 2.3 + i * 0.82;
    textbox(s, r[0], 0.7, y, 4.6, 0.7, { fontSize: 16, bold: true, color: RED });
    textbox(s, r[1], 5.5, y, 7.1, 0.7, { fontSize: 15, color: WHITE });
    s.addShape('line', { x: 0.7, y: y + 0.68, w: 11.9, h: 0, line: { color: '262626', width: 1 } });
  });
}

// ---------------------------------------------------------------- Slide 13: Closing / contact
{
  const s = pptx.addSlide(); bg(s);
  s.addShape('rect', { x: 0, y: 0, w: 13.333, h: 0.18, fill: { color: AMBER } });
  try { s.addImage({ path: LOGO, x: 5.92, y: 0.4, w: 1.5, h: 1.5 }); } catch (_) {}
  textbox(s, 'POT OF JOLLOF', 0.7, 2.05, 11.9, 0.9, { fontSize: 48, bold: true, color: WHITE, align: 'center' });
  textbox(s, 'Help us put more pots on more fires.', 0.7, 3.05, 11.9, 0.9, { fontSize: 36, bold: true, color: AMBER_LT, align: 'center' });
  textbox(s, 'Raising $200,000 to open the next Pot of Jollof kitchens.', 0.7, 4.1, 11.9, 0.6, { fontSize: 19, color: GREY, align: 'center' });
  textbox(s, 'Pot of Jollof  ·  Hurlingham, Nairobi  ·  +254110435072', 0.7, 6.3, 11.9, 0.45, { fontSize: 16, color: AMBER_LT, align: 'center' });
}

// ---------------------------------------------------------------- Slide 14: Appendix notes
{
  const s = pptx.addSlide(); bg(s);
  kicker(s, 'Appendix — data notes');
  headline(s, 'How to read these\nnumbers.', 0.9, 36);
  bulletList(s, [
    'This deck raises capital for Pot of Jollof, the restaurant business. Recent-trading metrics are from Pot of Jollof sales records (Dec 2026).',
    'Annual revenue by year (company records): Y1 KES 0.6M, Y2 KES 12M, Y3 KES 22M, Y4 KES 32M, Y5 KES 44M, Y6 KES 65M — total ≈ KES 175.6M; 100,000+ orders lifetime. Opened 18 Oct 2020.',
    'Earlier trading history (35,298 orders) was consolidated into the company’s records in Jan 2025 and is included in the lifetime totals above, consistent with the year-by-year revenue figures.',
    'Food cost: 35% is the ceiling every dish is priced to. Recorded dish costs currently run at 25.0% (90 days, 2,039 costed dishes); total operating cost target ≤55–60% incl. labour, rent and delivery.',
    'AOV ~KES 2,770 (Aug–Dec 2026 stable; July spike to KES 4,770 reflects bulk orders). “Gross” excludes Cancelled/Declined/Voided orders.',
    'Projections are targets, not forecasts. FX illustrations at ~KES 129/USD.',
  ], 0.7, 2.2, 11.9, { size: 13.5 });
}

pptx.writeFile({ fileName: path.join(ROOT, 'scratch', 'potofjollof-pitch-deck.pptx') }).then((f) => {
  console.log('written:', f);
}).catch((e) => { console.error(e); process.exit(1); });
