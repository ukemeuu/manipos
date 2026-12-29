const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const money = (value: unknown) => `KES ${Math.round(Number(value) || 0).toLocaleString("en-KE")}`;
const num = (value: unknown) => Number(value) || 0;
const esc = (value: unknown) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Africa/Nairobi calendar day parts for a Date. */
function eatParts(date: Date) {
  const local = new Date(date.getTime() + 3 * 60 * 60 * 1000);
  return { y: local.getUTCFullYear(), m: local.getUTCMonth(), d: local.getUTCDate(), dow: local.getUTCDay() };
}
function dayStr(y: number, m: number, d: number) {
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
function addDays(y: number, m: number, d: number, delta: number) {
  const dt = new Date(Date.UTC(y, m, d + delta));
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth(), d: dt.getUTCDate() };
}
function fmtDay(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[(m || 1) - 1]} ${y}`;
}

type Period = "daily" | "weekly" | "monthly";

/** Resolve the report period. Daily defaults to yesterday (EAT); an explicit
 *  `date` anchors daily=that day, weekly=its Mon–Sun week, monthly=its month. */
function resolvePeriod(periodRaw: unknown, dateParam: string | null) {
  const period: Period = periodRaw === "weekly" || periodRaw === "monthly" ? periodRaw : "daily";
  let anchor: Date;
  if (dateParam) {
    anchor = new Date(dateParam);
    if (Number.isNaN(anchor.getTime())) anchor = new Date(Date.now() - 24 * 60 * 60 * 1000);
  } else {
    anchor = new Date(Date.now() - 24 * 60 * 60 * 1000);
  }
  const a = eatParts(anchor);
  let start = { ...a };
  let end = { ...a };
  if (period === "weekly") {
    const sinceMonday = (a.dow + 6) % 7;
    start = addDays(a.y, a.m, a.d, -sinceMonday);
    end = addDays(a.y, a.m, a.d, 6 - sinceMonday);
  } else if (period === "monthly") {
    start = { y: a.y, m: a.m, d: 1 };
    const next = new Date(Date.UTC(a.y, a.m + 1, 1));
    end = addDays(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate(), -1);
  }
  const startDay = dayStr(start.y, start.m, start.d);
  const endDay = dayStr(end.y, end.m, end.d);
  const label =
    period === "daily"
      ? fmtDay(startDay)
      : period === "weekly"
        ? `${fmtDay(startDay)} – ${fmtDay(endDay)}`
        : `${MONTHS[start.m]} ${start.y}`;
  return {
    period,
    label,
    startDay,
    endDay,
    startIso: new Date(`${startDay}T00:00:00+03:00`).toISOString(),
    endIso: new Date(`${endDay}T23:59:59+03:00`).toISOString(),
  };
}

function computeSales(orders: Array<Record<string, any>>) {
  const valid = orders.filter((o) =>
    !["cancelled", "voided", "declined", "returned"].includes(String(o.status || "").toLowerCase())
  );
  const gross = valid.reduce((s, o) => s + num(o.total_amount), 0);
  const discount = valid.reduce((s, o) => s + num(o.discount), 0);
  const byChannel = new Map<string, { count: number; total: number }>();
  const byPayment = new Map<string, { count: number; total: number }>();
  valid.forEach((o) => {
    const ch = String(o.sales_channel || o.order_channel || "POS");
    const pay = String(o.payment_method || "Cash");
    const c = byChannel.get(ch) || { count: 0, total: 0 };
    c.count += 1;
    c.total += num(o.total_amount);
    byChannel.set(ch, c);
    const p = byPayment.get(pay) || { count: 0, total: 0 };
    p.count += 1;
    p.total += num(o.total_amount);
    byPayment.set(pay, p);
  });
  const sortDesc = (map: Map<string, { count: number; total: number }>) =>
    Array.from(map.entries()).map(([label, v]) => ({ label, ...v })).sort((x, y) => y.total - x.total);
  return {
    count: valid.length,
    gross,
    discount,
    net: gross - discount,
    aov: valid.length ? gross / valid.length : 0,
    byChannel: sortDesc(byChannel),
    byPayment: sortDesc(byPayment),
  };
}

function computeCommission(orders: Array<Record<string, any>>) {
  const byChannel = new Map<string, { items: number; revenue: number; commission: number }>();
  orders.forEach((o) => {
    const items = Array.isArray(o.items) ? o.items : Array.isArray(o.pos_order_items) ? o.pos_order_items : [];
    const ch = String(o.sales_channel || o.order_channel || "POS");
    const agg = byChannel.get(ch) || { items: 0, revenue: 0, commission: 0 };
    items.forEach((it: Record<string, any>) => {
      if (/delivery fee|package fee|packaging fee/i.test(String(it.item_name || ""))) return;
      agg.items += num(it.quantity || 1);
      agg.revenue += num(it.price) * num(it.quantity || 1);
      agg.commission += num(it.commission_amount);
    });
    byChannel.set(ch, agg);
  });
  const rows = Array.from(byChannel.entries())
    .map(([channel, v]) => ({ channel, ...v }))
    .sort((x, y) => y.revenue - x.revenue);
  return { rows, total: rows.reduce((s, r) => s + r.commission, 0) };
}

function computeInventory(items: Array<Record<string, any>>) {
  const withValue = items.map((i) => ({
    name: String(i.name || "Item"),
    category: String(i.category || "Other"),
    unit: String(i.unit || "units"),
    quantity: num(i.quantity),
    threshold: num(i.reorder_threshold),
    value: num(i.quantity) * num(i.unit_cost || i.cost_price),
  }));
  const closingValue = withValue.reduce((s, i) => s + i.value, 0);
  const reorder = withValue.filter((i) => i.quantity <= i.threshold);
  const rows = [...withValue].sort((a, b) => a.name.localeCompare(b.name));
  return { lines: withValue.length, closingValue, reorder, rows };
}

function computeExpenses(expenses: Array<Record<string, any>>) {
  const byCat = new Map<string, { count: number; total: number }>();
  expenses.forEach((e) => {
    const cat = String(e.category || "Uncategorized");
    const c = byCat.get(cat) || { count: 0, total: 0 };
    c.count += 1;
    c.total += num(e.amount);
    byCat.set(cat, c);
  });
  return {
    count: expenses.length,
    total: expenses.reduce((s, e) => s + num(e.amount), 0),
    rows: Array.from(byCat.entries()).map(([label, v]) => ({ label, ...v })).sort((x, y) => y.total - x.total),
  };
}

function computeDeliveryFees(fees: Array<Record<string, any>>) {
  const inbound = fees.filter((f) =>
    String(f.logistics_type || f.fee_type || "").toLowerCase().includes("inbound") ||
    String(f.fee_type || "") === "bringing_goods"
  );
  const outbound = fees.filter((f) => !inbound.includes(f));
  const inboundCost = inbound.reduce((s, f) => s + num(f.cost_amount ?? f.amount), 0);
  const outboundCost = outbound.reduce((s, f) => s + num(f.cost_amount ?? f.amount), 0);
  const customerCharged = outbound.reduce((s, f) => s + num(f.customer_charged), 0);
  return { inboundCount: inbound.length, inboundCost, outboundCount: outbound.length, outboundCost, customerCharged, variance: customerCharged - outboundCost };
}

/** Pitch-deck style HTML: dark background, amber/tenant accent, stat cards. */
function buildHtmlReport(opts: {
  tenant: string;
  logoUrl: string | null;
  accent: string;
  periodLabel: string;
  periodTitle: string;
  sales: ReturnType<typeof computeSales>;
  commission: ReturnType<typeof computeCommission>;
  inventory: ReturnType<typeof computeInventory>;
  closing: Record<string, any> | null;
  expenses: ReturnType<typeof computeExpenses>;
  deliveryFees: ReturnType<typeof computeDeliveryFees>;
  flags: { sales: boolean; commission: boolean; inventory: boolean; expenses: boolean; deliveryFees: boolean };
}) {
  const { tenant, logoUrl, accent, periodLabel, periodTitle, sales, commission, inventory, closing, expenses, deliveryFees, flags } = opts;
  const row = (a: string, b: string, strong = false) =>
    `<tr><td style="padding:7px 10px;border-bottom:1px solid #262626;color:#d4d4d4;font-size:13px;">${a}</td><td style="padding:7px 10px;border-bottom:1px solid #262626;color:${strong ? "#fbbf24" : "#ffffff"};font-size:13px;text-align:right;font-weight:${strong ? "bold" : "normal"};">${b}</td></tr>`;
  const section = (title: string, body: string) =>
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;"><tr><td style="color:${accent};font-size:12px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;padding-bottom:8px;">${title}</td></tr><tr><td>${body}</td></tr></table>`;
  const tableWrap = (inner: string) =>
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#1c1c1c;border:1px solid #2a2a2a;border-radius:10px;">${inner}</table>`;
  const card = (value: string, label: string) =>
    `<td width="25%" style="padding:0 4px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#1c1c1c;border:1px solid #2a2a2a;border-radius:10px;"><tr><td style="padding:12px 10px;"><div style="color:#fbbf24;font-size:20px;font-weight:bold;">${value}</div><div style="color:#a3a3a3;font-size:11px;margin-top:4px;">${label}</div></td></tr></table></td>`;

  let sections = "";
  if (flags.sales) {
    sections += section(
      "Sales",
      tableWrap(
        row("Orders", String(sales.count)) +
          row(periodTitle === "Daily" ? "Gross sales (day)" : "Gross sales (period)", money(sales.gross), true) +
          row("Discounts", money(sales.discount)) +
          row("Net sales", money(sales.net)) +
          sales.byChannel.map((c) => row(`Channel · ${esc(c.label)}`, `${c.count} orders · ${money(c.total)}`)).join("") +
          sales.byPayment.map((p) => row(`Payment · ${esc(p.label)}`, `${p.count} · ${money(p.total)}`)).join("")
      )
    );
  }
  if (flags.commission) {
    sections += section(
      "Platform commission",
      tableWrap(
        commission.rows.map((r) => row(`${esc(r.channel)}`, `${money(r.commission)} commission · ${money(r.revenue)} sales`)).join("") +
          row("Total commission paid to platforms", money(commission.total), true)
      )
    );
  }
  if (flags.inventory) {
    let closingRows = "";
    if (closing && Array.isArray(closing.lines) && closing.lines.length) {
      const lines = closing.lines as Array<Record<string, any>>;
      closingRows =
        row("Closing stock submitted", `${esc(closing.submitted_by_name || "Staff")} · ${esc(closing.business_date || "")}`) +
        row("Closing stock value", money(closing.closing_stock_value), true) +
        row("Variance value", money(closing.variance_value)) +
        lines.slice(0, 25).map((l) =>
          row(`${esc(l.name)} (${esc(l.unit || "")})`, `${num(l.system_qty)} → ${num(l.counted_qty)}`)
        ).join("") +
        (lines.length > 25 ? row("…and more lines", `${lines.length - 25} more items`) : "");
    }
    sections += section(
      "Closing stock & reorder",
      tableWrap(
        closingRows +
          row("Stock lines in system", String(inventory.lines)) +
          row("Current stock value", money(inventory.closingValue), !closing) +
          (inventory.reorder.length
            ? inventory.reorder.map((i) => row(`Reorder · ${esc(i.name)}`, `${i.quantity} ${esc(i.unit)} (threshold ${i.threshold})`)).join("")
            : row("Reorder", "No items below threshold"))
      )
    );
  }
  if (flags.expenses) {
    sections += section(
      "Expenses & POs",
      tableWrap(
        row("Entries", String(expenses.count)) +
          expenses.rows.map((r) => row(esc(r.label), `${r.count} · ${money(r.total)}`)).join("") +
          (expenses.count ? row("Total spend", money(expenses.total), true) : row("Spend", money(0)))
      )
    );
  }
  if (flags.deliveryFees) {
    sections += section(
      "Delivery fees & reconciliation",
      tableWrap(
        row(`Inbound / PO fees (${deliveryFees.inboundCount})`, money(deliveryFees.inboundCost)) +
          row(`Outbound rider payouts (${deliveryFees.outboundCount})`, money(deliveryFees.outboundCost)) +
          row("Customer delivery fees collected", money(deliveryFees.customerCharged)) +
          row("Net variance", `${deliveryFees.variance >= 0 ? "+" : "-"}${money(Math.abs(deliveryFees.variance))} (${deliveryFees.variance >= 0 ? "Surplus" : "Subsidy/Loss"})`, true)
      )
    );
  }

  const logoImg = logoUrl
    ? `<img src="${esc(logoUrl)}" alt="${esc(tenant)}" height="72" style="height:72px;width:auto;display:block;margin:0 auto 10px;" />`
    : "";
  return `<!doctype html><html><body style="margin:0;padding:0;background:#0d0d0d;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0d0d0d;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#111111;border:1px solid #262626;border-radius:14px;overflow:hidden;">
<tr><td style="height:6px;background:${accent};"></td></tr>
<tr><td style="padding:28px 32px 8px;text-align:center;">
${logoImg}
<div style="color:${accent};font-size:13px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;">${periodTitle} Report</div>
<div style="color:#ffffff;font-size:30px;font-weight:bold;margin-top:8px;">${esc(tenant)}</div>
<div style="color:#a3a3a3;font-size:14px;margin-top:6px;">${esc(periodLabel)}</div>
</td></tr>
<tr><td style="padding:14px 28px 4px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
${card(String(sales.count), "Orders")}${card(money(sales.gross), "Gross sales")}${card(money(sales.aov), "Avg order value")}${card(money(sales.net), "Net sales")}
</tr></table></td></tr>
<tr><td style="padding:6px 32px 26px;">${sections}</td></tr>
<tr><td style="padding:14px 32px;border-top:1px solid #262626;color:#737373;font-size:11px;text-align:center;">${esc(tenant)} · ${periodTitle} report · ${esc(periodLabel)} · Generated ${new Date().toISOString().slice(0, 10)}</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

function buildTextReport(opts: {
  tenant: string;
  periodTitle: string;
  periodLabel: string;
  sales: ReturnType<typeof computeSales>;
  commission: ReturnType<typeof computeCommission>;
  inventory: ReturnType<typeof computeInventory>;
  closing: Record<string, any> | null;
  expenses: ReturnType<typeof computeExpenses>;
  deliveryFees: ReturnType<typeof computeDeliveryFees>;
  flags: { sales: boolean; commission: boolean; inventory: boolean; expenses: boolean; deliveryFees: boolean };
}) {
  const { tenant, periodTitle, periodLabel, sales, commission, inventory, closing, expenses, deliveryFees, flags } = opts;
  const lines: string[] = [`${periodTitle} Report — ${tenant} (${periodLabel})`, "", `Orders: ${sales.count}`, `Gross: ${money(sales.gross)}`, `Net: ${money(sales.net)}`, `AOV: ${money(sales.aov)}`, ""];
  if (flags.sales) {
    lines.push("By channel:", ...sales.byChannel.map((c) => `  ${c.label}: ${c.count} orders · ${money(c.total)}`), "By payment:", ...sales.byPayment.map((p) => `  ${p.label}: ${p.count} · ${money(p.total)}`), "");
  }
  if (flags.commission) {
    lines.push("Platform commission:", ...commission.rows.map((r) => `  ${r.channel}: ${money(r.commission)} on ${money(r.revenue)} sales`), `Total commission: ${money(commission.total)}`, "");
  }
  if (flags.inventory) {
    lines.push(`Closing stock value: ${money(closing ? closing.closing_stock_value : inventory.closingValue)}`);
    if (closing && Array.isArray(closing.lines)) {
      lines.push(`Submitted by ${closing.submitted_by_name || "Staff"} (${closing.business_date || ""}):`);
      (closing.lines as Array<Record<string, any>>).slice(0, 25).forEach((l) => lines.push(`  ${l.name}: ${num(l.system_qty)} → ${num(l.counted_qty)} ${l.unit || ""}`));
    }
    lines.push(
      inventory.reorder.length ? "Reorder:" : "No items below reorder threshold.",
      ...inventory.reorder.map((i) => `  ${i.name}: ${i.quantity} ${i.unit} (threshold ${i.threshold})`),
      ""
    );
  }
  if (flags.expenses) lines.push(`Expenses: ${expenses.count} entries · ${money(expenses.total)}`, "");
  if (flags.deliveryFees) lines.push(`Delivery fees: inbound ${money(deliveryFees.inboundCost)} · outbound ${money(deliveryFees.outboundCost)} · collected ${money(deliveryFees.customerCharged)} · variance ${money(deliveryFees.variance)}`, "");
  return lines.join("\n");
}

function resolveLogoUrl(raw: unknown): string | null {
  const v = String(raw || "").trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  if (v.startsWith("//")) return `https:${v}`;
  return `https://manipos.com/${v.startsWith("/") ? v.slice(1) : v}`;
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex || "");
  if (!m) return [0.96, 0.62, 0.04];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function pdfEscape(text: unknown): string {
  return String(text ?? "")
    .replace(/[^\x20-\x7E]/g, "-")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function toBase64(ascii: string): string {
  let bin = "";
  for (let i = 0; i < ascii.length; i += 8192) {
    const chunk = ascii.slice(i, i + 8192);
    let codes = "";
    for (let j = 0; j < chunk.length; j++) codes += String.fromCharCode(chunk.charCodeAt(j) & 0xff);
    bin += codes;
  }
  return btoa(bin);
}

/** Dependency-free PDF styled like a pitch deck: a cover slide, then one
 *  slide per stock category (continued pages when a category is long). */
function buildKitchenPdf(opts: {
  tenant: string;
  periodTitle: string;
  periodLabel: string;
  inventory: ReturnType<typeof computeInventory>;
  closing: Record<string, any> | null;
  accent: string;
}): string {
  const { tenant, periodTitle, periodLabel, inventory, closing, accent } = opts;
  const [ar, ag, ab] = hexToRgb(accent);
  const ACCENT = `${ar.toFixed(3)} ${ag.toFixed(3)} ${ab.toFixed(3)}`;
  const WHITE = "1 1 1";
  const AMBER_LT = "0.984 0.749 0.141";
  const GREY = "0.64 0.64 0.64";
  const DARKGREY = "0.45 0.45 0.45";
  const RED = "0.973 0.443 0.443";
  const PANEL = "0.11 0.11 0.11";
  const STROKE = "0.16 0.16 0.16";

  const textOp = (x: number, y: number, size: number, bold: boolean, color: string, text: string) =>
    `${color} BT /${bold ? "F2" : "F1"} ${size} Tf ${Math.round(x)} ${Math.round(y)} Td (${pdfEscape(text)}) Tj ET\n`;
  const rectOp = (x: number, y: number, w: number, h: number, fill: string | null, stroke: string | null) => {
    let op = "";
    if (fill) op += `${fill} rg `;
    if (stroke) op += `${stroke} RG `;
    op += `${x} ${y} ${w} ${h} re ${fill && stroke ? "B" : fill ? "f" : "S"}\n`;
    return op;
  };
  const approxWidth = (text: string, size: number, bold: boolean) => text.length * size * (bold ? 0.56 : 0.52);
  const rightText = (rightX: number, y: number, size: number, bold: boolean, color: string, text: string) =>
    textOp(rightX - approxWidth(text, size, bold), y, size, bold, color, text);
  const trunc = (text: string, maxChars: number) => (text.length > maxChars ? `${text.slice(0, maxChars - 3)}...` : text);

  // ---- group items by category -------------------------------------------
  const byCategory = new Map<string, typeof inventory.rows>();
  for (const r of inventory.rows) {
    const cat = String((r as any).category || "Other") || "Other";
    const arr = byCategory.get(cat) || [];
    arr.push(r);
    byCategory.set(cat, arr);
  }
  const categories = Array.from(byCategory.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  const catStats = categories.map(([name, rows]) => ({
    name,
    rows,
    value: rows.reduce((s, r) => s + r.value, 0),
    reorder: rows.filter((r) => r.quantity <= r.threshold).length,
  }));

  const objects: string[] = [];
  const addObj = (body: string) => {
    objects.push(body);
    return objects.length;
  };
  objects.push("", ""); // reserve 1 = Catalog, 2 = Pages
  const catalogId = 1;
  const pagesId = 2;
  const fontId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const fontBoldId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");
  const pageIds: number[] = [];

  const card = (x: number, y: number, w: number, value: string, label: string) =>
    rectOp(x, y, w, 58, PANEL, STROKE) +
    textOp(x + 14, y + 32, 17, true, AMBER_LT, trunc(value, 20)) +
    textOp(x + 14, y + 13, 9, false, GREY, label);

  const pageFrame = (pageNum: number, totalPages: number) => {
    let c = rectOp(0, 0, 595, 842, "0.067 0.067 0.067", null);
    c += rectOp(0, 832, 595, 10, ACCENT, null);
    c += textOp(40, 26, 8, false, DARKGREY, trunc(`${tenant} | Kitchen Report | ${periodLabel} | ${pageNum}/${totalPages}`, 92));
    return c;
  };

  const tableHead = (y: number) => {
    let c = rectOp(40, y - 6, 515, 22, "0.15 0.15 0.15", null);
    c += textOp(48, y + 1, 9, true, GREY, "ITEM");
    c += rightText(352, y + 1, 9, true, GREY, "REMAINING");
    c += rightText(432, y + 1, 9, true, GREY, "THRESHOLD");
    c += rightText(547, y + 1, 9, true, GREY, "VALUE");
    return c;
  };

  const itemRows = (rows: typeof inventory.rows, startY: number) => {
    let c = "";
    let y = startY;
    rows.forEach((r, idx) => {
      const rowH = 17;
      y -= rowH;
      if (idx % 2 === 0) c += rectOp(40, y, 515, rowH, PANEL, null);
      const below = r.quantity <= r.threshold;
      c += textOp(48, y + 5, 9.5, false, below ? RED : WHITE, trunc(r.name, 44));
      c += rightText(352, y + 5, 9.5, below, below ? RED : WHITE, `${r.quantity} ${r.unit}`);
      c += rightText(432, y + 5, 9.5, false, DARKGREY, String(r.threshold));
      c += rightText(547, y + 5, 9.5, false, WHITE, money(r.value));
      if (below) c += textOp(372, y + 5, 7.5, true, RED, "REORDER");
    });
    return { c, y };
  };

  // ---- build page content streams (know total count upfront) -------------
  const ROWS_FIRST = 20;
  const ROWS_NEXT = 36;
  let totalPages = 1;
  for (const cs of catStats) {
    let remaining = cs.rows.length;
    totalPages += 1;
    remaining -= ROWS_FIRST;
    while (remaining > 0) {
      totalPages += 1;
      remaining -= ROWS_NEXT;
    }
    if (cs.rows.length === 0) totalPages += 0;
  }
  if (!catStats.length) totalPages = 1;

  const streams: string[] = [];
  // Cover slide
  {
    let c = pageFrame(1, totalPages);
    c += textOp(40, 770, 13, true, ACCENT, "CLOSING STOCK REPORT");
    c += textOp(40, 724, 30, true, WHITE, trunc(tenant.toUpperCase(), 34));
    c += textOp(40, 696, 13, false, GREY, `${periodTitle} report | ${periodLabel} | Generated ${new Date().toISOString().slice(0, 10)}`);
    const cardW = 161;
    c += card(40, 620, cardW, String(inventory.lines), "Stock lines");
    c += card(40 + cardW + 14, 620, cardW, money(inventory.closingValue), "Closing stock value");
    c += card(40 + (cardW + 14) * 2, 620, cardW, String(inventory.reorder.length), "Items to reorder");
    let y = 592;
    if (closing) {
      y -= 34;
      c += rectOp(40, y, 515, 26, PANEL, STROKE);
      c += textOp(54, y + 9, 10.5, true, WHITE, trunc(`Submitted by ${closing.submitted_by_name || "Staff"} on ${closing.business_date || ""} | Variance ${money(closing.variance_value)}`, 86));
    }
    y -= 36;
    c += textOp(40, y, 13, true, ACCENT, "CATEGORIES IN THIS REPORT");
    y -= 14;
    c += rectOp(40, y - 2, 515, 1.5, STROKE, null);
    y -= 26;
    for (const cs of catStats.slice(0, 22)) {
      c += textOp(48, y, 11, false, WHITE, trunc(cs.name, 40));
      c += rightText(547, y, 11, false, GREY, `${cs.rows.length} items | ${money(cs.value)}${cs.reorder ? ` | ${cs.reorder} reorder` : ""}`);
      y -= 18;
    }
    if (catStats.length > 22) {
      c += textOp(48, y, 10, false, DARKGREY, `...and ${catStats.length - 22} more categories`);
    }
    streams.push(c);
  }

  // Category slides
  let pageNum = 1;
  for (const cs of catStats) {
    let remainingRows = [...cs.rows];
    let firstChunk = true;
    while (remainingRows.length || firstChunk) {
      pageNum += 1;
      const capacity = firstChunk ? ROWS_FIRST : ROWS_NEXT;
      const chunk = remainingRows.slice(0, capacity);
      remainingRows = remainingRows.slice(capacity);
      let c = pageFrame(pageNum, totalPages);
      c += textOp(40, 796, 24, true, WHITE, trunc(cs.name.toUpperCase(), 38));
      c += textOp(40, 773, 11, true, ACCENT, firstChunk ? "CATEGORY" : "CATEGORY (CONTINUED)");
      c += textOp(40, 752, 11, false, GREY, `${cs.rows.length} items | ${money(cs.value)} | ${cs.reorder} to reorder`);
      c += rectOp(40, 738, 515, 1.5, STROKE, null);
      c += tableHead(722);
      const rendered = itemRows(chunk, 716);
      c += rendered.c;
      let y = rendered.y;
      if (!chunk.length) {
        c += textOp(48, y - 18, 10.5, false, GREY, "No items in this category.");
      }
      const catReorder = cs.rows.filter((r) => r.quantity <= r.threshold);
      if (!remainingRows.length && catReorder.length) {
        y -= 30;
        c += textOp(40, y, 12, true, RED, "REORDER FROM THIS CATEGORY");
        y -= 20;
        for (const r of catReorder.slice(0, 10)) {
          c += textOp(48, y, 10.5, true, RED, trunc(`! ${r.name} - ${r.quantity} ${r.unit} remaining (threshold ${r.threshold})`, 88));
          y -= 16;
        }
        if (catReorder.length > 10) {
          c += textOp(48, y, 10.5, false, GREY, `...and ${catReorder.length - 10} more below reorder level`);
        }
      }
      streams.push(c);
      firstChunk = false;
      if (!remainingRows.length) break;
    }
  }

  streams.forEach((content) => {
    const contentId = addObj(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R /F2 ${fontBoldId} 0 R >> >> >>`
    );
    pageIds.push(pageId);
  });

  objects[catalogId - 1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  objects.forEach((body, idx) => {
    offsets.push(pdf.length);
    pdf += `${idx + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return pdf;
}

// ---------------------------------------------------------------------------
// Customer review reports (daily / weekly / monthly)
// Combines POS feedback (pos_feedback) and guest questionnaire responses.
// ---------------------------------------------------------------------------
type ReviewItem = {
  id: string;
  source: string;
  createdAt: string;
  customer: string;
  rating: number;
  comment: string;
  channel: string;
};

function parsePosFeedbackComment(raw: unknown) {
  const text = String(raw || "");
  const method = text.match(/\[Method:\s*([^\]]+)\]/i)?.[1]?.trim() || "";
  const ticket = text.match(/\[Ticket:\s*([^\]]+)\]/i)?.[1]?.trim() || "";
  const comment = text.replace(/\[Method:[^\]]*\]/gi, "").replace(/\[Ticket:[^\]]*\]/gi, "").trim();
  return {
    channel: method || "POS feedback",
    ticket,
    comment: /^no comment\.?$/i.test(comment) ? "" : comment,
  };
}

function normalizePosFeedback(row: Record<string, any>): ReviewItem {
  const parsed = parsePosFeedbackComment(row.comment);
  const rating = Number(row.rating);
  return {
    id: String(row.id || `pos-${row.created_at}`),
    source: "POS feedback",
    createdAt: String(row.created_at || ""),
    customer: String(row.customer_name || "Anonymous Guest").trim() || "Anonymous Guest",
    rating: Number.isFinite(rating) ? Math.max(0, Math.min(5, rating)) : 0,
    comment: parsed.comment,
    channel: parsed.channel,
  };
}

function normalizeQuestionnaireReview(row: Record<string, any>, form: Record<string, any> | undefined): ReviewItem {
  const answers = row.answers && typeof row.answers === "object" ? row.answers : {};
  const questions = Array.isArray(form?.questions) ? form.questions : [];
  const ratings: number[] = [];
  const comments: string[] = [];
  let channel = "";

  for (const q of questions) {
    const id = String(q?.id || "");
    const value = answers[id];
    if (value === undefined || value === null || value === "") continue;
    const type = String(q?.type || "").toLowerCase();
    if (type === "rating") {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 1 && n <= 5) ratings.push(n);
    } else if (type === "single_choice") {
      const s = String(value).trim();
      if (!channel && /dine|deliver|takeaway|pickup|walk|online|microsite/i.test(s)) channel = s;
    } else if (type === "long_text" || type === "text") {
      const s = String(value).trim();
      if (s) comments.push(s);
    }
  }

  if (!ratings.length) {
    // Fallback for older/custom forms without a typed rating question.
    for (const val of Object.values(answers)) {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 1 && n <= 5) ratings.push(n);
    }
  }
  const rating = ratings.length ? Math.round((ratings.reduce((s, r) => s + r, 0) / ratings.length) * 10) / 10 : 0;
  return {
    id: String(row.id || `form-${row.created_at}`),
    source: form?.title ? "Guest form" : "Guest form",
    createdAt: String(row.created_at || ""),
    customer: String(row.respondent_name || row.respondent_email || "Anonymous Guest").trim() || "Anonymous Guest",
    rating,
    comment: comments.join(" · ").trim(),
    channel: channel || "Guest feedback form",
  };
}

async function fetchReviewsForRange(
  restGet: (path: string) => Promise<{ ok: boolean; status: number; body: any }>,
  restaurantId: string,
  startIso: string,
  endIso: string
): Promise<ReviewItem[]> {
  const posParams = new URLSearchParams({
    restaurant_id: `eq.${restaurantId}`,
    select: "*",
    order: "created_at.desc",
    limit: "1000",
  });
  posParams.append("created_at", `gte.${startIso}`);
  posParams.append("created_at", `lte.${endIso}`);
  const posRes = await restGet(`/pos_feedback?${posParams.toString()}`);
  const posRows = posRes.ok && Array.isArray(posRes.body) ? posRes.body : [];

  const formsRes = await restGet(
    `/questionnaire_forms?restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=id,title,questions`
  );
  const forms: Array<Record<string, any>> = formsRes.ok && Array.isArray(formsRes.body) ? formsRes.body : [];
  const formById = new Map(forms.map((f) => [String(f.id), f]));

  let responseRows: Array<Record<string, any>> = [];
  if (forms.length) {
    const qParams = new URLSearchParams({
      restaurant_id: `eq.${restaurantId}`,
      select: "*",
      order: "created_at.desc",
      limit: "1000",
    });
    qParams.append("created_at", `gte.${startIso}`);
    qParams.append("created_at", `lte.${endIso}`);
    const qRes = await restGet(`/questionnaire_responses?${qParams.toString()}`);
    responseRows = qRes.ok && Array.isArray(qRes.body) ? qRes.body : [];
  }

  const combined = [
    ...posRows.map((r) => normalizePosFeedback(r)),
    ...responseRows.map((r) => normalizeQuestionnaireReview(r, formById.get(String(r.form_id)))),
  ];
  return combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

function summarizeReviews(reviews: ReviewItem[]) {
  const withRating = reviews.filter((r) => Number.isFinite(r.rating) && r.rating > 0);
  const total = withRating.length;
  const avg = total ? withRating.reduce((s, r) => s + r.rating, 0) / total : 0;
  const bad = withRating.filter((r) => r.rating <= 2);
  const good = withRating.filter((r) => r.rating >= 4);
  const neutral = withRating.filter((r) => r.rating > 2 && r.rating < 4);
  return { total, avg, bad, good, neutral };
}

function reviewWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-KE", {
      timeZone: "Africa/Nairobi",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch (_) {
    return String(iso || "");
  }
}

function starsText(rating: number): string {
  const full = Math.max(0, Math.min(5, Math.round(rating)));
  return "★".repeat(full) + "☆".repeat(5 - full);
}

function renderReviewListHtml(reviews: ReviewItem[], tone: "bad" | "good", maxItems = 20): string {
  if (!reviews.length) {
    return `<p style="margin:10px 0 0;color:#94a3b8;font-size:13px;">No ${tone === "bad" ? "bad/critical" : "good"} ratings in this range.</p>`;
  }
  const shown = reviews.slice(0, maxItems);
  const color = tone === "bad" ? "#fb7185" : "#34d399";
  const bg = tone === "bad" ? "#2a1219" : "#0f2a22";
  const border = tone === "bad" ? "#7f1d1d" : "#065f46";
  const rows = shown.map((r) => {
    const comment = r.comment ? esc(r.comment).replaceAll("\n", "<br>") : "<em style=\"color:#64748b;\">No comment provided.</em>";
    return `<tr><td style="padding:12px 14px;border-bottom:1px solid #1f2937;vertical-align:top;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td style="vertical-align:top;">
          <div style="color:#f8fafc;font-size:14px;font-weight:bold;">${esc(r.customer)}</div>
          <div style="color:#94a3b8;font-size:11px;margin-top:3px;">${esc(reviewWhen(r.createdAt))} · ${esc(r.channel)} · ${esc(r.source)}</div>
          <div style="color:#cbd5e1;font-size:13px;line-height:1.55;margin-top:7px;">${comment}</div>
        </td>
        <td style="width:78px;text-align:right;vertical-align:top;">
          <span style="display:inline-block;background:${bg};border:1px solid ${border};color:${color};border-radius:8px;padding:5px 8px;font-size:12px;font-weight:bold;white-space:nowrap;">${esc(starsText(r.rating))} ${r.rating.toFixed(r.rating % 1 ? 1 : 0)}/5</span>
        </td>
      </tr></table>
    </td></tr>`;
  }).join("");
  const more = reviews.length > shown.length
    ? `<p style="margin:8px 0 0;color:#94a3b8;font-size:12px;">…and ${reviews.length - shown.length} more ${tone === "bad" ? "bad" : "good"} rating(s) in the dashboard.</p>`
    : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0f172a;border:1px solid #1f2937;border-radius:10px;overflow:hidden;margin-top:8px;">${rows}</table>${more}`;
}

function buildReviewReportEmail(opts: {
  tenant: string;
  logoUrl: string | null;
  periodTitle: string;
  range: any;
  periodReviews: ReviewItem[];
  monthReviews: ReviewItem[];
  monthLabel: string;
}) {
  const { tenant, logoUrl, periodTitle, range, periodReviews, monthReviews, monthLabel } = opts;
  const p = summarizeReviews(periodReviews);
  const m = summarizeReviews(monthReviews);
  const isMonthly = range.period === "monthly";
  const isWeekly = range.period === "weekly";
  const monthHeading = monthLabel;

  const statCard = (label: string, value: string, color: string, sub: string) =>
    `<td width="25%" style="padding:4px;vertical-align:top;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0f172a;border:1px solid #1f2937;border-radius:10px;"><tr><td style="padding:14px 12px;">
      <div style="color:#94a3b8;font-size:10px;font-weight:bold;letter-spacing:1.2px;text-transform:uppercase;">${esc(label)}</div>
      <div style="color:${color};font-size:23px;font-weight:bold;margin-top:5px;">${esc(value)}</div>
      <div style="color:#64748b;font-size:11px;margin-top:3px;">${esc(sub)}</div>
    </td></tr></table></td>`;

  const periodHeading = isMonthly
    ? `for ${monthHeading}`
    : range.period === "daily"
      ? `for ${range.label}`
      : `for the week (${range.label})`;

  const monthOverviewHtml = isWeekly
    ? `<tr><td style="padding:8px 0 0;">
        <div style="color:#f59e0b;font-size:12px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;margin:18px 0 4px;">Month overview — ${esc(monthHeading)}</div>
        <div style="color:#cbd5e1;font-size:13px;line-height:1.6;">Month-to-date across POS feedback and guest forms: <strong style="color:#fff;">${m.total}</strong> review(s), average <strong style="color:#fbbf24;">${m.avg ? m.avg.toFixed(1) : "0.0"}/5</strong> — <strong style="color:#fb7185;">${m.bad.length} bad</strong> (1–2★) and <strong style="color:#34d399;">${m.good.length} good</strong> (4–5★).</div>
        <div style="color:#fb7185;font-size:12px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;margin:16px 0 0;">Bad ratings for ${esc(monthHeading)} (${m.bad.length})</div>
        ${renderReviewListHtml(m.bad, "bad", 15)}
        <div style="color:#34d399;font-size:12px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;margin:18px 0 0;">Good ratings for ${esc(monthHeading)} (${m.good.length})</div>
        ${renderReviewListHtml(m.good, "good", 25)}
      </td></tr>`
    : isMonthly
      ? ""
      : `<tr><td style="padding:6px 0 0;color:#94a3b8;font-size:12px;line-height:1.5;">Month-to-date (${esc(monthHeading)}): <strong style="color:#cbd5e1;">${m.total}</strong> review(s) · <strong style="color:#fb7185;">${m.bad.length} bad</strong> · <strong style="color:#34d399;">${m.good.length} good</strong> · average ${m.avg ? m.avg.toFixed(1) : "0.0"}/5.</td></tr>`;

  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#0b1220;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b1220;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#111827;border:1px solid #1f2937;border-radius:14px;overflow:hidden;">
<tr><td style="height:6px;background:#F59E0B;"></td></tr>
<tr><td style="padding:24px 28px 8px;text-align:center;">
${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(tenant)}" height="56" style="height:56px;width:auto;display:block;margin:0 auto 10px;" />` : ""}
<div style="color:#f59e0b;font-size:11px;font-weight:bold;letter-spacing:2.5px;text-transform:uppercase;">${esc(periodTitle)} customer review report</div>
<div style="color:#ffffff;font-size:24px;font-weight:bold;margin-top:8px;">Customer Review Report</div>
<div style="color:#9ca3af;font-size:14px;margin-top:6px;">${esc(tenant)} · ${esc(range.label)}</div>
</td></tr>
<tr><td style="padding:14px 24px 4px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
${statCard("Reviews", String(p.total), "#f8fafc", "in this period")}
${statCard("Average", `${p.avg ? p.avg.toFixed(1) : "0.0"}/5`, "#fbbf24", "across valid ratings")}
${statCard("Bad ratings", String(p.bad.length), "#fb7185", "1–2★ — critical")}
${statCard("Good ratings", String(p.good.length), "#34d399", "4–5★ — positive")}
</tr></table>
</td></tr>
<tr><td style="padding:16px 28px 4px;">
<div style="color:#fb7185;font-size:13px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;">Bad / critical ratings ${esc(periodHeading)} (${p.bad.length})</div>
${renderReviewListHtml(p.bad, "bad", 15)}
<div style="color:#34d399;font-size:13px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;margin:22px 0 0;">Good ratings ${esc(periodHeading)} (${p.good.length})</div>
${renderReviewListHtml(p.good, "good", 25)}
</td></tr>
${monthOverviewHtml}
<tr><td style="padding:16px 28px 24px;color:#94a3b8;font-size:12px;line-height:1.6;">
Ratings of 1–2★ are highlighted as critical for the team to follow up. Ratings of 4–5★ are shown as good ratings. Reviews are collected from POS feedback and guest feedback forms; open the ManiPOS Feedback dashboard to reply or dig deeper.
</td></tr>
<tr><td style="padding:12px 28px;border-top:1px solid #1f2937;color:#6b7280;font-size:11px;text-align:center;">${esc(tenant)} · ${esc(periodTitle)} review report · ManiPOS</td></tr>
</table></td></tr></table></body></html>`;

  const textList = (list: ReviewItem[], label: string) => {
    if (!list.length) return [`${label}: none`];
    return [label, ...list.slice(0, 25).map((r) => `- ${r.customer} (${reviewWhen(r.createdAt)} · ${r.channel}) ${r.rating}/5 ${starsText(r.rating)}${r.comment ? ` — ${r.comment}` : ""}`)];
  };
  const text = [
    `${periodTitle} Customer Review Report — ${tenant} (${range.label})`,
    `Reviews: ${p.total} · Average: ${p.avg ? p.avg.toFixed(1) : "0.0"}/5 · Bad (1–2★): ${p.bad.length} · Good (4–5★): ${p.good.length}`,
    ...textList(p.bad, `Bad / critical ratings ${periodHeading}`),
    ...textList(p.good, `Good ratings ${periodHeading}`),
    ...(isWeekly
      ? [
          `Month overview — ${monthHeading}: ${m.total} reviews, average ${m.avg ? m.avg.toFixed(1) : "0.0"}/5, ${m.bad.length} bad, ${m.good.length} good`,
          ...textList(m.bad, `Bad ratings for ${monthHeading}`),
          ...textList(m.good, `Good ratings for ${monthHeading}`),
        ]
      : []),
  ].join("\n");

  return {
    subject: `${periodTitle} Review Report — ${tenant} (${range.label})`,
    html,
    text,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed" }, 405);

  const cronSecret = Deno.env.get("CRON_SECRET") || "";
  if (cronSecret) {
    const auth = req.headers.get("Authorization") || "";
    if (auth !== `Bearer ${cronSecret}`) return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return jsonResponse({ ok: false, error: "Server configuration error" }, 500);

  const restGet = (path: string) =>
    fetch(`${supabaseUrl}/rest/v1${path}`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    }).then(async (r) => ({ ok: r.ok, status: r.status, body: await r.json().catch(() => null) }));
  const restPatch = (path: string, payload: unknown) =>
    fetch(`${supabaseUrl}/rest/v1${path}`, {
      method: "PATCH",
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(payload),
    }).then(async (r) => ({ ok: r.ok, status: r.status }));

  try {
    const body = await req.json().catch(() => ({}));
    const closingOnly = body?.closing_stock_only === true;
    const range = resolvePeriod(body?.period, body?.date ? String(body.date) : null);
    const periodTitle = range.period === "weekly" ? "Weekly" : range.period === "monthly" ? "Monthly" : "Daily";

    let subscriberQuery = "/report_subscribers?select=*&is_active=eq.true";
    if (body?.restaurant_id) subscriberQuery += `&restaurant_id=eq.${encodeURIComponent(String(body.restaurant_id))}`;
    const subRes = await restGet(subscriberQuery);
    if (!subRes.ok) return jsonResponse({ ok: false, error: "Could not load subscribers" }, 500);
    const subscriberRows: Array<Record<string, any>> = Array.isArray(subRes.body) ? subRes.body : [];

    const restaurantIds = Array.from(new Set(subscriberRows.map((r) => String(r.restaurant_id))));
    if (body?.restaurant_id && !restaurantIds.includes(String(body.restaurant_id))) {
      restaurantIds.push(String(body.restaurant_id));
    }
    const tenants = new Map<string, Record<string, any>>();
    for (const id of restaurantIds) {
      const [rRes, sRes] = await Promise.all([
        restGet(`/restaurants?id=eq.${encodeURIComponent(id)}&select=id,name,logo_url,report_admin_email&limit=1`),
        restGet(`/restaurant_settings?restaurant_id=eq.${encodeURIComponent(id)}&select=logo_url,brand_accent_color&limit=1`),
      ]);
      const r = rRes.ok && Array.isArray(rRes.body) && rRes.body[0] ? rRes.body[0] : { id, name: id };
      const s = sRes.ok && Array.isArray(sRes.body) && sRes.body[0] ? sRes.body[0] : {};
      tenants.set(id, { ...r, settings_logo_url: s.logo_url || null, brand_accent_color: s.brand_accent_color || null });
    }

    const byRestaurant = new Map<string, Array<Record<string, any>>>();
    subscriberRows.forEach((row) => {
      const id = String(row.restaurant_id);
      const arr = byRestaurant.get(id) || [];
      arr.push(row);
      byRestaurant.set(id, arr);
    });
    // Ensure tenants with only a fallback admin email still get reports.
    for (const id of restaurantIds) {
      if (!byRestaurant.has(id)) byRestaurant.set(id, []);
      const tenant = tenants.get(id);
      const adminEmail = String(tenant?.report_admin_email || "").trim().toLowerCase();
      const subs = byRestaurant.get(id) || [];
      if (adminEmail && !subs.some((s) => String(s.email || "").toLowerCase() === adminEmail)) {
        subs.push({
          email: adminEmail,
          sales_report: true,
          commission_report: true,
          inventory_report: true,
          expenses_report: true,
          delivery_fee_report: true,
          daily_report: true,
          weekly_report: true,
          monthly_report: true,
        });
        byRestaurant.set(id, subs);
      }
    }

    const resendKey = Deno.env.get("RESEND_API_KEY");
    const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") || "ManiPOS Reports <reports@manipos.com>";
    let sent = 0;
    const failures: string[] = [];

    for (const [restaurantId, subs] of byRestaurant.entries()) {
      const tenant = tenants.get(restaurantId) || { name: restaurantId };
      const tenantName = String(tenant.name || restaurantId);
      const logoUrl = resolveLogoUrl(tenant.settings_logo_url || tenant.logo_url);
      const accentRaw = String(tenant.brand_accent_color || "").trim();
      const accent = /^#[0-9a-fA-F]{6}$/.test(accentRaw) ? accentRaw : "#F59E0B";

      const ordParams = new URLSearchParams({
        select: "*,items:pos_order_items(*)",
        restaurant_id: `eq.${restaurantId}`,
        limit: "5000",
      });
      ordParams.append("created_at", `gte.${range.startIso}`);
      ordParams.append("created_at", `lte.${range.endIso}`);
      const ordRes = await restGet(`/pos_orders?${ordParams.toString()}`);
      const orderList = ordRes.ok && Array.isArray(ordRes.body) ? ordRes.body : [];

      const invRes = await restGet(`/inventory_items?restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=*&limit=1000`);
      const inventoryList = invRes.ok && Array.isArray(invRes.body) ? invRes.body : [];

      const expParams = new URLSearchParams({ restaurant_id: `eq.${restaurantId}`, select: "*", limit: "1000" });
      expParams.append("date", `gte.${range.startDay}`);
      expParams.append("date", `lte.${range.endDay}`);
      const expRes = await restGet(`/expenses?${expParams.toString()}`);
      const expenseList = expRes.ok && Array.isArray(expRes.body) ? expRes.body : [];

      const dfOr = `fee_date.gte.${range.startDay},fee_date.lte.${range.endDay},date.gte.${range.startDay},date.lte.${range.endDay}`;
      const dfRes = await restGet(
        `/delivery_fees?restaurant_id=eq.${encodeURIComponent(restaurantId)}&or=(${encodeURIComponent(dfOr)})&select=*&limit=1000`
      );
      const deliveryFeeList = dfRes.ok && Array.isArray(dfRes.body) ? dfRes.body : [];

      let closing: Record<string, any> | null = null;
      const csRes = await restGet(
        `/closing_stock_submissions?restaurant_id=eq.${encodeURIComponent(restaurantId)}&business_date=gte.${range.startDay}&business_date=lte.${range.endDay}&status=eq.submitted&order=business_date.desc&limit=1&select=*`
      );
      if (csRes.ok && Array.isArray(csRes.body) && csRes.body[0]) closing = csRes.body[0];

      const sales = computeSales(orderList);
      const commission = computeCommission(orderList);
      const inventory = computeInventory(inventoryList);
      const expenses = computeExpenses(expenseList);
      const deliveryFees = computeDeliveryFees(deliveryFeeList);

      let periodReviews: ReviewItem[] = [];
      let monthReviews: ReviewItem[] = [];
      let monthRange = range;
      if (!closingOnly) {
        periodReviews = await fetchReviewsForRange(restGet, restaurantId, range.startIso, range.endIso);
        if (range.period === "monthly") {
          monthReviews = periodReviews;
          monthRange = range;
        } else {
          monthRange = resolvePeriod("monthly", range.endDay);
          monthReviews = await fetchReviewsForRange(restGet, restaurantId, monthRange.startIso, monthRange.endIso);
        }
      }

      const nowEat = new Date(Date.now() + 3 * 60 * 60 * 1000);
      const currentEatHour = String(nowEat.getUTCHours()).padStart(2, "0");
      const freqKey = `${range.period}_report`;

      const sendResend = async (payload: Record<string, unknown>) => {
        const resp = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        return resp;
      };

      for (const sub of subs) {
        if (!closingOnly && sub[freqKey] === false) continue;
        if (body?.respect_schedule === true && sub.report_send_time) {
          const targetHour = String(sub.report_send_time).slice(0, 2);
          if (targetHour && targetHour !== currentEatHour) continue;
        }
        const flags = closingOnly
          ? { sales: false, commission: false, inventory: true, expenses: false, deliveryFees: false }
          : {
              sales: sub.sales_report !== false,
              commission: sub.commission_report !== false,
              inventory: sub.inventory_report === true,
              expenses: sub.expenses_report === true,
              deliveryFees: sub.delivery_fee_report === true,
            };
        const hasSales = flags.sales || flags.commission || flags.expenses || flags.deliveryFees;
        const hasInventory = flags.inventory;
        const hasReviewReport = !closingOnly && (range.period !== "daily" || periodReviews.length > 0);
        if (!hasSales && !hasInventory && !hasReviewReport) continue;

        if (!resendKey) {
          failures.push(`${sub.email}: RESEND_API_KEY not configured`);
          continue;
        }

        const baseOpts = { tenant: tenantName, logoUrl, accent, periodLabel: range.label, periodTitle, sales, commission, inventory, closing, expenses, deliveryFees };

        // 1) Sales report email (deck-style HTML) — sent first.
        if (hasSales) {
          const salesFlags = { ...flags, inventory: false };
          const reportOpts = { ...baseOpts, flags: salesFlags };
          try {
            const resp = await sendResend({
              from: fromEmail,
              to: [sub.email],
              subject: `${periodTitle} Sales Report — ${tenantName} (${range.label})`,
              html: buildHtmlReport(reportOpts),
              text: buildTextReport(reportOpts),
            });
            if (resp.ok) sent += 1;
            else {
              const detail = await resp.text().catch(() => "");
              failures.push(`${sub.email} (sales): Resend ${resp.status} ${detail.slice(0, 200)}`);
            }
          } catch (e) {
            failures.push(`${sub.email} (sales): ${e instanceof Error ? e.message : "send failed"}`);
          }
        }

        // 2) Kitchen / inventory report email immediately after, with the
        //    full closing-stock listing attached as a PDF.
        if (hasInventory) {
          const invFlags = { sales: false, commission: false, inventory: true, expenses: false, deliveryFees: false };
          const reportOpts = { ...baseOpts, flags: invFlags };
          const pdfB64 = toBase64(buildKitchenPdf({ tenant: tenantName, periodTitle, periodLabel: range.label, inventory, closing, accent }));
          const subject = closingOnly
            ? `Closing Stock Submitted — ${tenantName} (${closing?.business_date || range.endDay})`
            : `${periodTitle} Kitchen Report — Closing Stock (PDF) — ${tenantName} (${range.label})`;
          try {
            const resp = await sendResend({
              from: fromEmail,
              to: [sub.email],
              subject,
              html: buildHtmlReport(reportOpts),
              text: buildTextReport(reportOpts),
              attachments: [{ filename: `kitchen-report-${range.endDay}.pdf`, content: pdfB64 }],
            });
            if (resp.ok) {
              sent += 1;
              if (closing && closing.id && closingOnly) {
                await restPatch(
                  `/closing_stock_submissions?id=eq.${encodeURIComponent(String(closing.id))}`,
                  { email_sent_at: new Date().toISOString() }
                ).catch(() => null);
              }
            } else {
              const detail = await resp.text().catch(() => "");
              failures.push(`${sub.email} (kitchen): Resend ${resp.status} ${detail.slice(0, 200)}`);
            }
          } catch (e) {
            failures.push(`${sub.email} (kitchen): ${e instanceof Error ? e.message : "send failed"}`);
          }
        }

        // 3) Customer review report email (daily / weekly / monthly).
        // Daily sends only when reviews were recorded; weekly/monthly always
        // send so management sees bad vs good ratings for the month.
        if (hasReviewReport) {
          try {
            const reviewEmail = buildReviewReportEmail({
              tenant: tenantName,
              logoUrl,
              periodTitle,
              range,
              periodReviews,
              monthReviews,
              monthLabel: monthRange.label,
            });
            const resp = await sendResend({
              from: fromEmail,
              to: [sub.email],
              subject: reviewEmail.subject,
              html: reviewEmail.html,
              text: reviewEmail.text,
            });
            if (resp.ok) sent += 1;
            else {
              const detail = await resp.text().catch(() => "");
              failures.push(`${sub.email} (reviews): Resend ${resp.status} ${detail.slice(0, 200)}`);
            }
          } catch (e) {
            failures.push(`${sub.email} (reviews): ${e instanceof Error ? e.message : "send failed"}`);
          }
        }
      }
    }

    return jsonResponse({ ok: true, period: range.period, label: range.label, restaurants: byRestaurant.size, sent, failures });
  } catch (err) {
    return jsonResponse({ ok: false, error: err instanceof Error ? err.message : "Unexpected error" }, 500);
  }
});
