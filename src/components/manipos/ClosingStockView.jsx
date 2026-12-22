import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardCheck, Loader2, Lock, Mail, ShieldCheck, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { supabase, setTenantContext } from '../../lib/supabase';

const money = (v) => `KES ${Math.round(Number(v) || 0).toLocaleString('en-KE')}`;
const todayEat = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' });
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));

export const STOCK_RIGHTS_MODES = {
  none: { can_close_stock: false, can_usage_tracker: false, can_restock: false },
  closing: { can_close_stock: true, can_usage_tracker: false, can_restock: false },
  usage: { can_close_stock: false, can_usage_tracker: true, can_restock: false },
  restock: { can_close_stock: false, can_usage_tracker: false, can_restock: true },
  all: { can_close_stock: true, can_usage_tracker: true, can_restock: true },
};

export function stockRightsMode(row) {
  const c = Boolean(row?.can_close_stock);
  const u = Boolean(row?.can_usage_tracker);
  const r = Boolean(row?.can_restock);
  if (c && u && r) return 'all';
  if (c && !u && !r) return 'closing';
  if (!c && u && !r) return 'usage';
  if (!c && !u && r) return 'restock';
  if (!c && !u && !r) return 'none';
  return 'custom';
}

export function stockRightsSummary(row) {
  const parts = [];
  if (row?.can_close_stock) parts.push('Closing stock');
  if (row?.can_usage_tracker) parts.push('Usage tracker');
  if (row?.can_restock) parts.push('Restock');
  return parts.length ? parts.join(' + ') : 'No rights';
}

/**
 * Admin rights picker shared by Closing Stock and Usage & Refill:
 * per staff account, choose None / Closing stock / Usage tracker /
 * Restock / All rights via dropdown.
 */
export function StockRightsPanel({ staffRows = [], saving = false, onSetRights, restaurantName = '' }) {
  const activeRows = staffRows.filter((r) => r.active !== false);
  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
      <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
        <ShieldCheck size={16} className="text-amber-600" /> Grant stock rights
      </h4>
      <p className="text-xs text-slate-500 mt-1">
        Pick what each staff account may do{restaurantName ? ` for ${restaurantName}` : ''}: closing-stock updates, usage tracking, restock (refills), or all of them. You can assign different tasks to different people.
      </p>
      <div className="mt-3 divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
        {activeRows.map((row) => (
          <div key={row.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 bg-white">
            <span className="flex-1 min-w-[170px]">
              <span className="block text-sm font-bold text-slate-800 truncate">{row.name}</span>
              <span className="block text-[11px] text-slate-400 truncate">{row.email || row.role}</span>
            </span>
            <span className="text-[11px] font-bold text-slate-500">{stockRightsSummary(row)}</span>
            <select
              value={stockRightsMode(row)}
              disabled={saving}
              onChange={(e) => onSetRights?.(row, e.target.value)}
              className="border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold bg-white disabled:opacity-50"
              title="Stock rights for this staff account"
            >
              <option value="none">No stock rights</option>
              <option value="closing">Closing stock only</option>
              <option value="usage">Usage tracker only</option>
              <option value="restock">Restock / refill only</option>
              <option value="all">All stock rights</option>
              {stockRightsMode(row) === 'custom' && <option value="custom">Custom combination</option>}
            </select>
          </div>
        ))}
        {activeRows.length === 0 && (
          <p className="text-xs text-slate-400 px-4 py-5 text-center">No active staff accounts found.</p>
        )}
      </div>
    </div>
  );
}

export function ClosingStockView({
  restaurantId,
  restaurantName = 'ManiPOS Store',
  staffUser = {},
  canGrant = false, // tenant admin/owner: can grant/revoke the closing-stock right
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [items, setItems] = useState([]);
  const [submissions, setSubmissions] = useState([]);
  const [staffRows, setStaffRows] = useState([]);
  const [counts, setCounts] = useState({});
  const [notes, setNotes] = useState('');
  const [canClose, setCanClose] = useState(false);
  const [rightSource, setRightSource] = useState('');
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState('');

  const today = todayEat();
  const actorName = staffUser?.name || 'Staff';
  const actorId = staffUser?.id || null;
  const actorEmail = String(staffUser?.email || '').toLowerCase();

  const todaySubmission = useMemo(
    () => submissions.find((s) => s.business_date === today && s.status === 'submitted') || null,
    [submissions, today]
  );

  const loadAll = async () => {
    if (!restaurantId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setTenantContext(restaurantId);
      const [invRes, subRes, staffRes] = await Promise.all([
        supabase
          .from('inventory_items')
          .select('id, name, unit, quantity, cost_price, reorder_threshold, category')
          .eq('restaurant_id', restaurantId)
          .order('name', { ascending: true }),
        supabase
          .from('closing_stock_submissions')
          .select('*')
          .eq('restaurant_id', restaurantId)
          .order('business_date', { ascending: false })
          .limit(14),
        supabase
          .from('staff_access')
          .select('id, name, email, role, active, can_close_stock, can_usage_tracker, can_restock')
          .eq('restaurant_id', restaurantId)
          .order('name', { ascending: true }),
      ]);
      const itemRows = invRes.data || [];
      setItems(itemRows);
      const subs = subRes.data || [];
      setSubmissions(subs);
      setStaffRows(staffRes.data || []);

      // Closing-stock right: admins always may; otherwise the staff_access flag.
      if (canGrant) {
        setCanClose(true);
        setRightSource('Tenant admin');
      } else {
        const rows = staffRes.data || [];
        const mine =
          (actorId && rows.find((r) => r.id === actorId)) ||
          (actorEmail && rows.find((r) => String(r.email || '').toLowerCase() === actorEmail)) ||
          rows.find((r) => String(r.name || '').toLowerCase() === actorName.toLowerCase());
        const granted = Boolean(mine?.can_close_stock);
        setCanClose(granted);
        setRightSource(granted ? 'Granted by admin' : '');
      }

      // Prefill counted quantities from today's submission (view-only) if present.
      const todays = subs.find((s) => s.business_date === today && s.status === 'submitted');
      if (todays && Array.isArray(todays.lines)) {
        const prefill = {};
        todays.lines.forEach((l) => {
          if (l.inventory_item_id) prefill[l.inventory_item_id] = String(l.counted_qty);
        });
        setCounts(prefill);
      }
    } catch (err) {
      setNotice(err.message || 'Could not load closing stock.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId]);

  const visibleItems = useMemo(() => {
    if (!search.trim()) return items;
    const q = search.toLowerCase();
    return items.filter(
      (i) =>
        String(i.name || '').toLowerCase().includes(q) ||
        String(i.category || '').toLowerCase().includes(q)
    );
  }, [items, search]);

  const enteredLines = useMemo(() => {
    return items
      .filter((i) => counts[i.id] !== undefined && counts[i.id] !== '')
      .map((i) => {
        const systemQty = Number(i.quantity || 0);
        const countedQty = Number(counts[i.id]);
        const varianceQty = Number((countedQty - systemQty).toFixed(3));
        const cost = Number(i.cost_price || 0);
        return {
          inventory_item_id: i.id,
          name: i.name,
          unit: i.unit || 'units',
          system_qty: systemQty,
          counted_qty: countedQty,
          variance_qty: varianceQty,
          cost_price: cost,
          counted_value: countedQty * cost,
          variance_value: varianceQty * cost,
        };
      });
  }, [items, counts]);

  const totals = useMemo(
    () => ({
      lines: enteredLines.length,
      closingValue: enteredLines.reduce((s, l) => s + l.counted_value, 0),
      varianceValue: enteredLines.reduce((s, l) => s + l.variance_value, 0),
    }),
    [enteredLines]
  );

  const fillFromSystem = () => {
    const next = {};
    items.forEach((i) => {
      next[i.id] = String(i.quantity ?? 0);
    });
    setCounts(next);
    setNotice('Counted quantities filled from system stock. Adjust the items that changed.');
  };

  const setStaffRights = async (row, mode) => {
    if (!restaurantId || mode === 'custom') return;
    const flags = STOCK_RIGHTS_MODES[mode] || STOCK_RIGHTS_MODES.none;
    setSaving(true);
    try {
      setTenantContext(restaurantId);
      const { error } = await supabase
        .from('staff_access')
        .update(flags)
        .eq('id', row.id)
        .eq('restaurant_id', restaurantId);
      if (error) throw error;
      setStaffRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, ...flags } : r)));
      setNotice(`${row.name}: stock rights set to ${stockRightsSummary({ ...row, ...flags })}.`);
    } catch (err) {
      setNotice(err.message || 'Could not update stock rights.');
    } finally {
      setSaving(false);
    }
  };

  const submitClosingStock = async () => {
    if (!restaurantId || todaySubmission) return;
    if (!canClose) {
      setNotice('You do not have the closing-stock right. Ask a tenant admin to grant it.');
      return;
    }
    if (enteredLines.length === 0) {
      setNotice('Enter the remaining quantity for at least one item in store.');
      return;
    }
    if (enteredLines.some((l) => Number.isNaN(l.counted_qty) || l.counted_qty < 0)) {
      setNotice('Counted quantities must be numbers of 0 or more.');
      return;
    }
    const ok = window.confirm(
      `Submit today's closing stock?\n\n${totals.lines} item lines will be updated to the counted quantities.\nClosing stock value: ${money(totals.closingValue)}\nVariance: ${money(totals.varianceValue)}\n\nThis can only be submitted once per day.`
    );
    if (!ok) return;

    setSaving(true);
    setNotice('');
    try {
      setTenantContext(restaurantId);
      const { data: inserted, error: insertError } = await supabase
        .from('closing_stock_submissions')
        .insert([
          {
            restaurant_id: restaurantId,
            business_date: today,
            submitted_by: isUuid(actorId) ? actorId : null,
            submitted_by_name: actorName,
            status: 'submitted',
            lines: enteredLines,
            closing_stock_value: Number(totals.closingValue.toFixed(2)),
            variance_value: Number(totals.varianceValue.toFixed(2)),
            notes: notes.trim() || null,
          },
        ])
        .select('*')
        .single();
      if (insertError) {
        if (String(insertError.code) === '23505' || /closing_stock_one_per_day/i.test(insertError.message || '')) {
          throw new Error('Closing stock has already been submitted for today.');
        }
        throw insertError;
      }

      // Update remaining quantities + write the movement ledger.
      for (const line of enteredLines) {
        const { error: updErr } = await supabase
          .from('inventory_items')
          .update({ quantity: line.counted_qty })
          .eq('id', line.inventory_item_id)
          .eq('restaurant_id', restaurantId);
        if (updErr) throw updErr;
        if (line.variance_qty !== 0) {
          const { error: movErr } = await supabase.from('stock_movements').insert([
            {
              restaurant_id: restaurantId,
              inventory_item_id: line.inventory_item_id,
              movement_type: 'closing_stock',
              quantity: line.variance_qty,
              balance_after: line.counted_qty,
              staff_name: actorName,
              notes: `Daily closing stock ${today} (${inserted.id})`,
            },
          ]);
          if (movErr) throw movErr;
        }
      }

      // Email the branded closing-stock report to the tenant admin/recipients.
      let emailNote = 'Branded closing-stock email sent to the admin/recipients.';
      try {
        const { data, error: fnErr } = await supabase.functions.invoke('daily-reports', {
          body: { period: 'daily', date: today, restaurant_id: restaurantId, closing_stock_only: true },
        });
        if (fnErr) throw fnErr;
        if (data && Array.isArray(data.failures) && data.failures.length) {
          emailNote = `Closing stock saved. Email could not be sent: ${data.failures[0]}`;
        }
      } catch (_) {
        emailNote = 'Closing stock saved. The report email could not be sent right now (it will be included in the next scheduled report).';
      }
      setNotice(`Closing stock submitted for ${today}. ${emailNote}`);
      setNotes('');
      await loadAll();
    } catch (err) {
      setNotice(err.message || 'Could not submit closing stock.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
        <Loader2 size={18} className="animate-spin" /> Loading closing stock…
      </div>
    );
  }

  const formLocked = Boolean(todaySubmission) || !canClose;

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
              <ClipboardCheck size={18} className="text-amber-600" /> Daily Closing Stock — {restaurantName}
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              {today} (Africa/Nairobi). Enter the remaining quantity for every item in store, then submit once — stock quantities update immediately and the branded report is emailed to the admin.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800">
            <ShieldCheck size={13} /> {canClose ? `Closing-stock right: ${rightSource || 'granted'}` : 'No closing-stock right'}
          </span>
        </div>

        {notice && (
          <p className="mt-4 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-slate-700">{notice}</p>
        )}

        {todaySubmission ? (
          <p className="mt-4 text-xs font-bold bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2.5 text-emerald-800 flex items-center gap-2">
            <CheckCircle2 size={15} />
            Submitted today by {todaySubmission.submitted_by_name || 'Staff'} · {money(todaySubmission.closing_stock_value)} closing value · variance {money(todaySubmission.variance_value)}
            {todaySubmission.email_sent_at ? ' · admin email sent' : ' · admin email pending'}
          </p>
        ) : !canClose ? (
          <p className="mt-4 text-xs font-bold bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 text-amber-800 flex items-center gap-2">
            <Lock size={15} />
            You can view stock, but only staff granted the closing-stock right by a tenant admin can submit. Ask an admin to grant it below.
          </p>
        ) : null}
      </div>

      {canGrant && (
        <StockRightsPanel staffRows={staffRows} saving={saving} onSetRights={setStaffRights} restaurantName={restaurantName} />
      )}

      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search items in store…"
            className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs"
          />
          {!formLocked && (
            <button
              type="button"
              onClick={fillFromSystem}
              className="px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-black hover:bg-slate-700"
            >
              Fill from system quantities
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
              <tr>
                <th className="py-2.5 px-3">Item in store</th>
                <th className="py-2.5 px-3 text-right">System qty</th>
                <th className="py-2.5 px-3 text-right">Remaining qty (counted)</th>
                <th className="py-2.5 px-3 text-right">Variance</th>
                <th className="py-2.5 px-3 text-right">Counted value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleItems.map((i) => {
                const sys = Number(i.quantity || 0);
                const raw = counts[i.id];
                const counted = raw !== undefined && raw !== '' ? Number(raw) : null;
                const variance = counted === null || Number.isNaN(counted) ? null : Number((counted - sys).toFixed(3));
                return (
                  <tr key={i.id}>
                    <td className="py-2.5 px-3">
                      <span className="font-bold text-slate-800">{i.name}</span>
                      <span className="block text-[10px] text-slate-400">{i.category || 'Store'} · {i.unit || 'units'}</span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono">{sys}</td>
                    <td className="py-2.5 px-3 text-right">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        disabled={formLocked}
                        value={raw ?? ''}
                        onChange={(e) => setCounts((p) => ({ ...p, [i.id]: e.target.value }))}
                        placeholder={String(sys)}
                        className="w-28 text-right bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 font-mono disabled:opacity-60"
                      />
                    </td>
                    <td className={`py-2.5 px-3 text-right font-mono font-bold ${variance !== null && variance < 0 ? 'text-rose-700' : 'text-amber-700'}`}>
                      {variance === null ? '—' : `${variance > 0 ? '+' : ''}${variance}`}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono">{counted === null || Number.isNaN(counted) ? '—' : money(counted * Number(i.cost_price || 0))}</td>
                  </tr>
                );
              })}
              {visibleItems.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400">
                    No store items found. Add ingredients in Inventory first.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <input
            type="text"
            value={notes}
            disabled={formLocked}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Note (optional) e.g. Friday closing count"
            className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs disabled:opacity-60"
          />
          <p className="text-xs font-bold text-slate-600">
            {totals.lines} lines · Closing value <span className="text-slate-900">{money(totals.closingValue)}</span> · Variance{' '}
            <span className={totals.varianceValue < 0 ? 'text-rose-700' : 'text-amber-700'}>{money(totals.varianceValue)}</span>
          </p>
          <button
            type="button"
            onClick={submitClosingStock}
            disabled={saving || formLocked || totals.lines === 0}
            className="px-5 py-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />}
            {todaySubmission ? 'Closing stock submitted' : 'Submit closing stock & email admin'}
          </button>
        </div>
        {!todaySubmission && !canClose && (
          <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <AlertTriangle size={12} /> Requires the closing-stock right. Tenant admins can grant it above.
          </p>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <h4 className="text-sm font-black text-slate-900">Closing-stock history</h4>
        <div className="mt-3 divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
          {submissions.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSelected(selected?.id === s.id ? null : s)}
              className="w-full flex flex-wrap items-center gap-3 px-4 py-3 bg-white text-left hover:bg-slate-50"
            >
              <span className="text-sm font-black text-slate-800">{s.business_date}</span>
              <span className="text-xs text-slate-500 flex-1 min-w-[160px]">
                by {s.submitted_by_name || 'Staff'} · {(s.lines || []).length} lines
                {s.email_sent_at ? ' · email sent' : ' · email pending'}
              </span>
              <span className="text-xs font-mono">{money(s.closing_stock_value)}</span>
              <span className={`text-xs font-mono font-bold ${(Number(s.variance_value) || 0) < 0 ? 'text-rose-700' : 'text-amber-700'}`}>
                {money(s.variance_value)}
              </span>
            </button>
          ))}
          {submissions.length === 0 && <p className="text-xs text-slate-400 px-4 py-5 text-center">No closing-stock submissions yet.</p>}
        </div>
        {selected && Array.isArray(selected.lines) && (
          <div className="mt-3 border border-slate-200 rounded-xl overflow-hidden">
            <p className="px-4 py-2.5 bg-slate-50 text-xs font-black text-slate-700">
              {selected.business_date} — submitted by {selected.submitted_by_name || 'Staff'}
              {selected.notes ? ` · ${selected.notes}` : ''}
            </p>
            <div className="max-h-64 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <tbody className="divide-y divide-slate-100">
                  {selected.lines.map((l, idx) => (
                    <tr key={idx}>
                      <td className="py-2 px-4 font-bold">{l.name} <span className="text-slate-400 font-normal">({l.unit})</span></td>
                      <td className="py-2 px-4 text-right font-mono">{l.system_qty} → {l.counted_qty}</td>
                      <td className={`py-2 px-4 text-right font-mono font-bold ${(Number(l.variance_qty) || 0) < 0 ? 'text-rose-700' : 'text-amber-700'}`}>{l.variance_qty}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
