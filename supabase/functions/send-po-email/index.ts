const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-tenant-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const money = (v: unknown) => `KES ${Math.round(Number(v) || 0).toLocaleString("en-KE")}`;
const esc = (v: unknown) =>
  String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ ok: false, error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return jsonResponse({ ok: false, error: "Server configuration error" }, 500);
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  const restGet = (path: string) =>
    fetch(`${supabaseUrl}/rest/v1${path}`, { headers }).then(async (r) => ({
      ok: r.ok,
      status: r.status,
      body: await r.json().catch(() => null),
    }));

  try {
    const body = await req.json().catch(() => ({}));
    const restaurantId = String(body?.restaurant_id || "");
    const poId = String(body?.po_id || "");
    if (!restaurantId || !poId) return jsonResponse({ ok: false, error: "restaurant_id and po_id are required" }, 400);

    const poRes = await restGet(
      `/purchase_orders?id=eq.${encodeURIComponent(poId)}&restaurant_id=eq.${encodeURIComponent(restaurantId)}&select=*,items:purchase_order_items(*)&limit=1`
    );
    const po = poRes.ok && Array.isArray(poRes.body) && poRes.body[0] ? poRes.body[0] : null;
    if (!po) return jsonResponse({ ok: false, error: "Purchase order not found" }, 404);

    const restRes = await restGet(`/restaurants?id=eq.${encodeURIComponent(restaurantId)}&select=name,logo_url,report_admin_email&limit=1`);
    const restaurant = restRes.ok && Array.isArray(restRes.body) && restRes.body[0] ? restRes.body[0] : { name: "Your restaurant" };
    const tenantName = String(restaurant.name || "Your restaurant");

    const supRes = await restGet(
      `/suppliers?restaurant_id=eq.${encodeURIComponent(restaurantId)}&name=ilike.${encodeURIComponent(String(po.supplier_name || ""))}&select=name,email,phone&limit=1`
    );
    const supplier = supRes.ok && Array.isArray(supRes.body) && supRes.body[0] ? supRes.body[0] : null;
    const supplierEmail = String(body?.supplier_email || supplier?.email || "").trim().toLowerCase();
    if (!supplierEmail || !supplierEmail.includes("@")) {
      return jsonResponse({ ok: false, error: `No email address on file for supplier "${po.supplier_name || "supplier"}". Add one in Inventory → Suppliers.` }, 400);
    }

    const resendKey = Deno.env.get("RESEND_API_KEY") || "";
    if (!resendKey) return jsonResponse({ ok: false, error: "RESEND_API_KEY not configured" }, 500);
    const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") || "ManiPOS Reports <reports@manipos.com>";

    const items: Array<Record<string, any>> = Array.isArray(po.items) ? po.items : [];
    const total = Number(po.total_cost || 0) || items.reduce((s, l) => s + Number(l.line_total || 0), 0);
    const orderDate = String(po.order_date || po.created_at || "").slice(0, 10);
    const expectedDate = po.expected_date ? String(po.expected_date).slice(0, 10) : "";
    const logoRaw = String(restaurant.logo_url || "").trim();
    const logoUrl = logoRaw.startsWith("http") ? logoRaw : logoRaw ? `https://manipos.com/${logoRaw.replace(/^\//, "")}` : null;

    const rowsHtml = items
      .map(
        (l, i) =>
          `<tr><td style="padding:7px 10px;border-bottom:1px solid #e5e7eb;color:#374151;font-size:13px;">${i + 1}. ${esc(l.item_name)} — ${esc(l.ordered_qty)} ${esc(l.unit || "")}</td><td style="padding:7px 10px;border-bottom:1px solid #e5e7eb;color:#111827;font-size:13px;text-align:right;">${money(l.line_total)}</td></tr>`
      )
      .join("");
    const html = `<!doctype html><html><body style="margin:0;padding:0;background:#0d0d0d;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0d0d0d;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" style="max-width:640px;width:100%;background:#111111;border:1px solid #262626;border-radius:14px;overflow:hidden;">
<tr><td style="height:6px;background:#F59E0B;"></td></tr>
<tr><td style="padding:26px 32px 6px;text-align:center;">
${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(tenantName)}" height="64" style="height:64px;width:auto;display:block;margin:0 auto 10px;" />` : ""}
<div style="color:#f59e0b;font-size:12px;font-weight:bold;letter-spacing:3px;text-transform:uppercase;">Purchase Order ${esc(po.po_number || "")}</div>
<div style="color:#ffffff;font-size:26px;font-weight:bold;margin-top:8px;">${esc(tenantName)}</div>
<div style="color:#a3a3a3;font-size:14px;margin-top:6px;">Order date ${esc(orderDate)}${expectedDate ? ` · Expected delivery ${esc(expectedDate)}` : ""}</div>
</td></tr>
<tr><td style="padding:14px 32px 4px;color:#d4d4d4;font-size:14px;line-height:1.6;">Dear ${esc(po.supplier_name || "Supplier")}, please find our purchase order below (PDF attached). Kindly confirm availability and delivery timeline. Thank you.</td></tr>
<tr><td style="padding:10px 32px 6px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#1c1c1c;border:1px solid #2a2a2a;border-radius:10px;">${rowsHtml}<tr><td style="padding:9px 10px;color:#fbbf24;font-size:14px;font-weight:bold;">TOTAL</td><td style="padding:9px 10px;color:#fbbf24;font-size:14px;font-weight:bold;text-align:right;">${money(total)}</td></tr></table></td></tr>
<tr><td style="padding:6px 32px 24px;color:#a3a3a3;font-size:12px;line-height:1.6;">${body?.pdf_base64 ? "The purchase order PDF is attached for your records." : ""} Reference: ${esc(po.po_number || poId)}</td></tr>
<tr><td style="padding:12px 32px;border-top:1px solid #262626;color:#737373;font-size:11px;text-align:center;">${esc(tenantName)} · Purchase Order ${esc(po.po_number || "")}</td></tr>
</table></td></tr></table></body></html>`;
    const text = [
      `Purchase Order ${po.po_number || ""} — ${tenantName}`,
      `Supplier: ${po.supplier_name || ""}`,
      `Order date: ${orderDate}${expectedDate ? ` | Expected delivery: ${expectedDate}` : ""}`,
      "",
      ...items.map((l, i) => `${i + 1}. ${l.item_name} — ${l.ordered_qty} ${l.unit || ""} = ${money(l.line_total)}`),
      "",
      `TOTAL: ${money(total)}`,
      body?.pdf_base64 ? "Purchase order PDF attached." : "",
    ].join("\n");

    const attachments = body?.pdf_base64
      ? [{ filename: String(body.pdf_filename || `${po.po_number || "purchase-order"}.pdf`), content: String(body.pdf_base64) }]
      : undefined;

    const sendTo = async (to: string) => {
      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: fromEmail,
          to: [to],
          subject: `Purchase Order ${po.po_number || ""} — ${tenantName}`,
          html,
          text,
          ...(attachments ? { attachments } : {}),
        }),
      });
      return resp.ok;
    };

    let sent = 0;
    const failures: string[] = [];
    try {
      if (await sendTo(supplierEmail)) sent += 1;
      else failures.push(`${supplierEmail}: send failed`);
    } catch (e) {
      failures.push(`${supplierEmail}: ${e instanceof Error ? e.message : "send failed"}`);
    }

    const adminEmail = String(restaurant.report_admin_email || "").trim().toLowerCase();
    if (body?.copy_admin !== false && adminEmail && adminEmail !== supplierEmail) {
      try {
        if (await sendTo(adminEmail)) sent += 1;
        else failures.push(`${adminEmail}: admin copy failed`);
      } catch (e) {
        failures.push(`${adminEmail}: ${e instanceof Error ? e.message : "send failed"}`);
      }
    }

    return jsonResponse({ ok: true, sent, supplier_email: supplierEmail, failures });
  } catch (err) {
    return jsonResponse({ ok: false, error: err instanceof Error ? err.message : "Unexpected error" }, 500);
  }
});
