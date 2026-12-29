import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardList, Loader2, Lock, PackagePlus, TrendingDown } from 'lucide-react';
import { supabase, setTenantContext } from '../../lib/supabase';
import { StockRightsPanel, STOCK_RIGHTS_MODES, stockRightsSummary } from './ClosingStockView';
import { notifyTenantAdmin } from '../../lib/adminNotifications';

const money = (v) => `KES ${Math.round(Number(v) || 0).toLocaleString('en-KE')}`;
const todayEat = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' });
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));

export function UsageRestockView({
  restaurantId,
  restaurantName = 'ManiPOS Store',
  staffUser = {},
  canGrant = false,
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState('usage'); // 'usage' | 'restock'
  const [items, setItems] = useState([]);
  const [logs, setLogs] = useState([]);
  const [staffRows, setStaffRows] = useState([]);
  const [myRights, setMyRights] = useState({ can_close_stock: false, can_usage_tracker: false, can_restock: false });
  const [businessDate, setBusinessDate] = useState(todayEat());
  const [usageInputs, setUsageInputs] = useState({});
  const [refillInputs, setRefillInputs] = useState({});
  const [refillCosts, setRefillCosts] = useState({});
  const [supplierNote, setSupplierNote] = useState('');
  const [search, setSearch] = useState('');

  const actorName = staffUser?.name || 'Staff';
  const actorId = staffUser?.id || null;
  const actorEmail = String(staffUser?.email || '').toLowerCase();
  const canUsage = canGrant || Boolean(myRights.can_usage_tracker);
  const canRestock = canGrant || Boolean(myRights.can_restock);

  const loadAll = async () => {
    if (!restaurantId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setTenantContext(restaurantId);
      const [invRes, logRes, staffRes] = await Promise.all([
        supabase
          .from('inventory_items')
          .select('id, name, unit, quantity, cost_price, reorder_threshold, category')
          .eq('restaurant_id', restaurantId)
          .order('name', { ascending: true }),
        supabase
          .from('stock_operation_logs')
          .select('*')
          .eq('restaurant_id', restaurantId)
          .order('created_at', { ascending: false })
          .limit(20),
        supabase
          .from('staff_access')
          .select('id, name, email, role, active, can_close_stock, can_usage_tracker, can_restock')
          .eq('restaurant_id', restaurantId)
          .order('name', { ascending: true }),
      ]);
      setItems(invRes.data || []);
      setLogs(logRes.data || []);
      const rows = staffRes.data || [];
      setStaffRows(rows);
      const mine =
        (actorId && rows.find((r) => r.id === actorId)) ||
        (actorEmail && rows.find((r) => String(r.email || '').toLowerCase() === actorEmail)) ||
        rows.find((r) => String(r.name || '').toLowerCase() === actorName.toLowerCase());
      if (mine) {
        setMyRights({
          can_close_stock: Boolean(mine.can_close_stock),
          can_usage_tracker: Boolean(mine.can_usage_tracker),
          can_restock: Boolean(mine.can_restock),
        });
      }
    } catch (err) {
      setNotice(err.message || 'Could not load stock operations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId]);

  const setStaffRights = async (row, mode) => {
    if (!restaurantId || mode === 'custom') return;
    const flags = STOCK_RIGHTS_MODES[mode] || STOCK_RIGHTS_MODES.none;
    setSaving(true);
    try {
      setTenantContext(restaurantId);
      const { error } = await supabase.from('staff_access').update(flags).eq('id', row.id).eq('restaurant_id', restaurantId);
      if (error) throw error;
      setStaffRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, ...flags } : r)));
      setNotice(`${row.name}: stock rights set to ${stockRightsSummary({ ...row, ...flags })}.`);
    } catch (err) {
      setNotice(err.message || 'Could not update stock rights.');
    } finally {
      setSaving(false);
    }
  };

  const visibleItems = useMemo(() => {
    if (!search.trim()) return items;
    const q = search.toLowerCase();
    return items.filter(
      (i) => String(i.name || '').toLowerCase().includes(q) || String(i.category || '').toLowerCase().includes(q)
    );
  }, [items, search]);

  const usageLines = useMemo(
    () =>
      items
        .filter((i) => usageInputs[i.id] !== undefined && usageInputs[i.id] !== '')
        .map((i) => {
          const systemQty = Number(i.quantity || 0);
          const usedQty = Number(usageInputs[i.id]);
          const cost = Number(i.cost_price || 0);
          return {
            inventory_item_id: i.id,
            name: i.name,
            unit: i.unit || 'units',
            system_qty: systemQty,
            used_qty: usedQty,
            balance_after: Number((systemQty - usedQty).toFixed(3)),
            cost_price: cost,
            value: usedQty * cost,
          };
        }),
    [items, usageInputs]
  );

  const refillLines = useMemo(
    () =>
      items
        .filter((i) => refillInputs[i.id] !== undefined && refillInputs[i.id] !== '')
        .map((i) => {
          const systemQty = Number(i.quantity || 0);
          const refillQty = Number(refillInputs[i.id]);
          const costInput = refillCosts[i.id];
          const cost = costInput !== undefined && costInput !== '' ? Number(costInput) : Number(i.cost_price || 0);
          return {
            inventory_item_id: i.id,
            name: i.name,
            unit: i.unit || 'units',
            system_qty: systemQty,
            refill_qty: refillQty,
            balance_after: Number((systemQty + refillQty).toFixed(3)),
            cost_price: cost,
            value: refillQty * cost,
          };
        }),
    [items, refillInputs, refillCosts]
  );

  const submitUsage = async () => {
    if (!restaurantId || !canUsage) {
      setNotice('You do not have the usage-tracker right. Ask a tenant admin to grant it.');
      return;
    }
    const active = usageLines.filter((l) => l.used_qty > 0);
    if (!active.length) {
      setNotice('Enter the quantity used today for at least one item.');
      return;
    }
    const bad = active.find((l) => Number.isNaN(l.used_qty) || l.used_qty < 0 || l.used_qty > l.system_qty);
    if (bad) {
      setNotice(`"${bad.name}" shows ${bad.system_qty} in stock — usage entered (${bad.used_qty}) is invalid or exceeds current stock.`);
      return;
    }
    const totalValue = active.reduce((s, l) => s + l.value, 0);
    if (!window.confirm(`Log usage for ${businessDate}?\n\n${active.length} item(s) will be deducted from stock.\nTotal usage value: ${money(totalValue)}`)) return;

    setSaving(true);
    setNotice('');
    try {
      setTenantContext(restaurantId);
      const { error: logErr } = await supabase.from('stock_operation_logs').insert([
        {
          restaurant_id: restaurantId,
          operation_type: 'usage',
          business_date: businessDate,
          submitted_by: isUuid(actorId) ? actorId : null,
          submitted_by_name: actorName,
          lines: active,
          total_value: Number(totalValue.toFixed(2)),
        },
      ]);
      if (logErr) throw logErr;
      for (const line of active) {
        const { error: updErr } = await supabase
          .from('inventory_items')
          .update({ quantity: line.balance_after })
          .eq('id', line.inventory_item_id)
          .eq('restaurant_id', restaurantId);
        if (updErr) throw updErr;
        const { error: movErr } = await supabase.from('stock_movements').insert([
          {
            restaurant_id: restaurantId,
            inventory_item_id: line.inventory_item_id,
            movement_type: 'usage',
            quantity: -line.used_qty,
            balance_after: line.balance_after,
            staff_name: actorName,
            notes: `Usage tracker ${businessDate}`,
          },
        ]);
        if (movErr) throw movErr;
      }
      const hasOil = active.some((l) => /oil/i.test(String(l.name || '')));
      await notifyTenantAdmin({
        restaurantId,
        eventType: hasOil ? 'oil_log' : 'usage_log',
        title: hasOil ? 'Oil / usage log submitted' : 'Usage log submitted',
        actorName,
        actorEmail,
        details: [
          { label: 'Business date', value: businessDate },
          ...active.map((l) => ({
            label: l.name,
            value: `${l.used_qty} ${l.unit} used · KES ${Math.round(Number(l.value || 0)).toLocaleString()} · balance ${l.balance_after} ${l.unit}`,
          })),
          { label: 'Total usage value', value: money(totalValue) },
        ],
      });
      setUsageInputs({});
      setNotice(`Usage logged for ${businessDate}: ${active.length} item(s) deducted (${money(totalValue)}). Current stock levels updated.`);
      await loadAll();
    } catch (err) {
      setNotice(err.message || 'Could not log usage.');
    } finally {
      setSaving(false);
    }
  };

  const submitRestock = async () => {
    if (!restaurantId || !canRestock) {
      setNotice('You do not have the restock right. Ask a tenant admin to grant it.');
      return;
    }
    const active = refillLines.filter((l) => l.refill_qty > 0);
    if (!active.length) {
      setNotice('Enter a refill quantity for at least one item.');
      return;
    }
    if (active.some((l) => Number.isNaN(l.refill_qty) || l.refill_qty <= 0)) {
      setNotice('Refill quantities must be numbers greater than 0.');
      return;
    }
    const totalValue = active.reduce((s, l) => s + l.value, 0);
    if (!window.confirm(`Add refill stock for ${businessDate}?\n\n${active.length} item(s) will be increased.\nTotal refill value: ${money(totalValue)}`)) return;

    setSaving(true);
    setNotice('');
    try {
      setTenantContext(restaurantId);
      const { error: logErr } = await supabase.from('stock_operation_logs').insert([
        {
          restaurant_id: restaurantId,
          operation_type: 'restock',
          business_date: businessDate,
          submitted_by: isUuid(actorId) ? actorId : null,
          submitted_by_name: actorName,
          lines: active,
          total_value: Number(totalValue.toFixed(2)),
          notes: supplierNote.trim() || null,
        },
      ]);
      if (logErr) throw logErr;
      for (const line of active) {
        const { error: updErr } = await supabase
          .from('inventory_items')
          .update({ quantity: line.balance_after, cost_price: line.cost_price })
          .eq('id', line.inventory_item_id)
          .eq('restaurant_id', restaurantId);
        if (updErr) throw updErr;
        const { error: movErr } = await supabase.from('stock_movements').insert([
          {
            restaurant_id: restaurantId,
            inventory_item_id: line.inventory_item_id,
            movement_type: 'restock',
            quantity: line.refill_qty,
            balance_after: line.balance_after,
            staff_name: actorName,
            notes: `Refill ${businessDate}${supplierNote.trim() ? ` · ${supplierNote.trim()}` : ''}`,
          },
        ]);
        if (movErr) throw movErr;
      }
      await notifyTenantAdmin({
        restaurantId,
        eventType: 'restock_log',
        title: 'Refill / restock log submitted',
        actorName,
        actorEmail,
        details: [
          { label: 'Business date', value: businessDate },
          ...active.map((l) => ({
            label: l.name,
            value: `+${l.refill_qty} ${l.unit} · KES ${Math.round(Number(l.value || 0)).toLocaleString()} · balance ${l.balance_after} ${l.unit}`,
          })),
          { label: 'Total refill value', value: money(totalValue) },
          ...(supplierNote.trim() ? [{ label: 'Supplier / note', value: supplierNote.trim() }] : []),
        ],
      });
      setRefillInputs({});
      setRefillCosts({});
      setSupplierNote('');
      setNotice(`Refill added for ${businessDate}: ${active.length} item(s) restocked (${money(totalValue)}). New stock levels are now live.`);
      await loadAll();
    } catch (err) {
      setNotice(err.message || 'Could not add refill stock.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
        <Loader2 size={18} className="animate-spin" /> Loading stock operations…
      </div>
    );
  }

  const usageTotal = usageLines.filter((l) => l.used_qty > 0).reduce((s, l) => s + l.value, 0);
  const refillTotal = refillLines.filter((l) => l.refill_qty > 0).reduce((s, l) => s + l.value, 0);

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
          <ClipboardList size={18} className="text-amber-600" /> Usage Tracker &amp; Refill — {restaurantName}
        </h3>
        <p className="text-xs text-slate-500 mt-1">
          Log what the kitchen used today (stock deducts automatically) or refill when new stock arrives (quantities increase instantly). Current stock levels are always shown.
        </p>
        <div className="flex flex-wrap gap-2 mt-3">
          <span className={`text-[11px] font-bold px-2.5 py-1.5 rounded-full border ${canUsage ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
            Usage tracker: {canUsage ? 'granted' : 'not granted'}
          </span>
          <span className={`text-[11px] font-bold px-2.5 py-1.5 rounded-full border ${canRestock ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
            Restock: {canRestock ? 'granted' : 'not granted'}
          </span>
          <span className="text-[11px] font-bold px-2.5 py-1.5 rounded-full border bg-amber-50 border-amber-200 text-amber-800">
            Closing stock: {canGrant || myRights.can_close_stock ? 'granted' : 'not granted'}
          </span>
        </div>
        {notice && <p className="mt-4 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-slate-700">{notice}</p>}
      </div>

      {canGrant && <StockRightsPanel staffRows={staffRows} saving={saving} onSetRights={setStaffRights} restaurantName={restaurantName} />}

      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('usage')}
            className={`px-4 py-2.5 rounded-xl text-xs font-black flex items-center gap-1.5 ${tab === 'usage' ? 'bg-slate-900 text-white' : 'border border-slate-200 hover:bg-slate-50'}`}
          >
            <TrendingDown size={14} /> Usage tracker
          </button>
          <button
            type="button"
            onClick={() => setTab('restock')}
            className={`px-4 py-2.5 rounded-xl text-xs font-black flex items-center gap-1.5 ${tab === 'restock' ? 'bg-emerald-600 text-white' : 'border border-slate-200 hover:bg-slate-50'}`}
          >
            <PackagePlus size={14} /> Refill / restock
          </button>
          <span className="flex-1" />
          <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
            Date
            <input type="date" value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} className="border border-slate-200 rounded-xl px-2.5 py-2 text-xs font-bold" />
          </label>
          <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search items…" className="border border-slate-200 rounded-xl px-3 py-2 text-xs w-44" />
        </div>

        {tab === 'usage' && !canUsage && (
          <p className="text-xs font-bold bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 text-amber-800 flex items-center gap-2">
            <Lock size={15} /> You can view current stock, but only staff granted the usage-tracker right (or a tenant admin) can log usage.
          </p>
        )}
        {tab === 'restock' && !canRestock && (
          <p className="text-xs font-bold bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 text-amber-800 flex items-center gap-2">
            <Lock size={15} /> You can view current stock, but only staff granted the restock right (or a tenant admin) can add refills.
          </p>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
              <tr>
                <th className="py-2.5 px-3">Item</th>
                <th className="py-2.5 px-3 text-right">Current stock</th>
                {tab === 'usage' ? (
                  <>
                    <th className="py-2.5 px-3 text-right">Used today</th>
                    <th className="py-2.5 px-3 text-right">After usage</th>
                    <th className="py-2.5 px-3 text-right">Usage value</th>
                  </>
                ) : (
                  <>
                    <th className="py-2.5 px-3 text-right">Refill qty received</th>
                    <th className="py-2.5 px-3 text-right">New cost (optional)</th>
                    <th className="py-2.5 px-3 text-right">New level</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleItems.map((i) => {
                const sys = Number(i.quantity || 0);
                const below = sys <= Number(i.reorder_threshold || 0);
                if (tab === 'usage') {
                  const usedRaw = usageInputs[i.id];
                  const used = usedRaw !== undefined && usedRaw !== '' ? Number(usedRaw) : null;
                  return (
                    <tr key={i.id}>
                      <td className="py-2.5 px-3">
                        <span className="font-bold text-slate-800">{i.name}</span>
                        <span className="block text-[10px] text-slate-400">{i.category || 'Store'} · {i.unit || 'units'}{below ? ' · below reorder' : ''}</span>
                      </td>
                      <td className={`py-2.5 px-3 text-right font-mono font-bold ${below ? 'text-rose-700' : 'text-slate-800'}`}>{sys}</td>
                      <td className="py-2.5 px-3 text-right">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          disabled={!canUsage}
                          value={usedRaw ?? ''}
                          onChange={(e) => setUsageInputs((p) => ({ ...p, [i.id]: e.target.value }))}
                          placeholder="0"
                          className="w-24 text-right bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 font-mono disabled:opacity-60"
                        />
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">{used === null || Number.isNaN(used) ? '—' : Number((sys - used).toFixed(3))}</td>
                      <td className="py-2.5 px-3 text-right font-mono">{used === null || Number.isNaN(used) ? '—' : money(used * Number(i.cost_price || 0))}</td>
                    </tr>
                  );
                }
                const refillRaw = refillInputs[i.id];
                const refill = refillRaw !== undefined && refillRaw !== '' ? Number(refillRaw) : null;
                const costRaw = refillCosts[i.id];
                return (
                  <tr key={i.id}>
                    <td className="py-2.5 px-3">
                      <span className="font-bold text-slate-800">{i.name}</span>
                      <span className="block text-[10px] text-slate-400">{i.category || 'Store'} · {i.unit || 'units'} · cost {money(i.cost_price)}</span>
                    </td>
                    <td className={`py-2.5 px-3 text-right font-mono font-bold ${below ? 'text-rose-700' : 'text-slate-800'}`}>{sys}</td>
                    <td className="py-2.5 px-3 text-right">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        disabled={!canRestock}
                        value={refillRaw ?? ''}
                        onChange={(e) => setRefillInputs((p) => ({ ...p, [i.id]: e.target.value }))}
                        placeholder="+0"
                        className="w-24 text-right bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1.5 font-mono disabled:opacity-60"
                      />
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        disabled={!canRestock}
                        value={costRaw ?? ''}
                        onChange={(e) => setRefillCosts((p) => ({ ...p, [i.id]: e.target.value }))}
                        placeholder={String(i.cost_price ?? 0)}
                        className="w-24 text-right bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 font-mono disabled:opacity-60"
                      />
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700">{refill === null || Number.isNaN(refill) ? '—' : Number((sys + refill).toFixed(3))}</td>
                  </tr>
                );
              })}
              {visibleItems.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400">No store items found.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {tab === 'usage' ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs font-bold text-slate-600">
              {usageLines.filter((l) => l.used_qty > 0).length} item(s) · usage value <span className="text-slate-900">{money(usageTotal)}</span>
            </p>
            <span className="flex-1" />
            <button
              type="button"
              onClick={submitUsage}
              disabled={saving || !canUsage || !usageLines.some((l) => l.used_qty > 0)}
              className="px-5 py-3 rounded-xl bg-slate-900 text-white text-xs font-black disabled:opacity-50 flex items-center gap-2 hover:bg-slate-700"
            >
              {saving ? <Loader2 size={15} className="animate-spin" /> : <TrendingDown size={15} />}
              Log usage &amp; deduct stock
            </button>
          </div>
        ) : (
          <div className="flex flex-col lg:flex-row lg:items-center gap-3">
            <input
              type="text"
              value={supplierNote}
              disabled={!canRestock}
              onChange={(e) => setSupplierNote(e.target.value)}
              placeholder="Supplier / delivery note (optional) e.g. City Market rice delivery"
              className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs disabled:opacity-60"
            />
            <p className="text-xs font-bold text-slate-600">
              {refillLines.filter((l) => l.refill_qty > 0).length} refill(s) · value <span className="text-slate-900">{money(refillTotal)}</span>
            </p>
            <button
              type="button"
              onClick={submitRestock}
              disabled={saving || !canRestock || !refillLines.some((l) => l.refill_qty > 0)}
              className="px-5 py-3 rounded-xl bg-emerald-600 text-white text-xs font-black disabled:opacity-50 flex items-center gap-2 hover:bg-emerald-500"
            >
              {saving ? <Loader2 size={15} className="animate-spin" /> : <PackagePlus size={15} />}
              Add refill to stock
            </button>
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <h4 className="text-sm font-black text-slate-900">Recent stock operations</h4>
        <div className="mt-3 divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
          {logs.map((log) => (
            <div key={log.id} className="flex flex-wrap items-center gap-3 px-4 py-3 bg-white">
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${log.operation_type === 'usage' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                {log.operation_type}
              </span>
              <span className="text-sm font-black text-slate-800">{log.business_date}</span>
              <span className="text-xs text-slate-500 flex-1 min-w-[160px]">
                by {log.submitted_by_name || 'Staff'} · {(log.lines || []).length} item(s){log.notes ? ` · ${log.notes}` : ''}
              </span>
              <span className="text-xs font-mono font-bold">{money(log.total_value)}</span>
            </div>
          ))}
          {logs.length === 0 && <p className="text-xs text-slate-400 px-4 py-5 text-center">No usage or refill entries yet.</p>}
        </div>
      </div>
    </div>
  );
}
