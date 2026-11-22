import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-tenant-id',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const jsonResponse = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const normalizeName = (val: unknown) =>
  String(val || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

function inspectSupabaseKeyRole(rawKey: string): string {
  const clean = String(rawKey || '').trim();
  if (clean.startsWith('sb_publishable_')) return 'publishable';
  if (clean.startsWith('sb_secret_')) return 'secret';
  const parts = clean.split('.');
  if (parts.length === 3) {
    try {
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const payload = JSON.parse(atob(padded));
      return String(payload?.role || 'unknown');
    } catch {
      return 'unknown';
    }
  }
  return 'unknown';
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    if (!supabaseUrl || !serviceKey) {
      return jsonResponse({ ok: false, error: 'Server configuration error' }, 500);
    }

    const pojServiceKey = (Deno.env.get('POJ_SERVICE_ROLE_KEY') || '').trim();
    if (!pojServiceKey) {
      return jsonResponse({
        ok: false,
        missingSecret: true,
        error: 'POJ_SERVICE_ROLE_KEY secret is not configured.',
      });
    }

    const keyRole = inspectSupabaseKeyRole(pojServiceKey);
    if (keyRole === 'anon' || keyRole === 'publishable') {
      return jsonResponse({
        ok: false,
        wrongKeyRole: keyRole,
        error: `POJ_SERVICE_ROLE_KEY is a public "${keyRole}" key. Set the POJ project's secret service_role key instead.`,
      });
    }

    const body = await req.json().catch(() => ({}));
    const rawRestaurantId = String(body.restaurant_id || '').trim();
    const rawSlug = String(body.tenant_slug || '').trim().toLowerCase();
    const startIso = body.startIso ? String(body.startIso).trim() : null;
    const endIso = body.endIso ? String(body.endIso).trim() : null;
    const limit = Math.min(500, Math.max(1, Number(body.limit) || 200));
    const includeCatalog = Boolean(body.includeCatalog);
    const syncToManiPos = body.syncToManiPos !== false;

    const maniAdmin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    let restaurantId = rawRestaurantId;
    if (!restaurantId && rawSlug) {
      const { data: rest } = await maniAdmin
        .from('restaurants')
        .select('id')
        .eq('slug', rawSlug)
        .maybeSingle();
      if (rest?.id) restaurantId = rest.id;
    }

    if (!restaurantId) {
      return jsonResponse({ ok: false, error: 'restaurant_id or tenant_slug is required' }, 400);
    }

    const { data: linkRow, error: linkErr } = await maniAdmin
      .from('restaurant_poj_links')
      .select('restaurant_id, poj_supabase_url, link_auth_enabled')
      .eq('restaurant_id', restaurantId)
      .maybeSingle();

    if (linkErr || !linkRow || linkRow.link_auth_enabled === false) {
      return jsonResponse({
        ok: false,
        notLinked: true,
        error: 'No active POJ link configured for this restaurant.',
      });
    }

    const pojBaseUrl = String(linkRow.poj_supabase_url || '').replace(/\/+$/, '');
    if (!pojBaseUrl.startsWith('https://')) {
      return jsonResponse({ ok: false, error: 'Invalid poj_supabase_url on link row' }, 400);
    }

    const pojHeaders = {
      apikey: pojServiceKey,
      Authorization: `Bearer ${pojServiceKey}`,
      'Content-Type': 'application/json',
    };

    // List all staff_access rows for this restaurant (bypasses revoke-all RLS for owner/email sessions)
    if (body.action === 'list_staff') {
      const { data: staffRows, error: sErr } = await maniAdmin
        .from('staff_access')
        .select('*')
        .eq('restaurant_id', restaurantId)
        .order('name');
      if (sErr) return jsonResponse({ ok: false, error: sErr.message }, 500);
      const safeRows = (staffRows || []).map(({ pin_hash: _ph, pin_code: _pc, ...rest }) => ({
        ...rest,
        has_pin: Boolean(_ph || _pc),
      }));
      return jsonResponse({ ok: true, staff: safeRows });
    }

    // Create or update a staff_access row for this restaurant
    if (body.action === 'save_staff' && body.staff && typeof body.staff === 'object') {
      const st = body.staff as Record<string, unknown>;
      const patch: Record<string, unknown> = {
        restaurant_id: restaurantId,
        name: String(st.name || 'Staff').trim(),
      };
      if (st.email !== undefined) {
        patch.email = st.email ? String(st.email).trim().toLowerCase() : null;
      }
      if (st.role !== undefined) {
        patch.role = String(st.role || 'cashier').toLowerCase();
      }
      if (st.permissions !== undefined) {
        patch.permissions = Array.isArray(st.permissions) ? st.permissions : null;
      }
      if (st.pin && String(st.pin).trim().length >= 4) {
        patch.pin_code = String(st.pin).trim();
      }
      if (st.id) {
        const { data: upd, error: uErr } = await maniAdmin
          .from('staff_access')
          .update(patch)
          .eq('id', String(st.id))
          .eq('restaurant_id', restaurantId)
          .select('*')
          .single();
        if (uErr) return jsonResponse({ ok: false, error: uErr.message }, 400);
        const { pin_hash: _ph, pin_code: _pc, ...safeUpd } = upd as Record<string, unknown>;
        return jsonResponse({ ok: true, staff: { ...safeUpd, has_pin: Boolean(_ph || _pc) } });
      }
      const { data: ins, error: iErr } = await maniAdmin
        .from('staff_access')
        .insert([{
          email: null,
          role: 'cashier',
          permissions: null,
          ...patch,
          active: true,
        }])
        .select('*')
        .single();
      if (iErr) return jsonResponse({ ok: false, error: iErr.message }, 400);
      const { pin_hash: _ph, pin_code: _pc, ...safeIns } = ins as Record<string, unknown>;
      return jsonResponse({ ok: true, staff: { ...safeIns, has_pin: Boolean(_ph || _pc) } });
    }

    // Sync all POJ staff (profiles + staff_access + staff_details) and their submitted HR requests
    if (body.action === 'sync_staff_and_hr') {
      const warnings: string[] = [];
      const fetchPojTable = async (table: string, optional = false) => {
        const resp = await fetch(`${pojBaseUrl}/rest/v1/${table}?select=*&limit=500`, { headers: pojHeaders });
        if (!resp.ok) {
          if (!(optional && resp.status === 404)) {
            warnings.push(`${table}: HTTP ${resp.status}`);
          }
          return [];
        }
        const json = await resp.json().catch(() => []);
        return Array.isArray(json) ? json : [];
      };

      const [pojProfiles, pojStaffDetails, pojTerminalPins] = await Promise.all([
        fetchPojTable('profiles'),
        fetchPojTable('staff_details', true),
        fetchPojTable('staff_access'),
      ]);

      const detailsByUid = new Map<string, Record<string, unknown>>();
      for (const d of pojStaffDetails) {
        const uid = String(d.user_id || d.id || '');
        if (uid) detailsByUid.set(uid, d);
      }

      const normRole = (r: unknown) => {
        const s = String(r || 'staff').toLowerCase().trim();
        if (['owner', 'super_admin', 'superadmin', 'admin'].includes(s)) return 'admin';
        if (['manager', 'branch_manager'].includes(s)) return 'manager';
        if (s === 'cashier') return 'cashier';
        if (s === 'waiter' || s === 'server') return 'waiter';
        if (s === 'chef' || s === 'kitchen') return 'chef';
        if (s === 'accountant') return 'accountant';
        return 'staff';
      };

      const { data: existingStaff } = await maniAdmin
        .from('staff_access')
        .select('id, name, email, source_poj_user_id, restaurant_id');

      const byPojUid = new Map<string, string>();
      const byEmail = new Map<string, string>();
      const byName = new Map<string, string>();
      for (const s of existingStaff || []) {
        if (s.restaurant_id !== restaurantId) continue;
        if (s.source_poj_user_id) byPojUid.set(String(s.source_poj_user_id), String(s.id));
        if (s.email) byEmail.set(String(s.email).toLowerCase(), String(s.id));
        if (s.name) byName.set(normalizeName(s.name), String(s.id));
      }

      let staffImported = 0;
      const candidateRows: Array<Record<string, unknown>> = [];

      for (const p of pojProfiles) {
        const statusLower = String(p.status || '').toLowerCase();
        if (statusLower === 'deleted') continue;
        const uid = String(p.id || p.user_id || '');
        const d = detailsByUid.get(uid) || {};
        const name = String(p.full_name || p.name || p.email || p.email_address || 'Staff').trim();
        const rawEmail = p.email || p.email_address;
        const email = rawEmail ? String(rawEmail).trim().toLowerCase() : null;
        const isActive = p.status ? statusLower === 'active' : p.is_active !== false;
        candidateRows.push({
          restaurant_id: restaurantId,
          source_poj_user_id: uid || null,
          name,
          email,
          role: normRole(p.role || d.role),
          phone: d.phone || p.phone_number || p.phone || null,
          staff_code: p.staff_id || d.staff_code || null,
          job_title: p.job_title || d.designation || d.job_title || d.department || null,
          title: p.title || null,
          gender: p.gender || null,
          avatar_url: p.avatar_url || null,
          annual_leave_limit: Number(p.annual_leave_limit ?? 21) || 21,
          sick_leave_limit: Number(p.sick_leave_limit ?? 15) || 15,
          emergency_contact_name: p.emergency_contact_name || null,
          emergency_contact_phone: p.emergency_contact_phone || null,
          active: isActive,
        });
      }

      for (const pinRow of pojTerminalPins) {
        const name = String(pinRow.name || pinRow.full_name || pinRow.email || 'Staff').trim();
        const email = pinRow.email ? String(pinRow.email).trim().toLowerCase() : null;
        const pinCode = pinRow.pin_code || pinRow.pin || null;
        const pinActive = pinRow.is_active !== undefined ? pinRow.is_active !== false : pinRow.active !== false;
        const already = candidateRows.find(
          (c) => !c.pin_code && ((email && c.email === email) || normalizeName(c.name) === normalizeName(name))
        );
        if (already) {
          if (pinRow.pin_hash) already.pin_hash = pinRow.pin_hash;
          if (pinCode) already.pin_code = String(pinCode);
          if (pinRow.role) already.role = normRole(pinRow.role);
          already.today_yesterday_only = Boolean(pinRow.today_yesterday_only);
          already.can_view_revenue_breakdown = pinRow.can_view_revenue_breakdown !== false;
        } else {
          candidateRows.push({
            restaurant_id: restaurantId,
            source_poj_user_id: pinRow.id ? String(pinRow.id) : null,
            name,
            email,
            role: normRole(pinRow.role),
            pin_hash: pinRow.pin_hash || null,
            pin_code: pinCode ? String(pinCode) : null,
            today_yesterday_only: Boolean(pinRow.today_yesterday_only),
            can_view_revenue_breakdown: pinRow.can_view_revenue_breakdown !== false,
            active: pinActive,
          });
        }
      }

      for (const row of candidateRows) {
        const existingId =
          (row.source_poj_user_id ? byPojUid.get(String(row.source_poj_user_id)) : null) ||
          (row.email ? byEmail.get(String(row.email).toLowerCase()) : null) ||
          byName.get(normalizeName(row.name));

        if (existingId) {
          await maniAdmin.from('staff_access').update(row).eq('id', existingId);
          if (row.source_poj_user_id) byPojUid.set(String(row.source_poj_user_id), existingId);
          staffImported += 1;
        } else {
          const { data: ins, error: insErr } = await maniAdmin
            .from('staff_access')
            .insert([row])
            .select('id')
            .maybeSingle();
          if (!insErr && ins?.id) {
            if (row.source_poj_user_id) byPojUid.set(String(row.source_poj_user_id), String(ins.id));
            if (row.email) byEmail.set(String(row.email).toLowerCase(), String(ins.id));
            byName.set(normalizeName(row.name), String(ins.id));
            staffImported += 1;
          } else if (insErr) {
            warnings.push(`staff ${row.name}: ${insErr.message}`);
          }
        }
      }

      const resolveStaffId = (r: Record<string, unknown>) => {
        const uid = String(r.user_id || r.staff_id || '');
        const em = String(r.staff_email || r.email || '').toLowerCase();
        const nm = normalizeName(r.staff_name || r.requester_name || r.full_name || r.name || '');
        return (uid ? byPojUid.get(uid) : null) || (em ? byEmail.get(em) : null) || (nm ? byName.get(nm) : null) || null;
      };

      const hrTables: Array<{ name: string; mapRow: (r: Record<string, unknown>) => Record<string, unknown> }> = [
        {
          name: 'leave_requests',
          mapRow: (r) => ({
            restaurant_id: restaurantId,
            source_poj_id: String(r.id),
            staff_id: resolveStaffId(r),
            staff_name: String(r.staff_name || r.requester_name || r.full_name || r.name || 'Staff'),
            staff_email: r.staff_email || r.email || null,
            leave_type: String(r.leave_type || 'annual').toLowerCase().includes('sick') ? 'Sick Leave' : 'Annual Leave',
            start_date: r.start_date || new Date().toISOString().slice(0, 10),
            end_date: r.end_date || r.start_date || new Date().toISOString().slice(0, 10),
            days_count: Number(r.days_count || r.days || 1),
            reason: r.reason || null,
            status: String(r.status || 'pending').toLowerCase(),
            created_at: r.created_at || new Date().toISOString(),
          }),
        },
        {
          name: 'loan_requests',
          mapRow: (r) => ({
            restaurant_id: restaurantId,
            source_poj_id: String(r.id),
            staff_id: resolveStaffId(r),
            staff_name: String(r.staff_name || r.requester_name || r.full_name || r.name || 'Staff'),
            staff_email: r.staff_email || r.email || null,
            amount: Number(r.amount || 0),
            reason: r.reason || null,
            repayment_months: Number(r.repayment_months || parseInt(String(r.repayment_plan || '3'), 10) || 3),
            status: String(r.status || 'pending').toLowerCase(),
            created_at: r.created_at || new Date().toISOString(),
          }),
        },
        {
          name: 'salary_advances',
          mapRow: (r) => ({
            restaurant_id: restaurantId,
            source_poj_id: String(r.id),
            staff_id: resolveStaffId(r),
            staff_name: String(r.staff_name || r.requester_name || r.full_name || r.name || 'Staff'),
            staff_email: r.staff_email || r.email || null,
            amount: Number(r.amount || 0),
            reason: r.reason || null,
            status: String(r.status || 'pending').toLowerCase(),
            created_at: r.created_at || new Date().toISOString(),
          }),
        },
        {
          name: 'overtime_claims',
          mapRow: (r) => ({
            restaurant_id: restaurantId,
            source_poj_id: String(r.id),
            staff_id: resolveStaffId(r),
            staff_name: String(r.staff_name || r.requester_name || r.full_name || r.name || 'Staff'),
            staff_email: r.staff_email || r.email || null,
            work_date: r.work_date || r.date || new Date().toISOString().slice(0, 10),
            hours: Number(r.hours || 1),
            reason: r.reason || null,
            status: String(r.status || 'pending').toLowerCase(),
            created_at: r.created_at || new Date().toISOString(),
          }),
        },
      ];

      let requestsImported = 0;
      let requestsUpdated = 0;
      for (const tbl of hrTables) {
        const srcRows = await fetchPojTable(tbl.name, tbl.name === 'overtime_claims');
        if (srcRows.length === 0) continue;
        const { data: existingRows } = await maniAdmin
          .from(tbl.name)
          .select('id, source_poj_id, staff_name, staff_id')
          .eq('restaurant_id', restaurantId);
        const existingByPojId = new Map<string, { id: string; staff_name?: string; staff_id?: string | null }>();
        for (const x of existingRows || []) {
          if (x.source_poj_id) existingByPojId.set(String(x.source_poj_id), x);
        }
        const toInsert = srcRows
          .filter((r) => !existingByPojId.has(String(r.id)))
          .map(tbl.mapRow);
        if (toInsert.length > 0) {
          const { error: hrErr } = await maniAdmin.from(tbl.name).insert(toInsert);
          if (hrErr) warnings.push(`${tbl.name}: ${hrErr.message}`);
          else requestsImported += toInsert.length;
        }
        for (const r of srcRows) {
          const ex = existingByPojId.get(String(r.id));
          if (!ex) continue;
          const mapped = tbl.mapRow(r);
          const needsRepair =
            !ex.staff_name ||
            ex.staff_name === 'Staff' ||
            (!ex.staff_id && mapped.staff_id);
          if (needsRepair) {
            const { error: updErr } = await maniAdmin
              .from(tbl.name)
              .update({
                staff_id: mapped.staff_id,
                staff_name: mapped.staff_name,
                staff_email: mapped.staff_email,
                ...(tbl.name === 'loan_requests' ? { repayment_months: mapped.repayment_months } : {}),
              })
              .eq('id', ex.id);
            if (!updErr) requestsUpdated += 1;
          }
        }
      }

      const { data: finalStaff } = await maniAdmin
        .from('staff_access')
        .select('*')
        .eq('restaurant_id', restaurantId)
        .order('name');
      const safeFinalStaff = (finalStaff || []).map(({ pin_hash: _ph, pin_code: _pc, ...rest }) => ({
        ...rest,
        has_pin: Boolean(_ph || _pc),
      }));

      return jsonResponse({ ok: true, staffImported, requestsImported, requestsUpdated, warnings, staff: safeFinalStaff });
    }

    // Fetch guest feedback directly from POJ Supabase
    if (body.action === 'fetch_feedback') {
      const fbResp = await fetch(`${pojBaseUrl}/rest/v1/pos_feedback?select=*&order=created_at.desc&limit=500`, {
        headers: pojHeaders,
      });
      if (!fbResp.ok) {
        return jsonResponse({ ok: false, error: `POJ feedback fetch failed (${fbResp.status})` });
      }
      const fbRows = await fbResp.json().catch(() => []);
      return jsonResponse({ ok: true, rows: Array.isArray(fbRows) ? fbRows : [] });
    }

    // Support direct order patch from PIN-authenticated staff (status / payment_method / payment_status)
    if (body.action === 'sync_inventory_and_pos') {
      const warnings: string[] = [];
      const fetchPoj = async (table: string) => {
        const resp = await fetch(`${pojBaseUrl}/rest/v1/${table}?select=*&limit=1000`, { headers: pojHeaders });
        if (!resp.ok) {
          warnings.push(`${table}: HTTP ${resp.status}`);
          return [];
        }
        const json = await resp.json().catch(() => []);
        return Array.isArray(json) ? json : [];
      };

      const [pojInv, pojPOs, pojExpenses] = await Promise.all([
        fetchPoj('inventory_items'),
        fetchPoj('purchase_orders'),
        fetchPoj('expenses'),
      ]);

      // 1. Suppliers (aggregated from POJ purchase_orders, inventory_items, and expenses)
      const supplierAggMap = new Map<string, { name: string; phone: string | null; category: string; source_poj_id: string }>();
      const addCandidateSupplier = (rawName: unknown, phone: unknown, category: unknown, srcId: string) => {
        const cleanName = String(rawName || '').trim();
        if (!cleanName || cleanName.toLowerCase() === 'supplier') return;
        const key = cleanName.toLowerCase();
        const existing = supplierAggMap.get(key);
        if (!existing) {
          supplierAggMap.set(key, {
            name: cleanName,
            phone: phone ? String(phone).trim() : null,
            category: category ? String(category).trim() : 'General',
            source_poj_id: srcId,
          });
        } else if (!existing.phone && phone) {
          existing.phone = String(phone).trim();
        }
      };
      for (const po of pojPOs) {
        addCandidateSupplier(po.supplier_name || po.supplier, po.supplier_phone, po.category, `po-${po.id}`);
      }
      for (const inv of pojInv) {
        addCandidateSupplier(inv.supplier_name || inv.supplier, inv.supplier_phone, inv.category, `inv-${inv.id}`);
      }
      for (const ex of pojExpenses) {
        addCandidateSupplier(ex.supplier || ex.vendor, null, ex.category, `exp-${ex.id}`);
      }

      let suppliersImported = 0;
      if (supplierAggMap.size > 0) {
        const { data: exSup } = await maniAdmin
          .from('suppliers')
          .select('id, name')
          .eq('restaurant_id', restaurantId);
        const byName = new Set((exSup || []).map((s) => String(s.name || '').trim().toLowerCase()));
        const toInsertSup = Array.from(supplierAggMap.values())
          .filter((s) => !byName.has(s.name.toLowerCase()))
          .map((s) => ({
            restaurant_id: restaurantId,
            name: s.name,
            phone: s.phone,
          }));
        if (toInsertSup.length > 0) {
          const { error: supErr } = await maniAdmin.from('suppliers').insert(toInsertSup);
          if (supErr) warnings.push(`suppliers insert: ${supErr.message}`);
          else suppliersImported = toInsertSup.length;
        }
      }

      // 2. Inventory Items
      let inventoryImported = 0;
      if (pojInv.length > 0) {
        const { data: exInv } = await maniAdmin
          .from('inventory_items')
          .select('id, source_poj_id, name')
          .eq('restaurant_id', restaurantId);
        const byPoj = new Set((exInv || []).map((x) => String(x.source_poj_id || '')));
        const byName = new Set((exInv || []).map((x) => String(x.name || '').trim().toLowerCase()));
        const toInsertInv = pojInv
          .filter((r) => !byPoj.has(String(r.id)) && !byName.has(String(r.name || '').trim().toLowerCase()))
          .map((r) => ({
            restaurant_id: restaurantId,
            source_poj_id: String(r.id),
            name: String(r.name || 'Item').trim(),
            category: r.category || 'Other',
            sku: r.sku || null,
            unit: r.unit || 'piece',
            quantity: Number(r.quantity ?? r.current_stock ?? 0),
            reorder_threshold: Number(r.reorder_threshold ?? r.reorder_level ?? 0),
            cost_price: Number(r.cost_price ?? r.unit_cost ?? 0),
            supplier: r.supplier || r.supplier_name || null,
            is_active: r.is_active !== false,
            created_at: r.created_at || new Date().toISOString(),
          }));
        if (toInsertInv.length > 0) {
          const { error: invErr } = await maniAdmin.from('inventory_items').insert(toInsertInv);
          if (invErr) warnings.push(`inventory_items insert: ${invErr.message}`);
          else inventoryImported = toInsertInv.length;
        }
      }

      // 3. Purchase Orders
      let purchaseOrdersImported = 0;
      if (pojPOs.length > 0) {
        const { data: exPO } = await maniAdmin
          .from('purchase_orders')
          .select('id, source_poj_id, po_number')
          .eq('restaurant_id', restaurantId);
        const byPoj = new Set((exPO || []).map((x) => String(x.source_poj_id || '')));
        const byNum = new Set((exPO || []).map((x) => String(x.po_number || '').trim().toUpperCase()));
        const toInsertPO = pojPOs
          .filter((r) => {
            const num = String(r.po_number || `POJ-${String(r.id).slice(0, 6).toUpperCase()}`).trim().toUpperCase();
            return !byPoj.has(String(r.id)) && !byNum.has(num);
          })
          .map((r) => {
            const rawStatus = String(r.approval_status || r.status || 'ordered').toLowerCase();
            const normalizedStatus =
              rawStatus === 'received' ? 'received' :
                rawStatus === 'partial' ? 'partial' :
                  rawStatus === 'cancelled' || rawStatus === 'rejected' ? 'cancelled' :
                    rawStatus === 'draft' ? 'draft' : 'ordered';
            return {
              restaurant_id: restaurantId,
              source_poj_id: String(r.id),
              po_number: r.po_number || `POJ-${String(r.id).slice(0, 6).toUpperCase()}`,
              supplier_name: r.supplier_name || r.supplier || 'Supplier',
              status: normalizedStatus,
              total_cost: Number(r.total_cost || r.total_amount || 0),
              notes: r.notes || null,
              created_by: r.created_by || 'POJ Sync',
              created_at: r.created_at || new Date().toISOString(),
            };
          });
        if (toInsertPO.length > 0) {
          const { error: poErr } = await maniAdmin.from('purchase_orders').insert(toInsertPO);
          if (poErr) warnings.push(`purchase_orders insert: ${poErr.message}`);
          else purchaseOrdersImported = toInsertPO.length;
        }
      }

      return jsonResponse({
        ok: true,
        suppliersImported,
        inventoryImported,
        purchaseOrdersImported,
        totalPojSuppliers: supplierAggMap.size,
        totalPojInventory: pojInv.length,
        totalPojPOs: pojPOs.length,
        warnings,
      });
    }

    if (body.action === 'patch_order' && body.poj_order_id && body.patch && typeof body.patch === 'object') {
      const pojOrderId = String(body.poj_order_id).trim();
      const optionalCols = [
        'accepted_at',
        'kitchen_started_at',
        'kitchen_ready_at',
        'completed_at',
        'return_reason',
        'void_reason',
        'void_disposition',
        'payment_status',
        'mpesa_receipt_number',
        'paid_at',
        'sales_channel',
        'order_channel',
      ];
      let working: Record<string, unknown> = { ...(body.patch as Record<string, unknown>) };
      let lastStatus = 200;
      let lastErr = '';
      let updatedRows: unknown[] = [];

      for (let i = 0; i <= optionalCols.length; i += 1) {
        const pRes = await fetch(
          `${pojBaseUrl}/rest/v1/pos_orders?id=eq.${encodeURIComponent(pojOrderId)}`,
          {
            method: 'PATCH',
            headers: {
              ...pojHeaders,
              Prefer: 'return=representation',
            },
            body: JSON.stringify(working),
          }
        );
        if (pRes.ok) {
          updatedRows = ((await pRes.json().catch(() => [])) || []) as unknown[];
          lastErr = '';
          break;
        }
        lastStatus = pRes.status;
        lastErr = await pRes.text().catch(() => `HTTP ${pRes.status}`);
        const lowerMsg = lastErr.toLowerCase();
        const missingCol = optionalCols.find((col) => col in working && lowerMsg.includes(col));
        if (!missingCol) break;
        const next = { ...working };
        delete next[missingCol];
        working = next;
      }

      if (lastErr) {
        return jsonResponse({ ok: false, status: lastStatus, error: lastErr }, 200);
      }
      return jsonResponse({ ok: true, data: updatedRows });
    }

    const queryParts: string[] = [
      'select=*,items:pos_order_items(*)',
      'order=created_at.desc',
      `limit=${limit}`,
    ];
    if (startIso) queryParts.push(`created_at=gte.${encodeURIComponent(startIso)}`);
    if (endIso) queryParts.push(`created_at=lte.${encodeURIComponent(endIso)}`);

    const ordersRes = await fetch(`${pojBaseUrl}/rest/v1/pos_orders?${queryParts.join('&')}`, {
      headers: pojHeaders,
    });

    if (!ordersRes.ok) {
      const errText = await ordersRes.text().catch(() => '');
      return jsonResponse({
        ok: false,
        keyRole,
        error: `POJ REST query failed (${ordersRes.status}): ${errText.slice(0, 200)}`,
      });
    }

    const orders = ((await ordersRes.json()) || []) as Record<string, unknown>[];

    // If any returned POJ orders still have empty embedded items, query pos_order_items directly by order_id
    let itemsFallbackCount = 0;
    const missingOrderIds = orders
      .filter((o) => o?.id && (!Array.isArray(o.items) || o.items.length === 0))
      .map((o) => String(o.id));

    if (missingOrderIds.length > 0) {
      const itemsByOrderId = new Map<string, Record<string, unknown>[]>();
      for (let i = 0; i < missingOrderIds.length; i += 80) {
        const chunk = missingOrderIds.slice(i, i + 80);
        const itemRes = await fetch(
          `${pojBaseUrl}/rest/v1/pos_order_items?select=*&order_id=in.(${chunk.join(',')})&limit=2000`,
          { headers: pojHeaders }
        );
        if (itemRes.ok) {
          const itemList = ((await itemRes.json()) || []) as Record<string, unknown>[];
          for (const it of itemList) {
            const oid = String(it.order_id || '');
            if (!oid) continue;
            if (!itemsByOrderId.has(oid)) itemsByOrderId.set(oid, []);
            itemsByOrderId.get(oid)!.push(it);
            itemsFallbackCount++;
          }
        }
      }
      for (const o of orders) {
        const oid = String(o.id || '');
        if ((!Array.isArray(o.items) || o.items.length === 0) && itemsByOrderId.has(oid)) {
          o.items = itemsByOrderId.get(oid);
        }
      }
    }

    // Optional catalog & modifier export using service role
    let catalog: Record<string, unknown> | undefined;
    if (includeCatalog) {
      const fetchPojTable = async (tableName: string) => {
        try {
          const r = await fetch(`${pojBaseUrl}/rest/v1/${tableName}?select=*&limit=1000`, {
            headers: pojHeaders,
          });
          if (!r.ok) return [];
          return (await r.json()) || [];
        } catch {
          return [];
        }
      };
      const [pos_categories, pos_menu, menu_modifier_groups] = await Promise.all([
        fetchPojTable('pos_categories'),
        fetchPojTable('pos_menu'),
        fetchPojTable('menu_modifier_groups'),
      ]);
      catalog = { pos_categories, pos_menu, menu_modifier_groups };
    }

    // Best-effort upsert POJ orders + items into ManiPOS DB using ManiPOS's exact pos_orders / pos_order_items schema
    let syncedCount = 0;
    let syncedItemsCount = 0;
    const warnings: string[] = [];

    if (syncToManiPos && Array.isArray(orders) && orders.length > 0) {
      try {
        const orderRows = orders.map((o) => {
          const cashierStr = o.cashier_name ? String(o.cashier_name) : 'Staff';
          const rawChannel = o.order_channel ? String(o.order_channel) : 'Walk-in';
          const isMicro =
            cashierStr.toLowerCase().includes('microsite') ||
            cashierStr.toLowerCase().includes('self-service') ||
            rawChannel.toLowerCase().includes('microsite') ||
            rawChannel.toLowerCase().includes('online');
          const rawItems = Array.isArray(o.items) ? (o.items as Record<string, unknown>[]) : [];
          const snapshotItems = rawItems.map((it) => ({
            id: it.id ? String(it.id) : undefined,
            item_name: String(it.item_name || it.name || 'Item'),
            quantity: Math.max(1, Number(it.quantity ?? 1)),
            price: Number(it.price ?? it.unit_price ?? 0),
            instructions: it.instructions ? String(it.instructions) : null,
            modifiers: Array.isArray(it.modifiers) ? it.modifiers : [],
          }));
          return {
            restaurant_id: restaurantId,
            source_poj_id: String(o.id),
            ticket_number: o.ticket_number != null ? String(o.ticket_number) : '',
            customer_name: String(o.customer_name || o.guest_name || 'Walk-in Guest'),
            dining_option: String(o.dining_option || 'Dine In'),
            payment_method: o.payment_method ? String(o.payment_method) : 'Cash',
            payment_status: o.payment_status ? String(o.payment_status) : 'Pending',
            status: o.status ? String(o.status) : 'Pending',
            total_amount: Number(o.total_amount ?? o.total ?? 0),
            discount: Number(o.discount ?? 0),
            cashier_name: cashierStr,
            notes: o.notes ? String(o.notes) : null,
            brand: o.brand ? String(o.brand) : 'POT OF JOLLOF',
            order_channel: isMicro ? 'Online' : rawChannel,
            sales_channel: isMicro ? 'Microsite' : rawChannel,
            delivery_address: o.delivery_address ? String(o.delivery_address) : null,
            delivery_fee: Number(o.delivery_fee ?? 0),
            items: snapshotItems,
            created_at: o.created_at || new Date().toISOString(),
          };
        });

        const pojIds = orderRows.map((r) => r.source_poj_id);
        const existingMap = new Map<string, string>();
        const existingRowByPojId = new Map<string, Record<string, unknown>>();
        for (let i = 0; i < pojIds.length; i += 200) {
          const { data: existingOrders } = await maniAdmin
            .from('pos_orders')
            .select('id, source_poj_id, status, payment_status, payment_method, sales_channel, items')
            .eq('restaurant_id', restaurantId)
            .in('source_poj_id', pojIds.slice(i, i + 200));
          for (const row of existingOrders || []) {
            existingMap.set(String(row.source_poj_id), String(row.id));
            existingRowByPojId.set(String(row.source_poj_id), row as Record<string, unknown>);
          }
        }

        const toInsert = orderRows.filter((r) => !existingMap.has(r.source_poj_id));
        const toUpdate = orderRows.filter((r) => existingMap.has(r.source_poj_id));

        if (toInsert.length > 0) {
          const { data: inserted, error: insErr } = await maniAdmin
            .from('pos_orders')
            .insert(toInsert)
            .select('id, source_poj_id');
          if (insErr) {
            warnings.push(`pos_orders insert: ${insErr.message}`);
          } else {
            for (const row of inserted || []) {
              existingMap.set(String(row.source_poj_id), String(row.id));
              syncedCount++;
            }
          }
        }

        // Only update existing rows that genuinely changed (e.g. missing items snapshot or microsite channel tag,
        // or POJ progressed an order that is still Pending in ManiPOS). Never overwrite progressed/settled ManiPOS state.
        const progressedStatuses = new Set([
          'preparing',
          'in progress',
          'in_progress',
          'ready',
          'completed',
          'returned',
          'voided',
          'declined',
          'cancelled',
        ]);
        const pendingUpdates: Array<{ id: string; patch: Record<string, unknown> }> = [];
        for (const upd of toUpdate) {
          const maniId = existingMap.get(upd.source_poj_id);
          const cur = existingRowByPojId.get(upd.source_poj_id);
          if (!maniId || !cur) continue;
          const patch: Record<string, unknown> = {};
          const curStatus = String(cur.status || '').toLowerCase().trim();
          const updStatus = String(upd.status || '').toLowerCase().trim();
          if (!progressedStatuses.has(curStatus) && updStatus && updStatus !== curStatus) {
            patch.status = upd.status;
          }
          const curPayStatus = String(cur.payment_status || '').toLowerCase().trim();
          const updPayStatus = String(upd.payment_status || '').toLowerCase().trim();
          if (curPayStatus !== 'paid' && updPayStatus && updPayStatus !== curPayStatus) {
            patch.payment_status = upd.payment_status;
          }
          const curItems = Array.isArray(cur.items) ? cur.items : [];
          if (curItems.length === 0 && Array.isArray(upd.items) && upd.items.length > 0) {
            patch.items = upd.items;
          }
          if (upd.sales_channel === 'Microsite' && cur.sales_channel !== 'Microsite') {
            patch.sales_channel = 'Microsite';
            patch.order_channel = 'Online';
          }
          if (Object.keys(patch).length > 0) {
            pendingUpdates.push({ id: maniId, patch });
          }
        }

        for (let i = 0; i < pendingUpdates.length; i += 25) {
          const batch = pendingUpdates.slice(i, i + 25);
          await Promise.all(
            batch.map(async (u) => {
              const { error: updErr } = await maniAdmin
                .from('pos_orders')
                .update(u.patch)
                .eq('id', u.id);
              if (!updErr) syncedCount++;
            })
          );
        }

        // Sync pos_order_items for each mapped order
        const { data: maniMenu } = await maniAdmin
          .from('pos_menu')
          .select('id, name')
          .eq('restaurant_id', restaurantId);
        const menuByName = new Map<string, string>(
          (maniMenu || []).map((m: { id: string; name: string }) => [normalizeName(m.name), String(m.id)])
        );

        const itemRows: Record<string, unknown>[] = [];
        for (const pojOrder of orders) {
          const maniOrderId = existingMap.get(String(pojOrder.id));
          if (!maniOrderId || !Array.isArray(pojOrder.items)) continue;
          for (const it of pojOrder.items as Record<string, unknown>[]) {
            const itemName = String(it.item_name || it.name || 'Item');
            itemRows.push({
              order_id: maniOrderId,
              source_poj_id: String(it.id),
              menu_item_id: menuByName.get(normalizeName(itemName)) || null,
              item_name: itemName,
              quantity: Math.max(1, Number(it.quantity ?? 1)),
              price: Number(it.price ?? it.unit_price ?? 0),
              instructions: it.instructions ? String(it.instructions) : null,
              modifiers: Array.isArray(it.modifiers) ? it.modifiers : [],
              notes: it.notes ? String(it.notes) : null,
            });
          }
        }

        if (itemRows.length > 0) {
          const itemPojIds = itemRows.map((r) => String(r.source_poj_id));
          const targetOrderIds = Array.from(new Set(itemRows.map((r) => String(r.order_id))));
          const seenItemIds = new Set<string>();
          const ordersWithExistingItems = new Set<string>();
          for (let i = 0; i < itemPojIds.length; i += 200) {
            const { data: existingItems } = await maniAdmin
              .from('pos_order_items')
              .select('id, source_poj_id')
              .in('source_poj_id', itemPojIds.slice(i, i + 200));
            for (const row of existingItems || []) {
              seenItemIds.add(String(row.source_poj_id));
            }
          }
          for (let i = 0; i < targetOrderIds.length; i += 200) {
            const { data: orderItems } = await maniAdmin
              .from('pos_order_items')
              .select('order_id')
              .in('order_id', targetOrderIds.slice(i, i + 200));
            for (const row of orderItems || []) {
              if (row.order_id) ordersWithExistingItems.add(String(row.order_id));
            }
          }
          const missingItems = itemRows.filter(
            (r) => !seenItemIds.has(String(r.source_poj_id)) && !ordersWithExistingItems.has(String(r.order_id))
          );
          if (missingItems.length > 0) {
            const { error: itemInsertErr } = await maniAdmin
              .from('pos_order_items')
              .insert(missingItems);
            if (itemInsertErr) {
              warnings.push(`pos_order_items insert: ${itemInsertErr.message}`);
            } else {
              syncedItemsCount = missingItems.length;
            }
          }
        }
      } catch (dbErr) {
        warnings.push(dbErr instanceof Error ? dbErr.message : String(dbErr));
      }
    }

    return jsonResponse({
      ok: true,
      keyRole,
      itemsFallbackCount,
      orders,
      ...(catalog ? { catalog } : {}),
      syncedCount,
      syncedItemsCount,
      ...(warnings.length > 0 ? { syncWarning: warnings.join('; ') } : {}),
    });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }, 500);
  }
});
