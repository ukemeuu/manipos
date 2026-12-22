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
    unit: String(i.unit || "units"),
    quantity: num(i.quantity),
    threshold: num(i.reorder_threshold),
    value: num(i.quantity) * num(i.unit_cost || i.cost_price),
  }));
  const closingValue = withValue.reduce((s, i) => s + i.value, 0);
  const reorder = withValue.filter((i) => i.quantity <= i.threshold);
  return { lines: withValue.length, closingValue, reorder };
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

      const nowEat = new Date(Date.now() + 3 * 60 * 60 * 1000);
      const currentEatHour = String(nowEat.getUTCHours()).padStart(2, "0");
      const freqKey = `${range.period}_report`;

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
        const reportOpts = { tenant: tenantName, logoUrl, accent, periodLabel: range.label, periodTitle, sales, commission, inventory, closing, expenses, deliveryFees, flags };
        const html = buildHtmlReport(reportOpts);
        const text = buildTextReport(reportOpts);
        const subject = closingOnly
          ? `Closing Stock Submitted — ${tenantName} (${closing?.business_date || range.endDay})`
          : `${periodTitle} Report — ${tenantName} (${range.label})`;

        if (!resendKey) {
          failures.push(`${sub.email}: RESEND_API_KEY not configured`);
          continue;
        }
        try {
          const resp = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({ from: fromEmail, to: [sub.email], subject, html, text }),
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
            failures.push(`${sub.email}: Resend ${resp.status} ${detail.slice(0, 240)}`);
          }
        } catch (e) {
          failures.push(`${sub.email}: ${e instanceof Error ? e.message : "send failed"}`);
        }
      }
    }

    return jsonResponse({ ok: true, period: range.period, label: range.label, restaurants: byRestaurant.size, sent, failures });
  } catch (err) {
    return jsonResponse({ ok: false, error: err instanceof Error ? err.message : "Unexpected error" }, 500);
  }
});
