import React, { useState, useEffect, useMemo } from 'react';
import {
  Receipt, TrendingUp, Package, Building2, Calendar, Download, Search, Loader2,
  Eye, X, ChevronLeft, ChevronRight,
} from 'lucide-react';
import { supabase, setTenantContext } from '../../lib/supabase';

const fmtKes = (v) => `KES ${Math.round(Number(v) || 0).toLocaleString()}`;

function presetDates(preset) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const iso = (d) => d.toISOString().slice(0, 10);
  const today = iso(now);
  if (preset === 'today') return { start: today, end: today };
  if (preset === '7d') return { start: iso(new Date(now.getTime() - 6 * 86400000)), end: today };
  if (preset === 'this_month') return { start: iso(new Date(y, m, 1)), end: today };
  if (preset === 'last_month') return { start: iso(new Date(y, m - 1, 1)), end: iso(new Date(y, m, 0)) };
  if (preset === '90d') return { start: iso(new Date(now.getTime() - 89 * 86400000)), end: today };
  return { start: '', end: '' }; // all time
}

export function ExpensesDashboardView({
  restaurantId,
  startDate: initialStart = '',
  endDate: initialEnd = '',
}) {
  const [preset, setPreset] = useState('this_month');
  const [fromDate, setFromDate] = useState(() => initialStart || presetDates('this_month').start);
  const [toDate, setToDate] = useState(() => initialEnd || presetDates('this_month').end);
  const [search, setSearch] = useState('');
  const [receiptFilter, setReceiptFilter] = useState('all'); // 'all' | 'with' | 'without'
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const [loading, setLoading] = useState(true);

  const [expenses, setExpenses] = useState([]);
  const [expenseItems, setExpenseItems] = useState([]);
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [poItems, setPoItems] = useState([]);

  useEffect(() => {
    if (!restaurantId) return;
    let active = true;
    (async () => {
      setLoading(true);
      try {
        setTenantContext(restaurantId);
        const [expRes, expItemsRes, poRes, poItemsRes] = await Promise.all([
          supabase.from('expenses').select('*').eq('restaurant_id', restaurantId).order('date', { ascending: false }).limit(1000),
          supabase.from('expense_items').select('*').limit(2000),
          supabase.from('purchase_orders').select('*').eq('restaurant_id', restaurantId).order('created_at', { ascending: false }).limit(500),
          supabase.from('purchase_order_items').select('*').limit(2000),
        ]);
        if (!active) return;
        const expList = Array.isArray(expRes.data) ? expRes.data : [];
        const expIds = new Set(expList.map((e) => e.id));
        const poList = Array.isArray(poRes.data) ? poRes.data : [];
        const poIds = new Set(poList.map((p) => p.id));

        setExpenses(expList);
        setExpenseItems((Array.isArray(expItemsRes.data) ? expItemsRes.data : []).filter((i) => expIds.has(i.expense_id)));
        setPurchaseOrders(poList);
        setPoItems((Array.isArray(poItemsRes.data) ? poItemsRes.data : []).filter((i) => poIds.has(i.purchase_order_id)));
      } catch (err) {
        console.error('Failed to load expenses dashboard:', err);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [restaurantId]);

  const linkExpenseToPo = async (expense, poId) => {
    const po = purchaseOrders.find((p) => String(p.id) === String(poId));
    if (!po) return;
    const desc = String(expense.description || '');
    const tagged = po.po_number && !desc.includes(po.po_number) ? `[PO #${po.po_number}] ${desc}` : desc;
    const { error } = await supabase
      .from('expenses')
      .update({ po_id: po.id, description: tagged })
      .eq('id', expense.id);
    if (error) {
      console.error('Failed to link expense to PO:', error);
      return;
    }
    setExpenses((prev) => prev.map((e) => (e.id === expense.id ? { ...e, po_id: po.id, po_number: po.po_number || null, description: tagged } : e)));
  };

  const applyPreset = (id) => {
    setPreset(id);
    const { start, end } = presetDates(id);
    setFromDate(start);
    setToDate(end);
  };

  const inRange = (dateStr) => {
    const d = String(dateStr || '').slice(0, 10);
    if (!d) return !fromDate && !toDate;
    if (fromDate && d < fromDate) return false;
    if (toDate && d > toDate) return false;
    return true;
  };

  const baseFilteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((e) => {
      if (!inRange(e.date || e.created_at)) return false;
      if (q) {
        const hay = `${e.supplier || e.vendor || ''} ${e.category || ''} ${e.description || ''} ${e.po_number || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expenses, fromDate, toDate, search]);

  const filteredExpenses = useMemo(() => {
    if (receiptFilter === 'with') return baseFilteredExpenses.filter((e) => !!e.receipt_url);
    if (receiptFilter === 'without') return baseFilteredExpenses.filter((e) => !e.receipt_url);
    return baseFilteredExpenses;
  }, [baseFilteredExpenses, receiptFilter]);

  const receiptsList = useMemo(
    () => baseFilteredExpenses.filter((e) => !!e.receipt_url),
    [baseFilteredExpenses]
  );

  useEffect(() => {
    if (lightboxIndex === null) return undefined;
    const onKey = (ev) => {
      if (ev.key === 'Escape') setLightboxIndex(null);
      if (ev.key === 'ArrowRight') setLightboxIndex((i) => (i === null ? i : (i + 1) % Math.max(1, receiptsList.length)));
      if (ev.key === 'ArrowLeft') setLightboxIndex((i) => (i === null ? i : (i - 1 + receiptsList.length) % Math.max(1, receiptsList.length)));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIndex, receiptsList.length]);

  const filteredPos = useMemo(
    () => purchaseOrders.filter((p) => inRange(p.order_date || p.created_at)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [purchaseOrders, fromDate, toDate]
  );

  const analytics = useMemo(() => {
    const expIdSet = new Set(filteredExpenses.map((e) => e.id));
    const poIdSet = new Set(filteredPos.map((p) => p.id));

    const totalExpenseSpend = filteredExpenses.reduce((s, e) => s + Number(e.amount || 0), 0);
    const totalInputTax = filteredPos.reduce((s, p) => s + Number(p.tax_amount || 0), 0);

    // Top Suppliers (from expenses; fallback/augment with POs if expenses empty)
    const supplierMap = new Map();
    const addSupplier = (name, amount) => {
      const clean = String(name || '').trim() || 'Unspecified Supplier';
      const key = clean.toLowerCase();
      const prev = supplierMap.get(key) || { supplier: clean, count: 0, total: 0 };
      prev.count += 1;
      prev.total += Number(amount || 0);
      supplierMap.set(key, prev);
    };
    filteredExpenses.forEach((e) => addSupplier(e.supplier || e.vendor || e.supplier_name, e.amount));
    if (filteredExpenses.length === 0) {
      filteredPos.forEach((p) => addSupplier(p.supplier_name, p.total_cost));
    }
    const topSuppliers = Array.from(supplierMap.values()).sort((a, b) => b.total - a.total);
    const supplierGrandTotal = topSuppliers.reduce((s, x) => s + x.total, 0) || 1;

    // Top Most Bought Items (combine expense_items + purchase_order_items in date range)
    const itemMap = new Map();
    const addItem = (name, qty, unit, total) => {
      const clean = String(name || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      const prev = itemMap.get(key) || { name: clean, qty: 0, unit: unit || 'pcs', count: 0, total: 0 };
      prev.qty += Number(qty || 1);
      prev.count += 1;
      prev.total += Number(total || 0);
      if (!prev.unit && unit) prev.unit = unit;
      itemMap.set(key, prev);
    };

    const scopedExpItems = expenseItems.filter((i) => expIdSet.has(i.expense_id));
    scopedExpItems.forEach((i) => {
      const lineTotal = Number(i.total_price ?? (Number(i.quantity || 1) * Number(i.unit_price || 0)));
      addItem(i.item_name || i.name, i.quantity, i.unit, lineTotal);
    });
    if (scopedExpItems.length === 0) {
      poItems
        .filter((i) => poIdSet.has(i.purchase_order_id))
        .forEach((i) => {
          const lineTotal = Number(i.line_total ?? (Number(i.ordered_qty || 1) * Number(i.unit_cost || 0)));
          addItem(i.item_name, i.ordered_qty, i.unit, lineTotal);
        });
    }
    const topItems = Array.from(itemMap.values()).sort((a, b) => b.total - a.total);
    const maxItemSpend = topItems[0]?.total || 1;

    return {
      totalExpenseSpend,
      totalInputTax,
      topSuppliers,
      supplierGrandTotal,
      topItems,
      maxItemSpend,
    };
  }, [filteredExpenses, filteredPos, expenseItems, poItems]);

  const exportCsv = () => {
    const header = ['Date', 'Supplier', 'Category', 'Description', 'Amount (KES)', 'Payment Method'];
    const lines = [
      header.join(','),
      ...filteredExpenses.map((e) => [
        String(e.date || e.created_at || '').slice(0, 10),
        `"${String(e.supplier || e.vendor || '').replace(/"/g, '""')}"`,
        `"${String(e.category || '').replace(/"/g, '""')}"`,
        `"${String(e.description || '').replace(/"/g, '""')}"`,
        Number(e.amount || 0),
        `"${String(e.payment_method || '').replace(/"/g, '""')}"`,
      ].join(',')),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `expenses-${fromDate || 'all'}-to-${toDate || 'all'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header & Date Range Filter */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
              <Receipt size={20} className="text-amber-600" />
              Expenses Management Dashboard
            </h2>
            <p className="text-xs text-slate-500">
              Analyze total spend, top most bought items, and top suppliers across any date range.
            </p>
          </div>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
          >
            <Download size={13} /> Export Expenses CSV
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-xl">
            {[
              { id: 'today', label: 'Today' },
              { id: '7d', label: 'Last 7d' },
              { id: 'this_month', label: 'This Month' },
              { id: 'last_month', label: 'Last Month' },
              { id: '90d', label: 'Last 90d' },
              { id: 'all', label: 'All Time' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                  preset === p.id ? 'bg-amber-400 text-black shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 text-xs">
            <Calendar size={14} className="text-slate-400" />
            <input
              type="date"
              value={fromDate}
              onChange={(e) => { setPreset('custom'); setFromDate(e.target.value); }}
              className="border border-slate-200 rounded-lg px-2 py-1 text-xs font-semibold"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => { setPreset('custom'); setToDate(e.target.value); }}
              className="border border-slate-200 rounded-lg px-2 py-1 text-xs font-semibold"
            />
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-[11px] font-bold uppercase text-slate-400">Total Expenses</p>
          <p className="text-xl font-black text-slate-900 mt-1">{fmtKes(analytics.totalExpenseSpend)}</p>
          <p className="text-[11px] text-slate-500 mt-1">{filteredExpenses.length} expense entries</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-[11px] font-bold uppercase text-slate-400">Input VAT / Tax Paid (POs)</p>
          <p className="text-xl font-black text-emerald-700 mt-1">{fmtKes(analytics.totalInputTax)}</p>
          <p className="text-[11px] text-slate-500 mt-1">
            {filteredPos.filter((p) => Number(p.tax_amount || 0) > 0).length} taxable POs
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-[11px] font-bold uppercase text-slate-400">Active Suppliers</p>
          <p className="text-xl font-black text-slate-900 mt-1">{analytics.topSuppliers.length}</p>
          <p className="text-[11px] text-slate-500 mt-1 truncate">
            Top: {analytics.topSuppliers[0]?.supplier || '—'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-4">
          <p className="text-[11px] font-bold uppercase text-slate-400">Unique Items Bought</p>
          <p className="text-xl font-black text-slate-900 mt-1">{analytics.topItems.length}</p>
          <p className="text-[11px] text-slate-500 mt-1 truncate">
            Top: {analytics.topItems[0]?.name || '—'}
          </p>
        </div>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
          <Loader2 size={16} className="animate-spin" /> Loading expense analytics…
        </div>
      ) : (
        <>
          {/* Top Bought Items & Top Suppliers Side-by-Side */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Top Most Bought Items */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <Package size={15} className="text-amber-600" /> Top Most Bought Items
                </h3>
                <span className="text-[11px] font-bold text-slate-400">{analytics.topItems.length} items</span>
              </div>
              {analytics.topItems.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">No itemized purchases in this date range.</p>
              ) : (
                <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                  {analytics.topItems.slice(0, 20).map((item, idx) => {
                    const pct = Math.max(4, Math.round((item.total / analytics.maxItemSpend) * 100));
                    return (
                      <div key={item.name} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-slate-800 truncate pr-2">
                            <span className="text-slate-400 mr-1.5">#{idx + 1}</span>
                            {item.name}
                            <span className="text-[11px] font-normal text-slate-400 ml-1.5">
                              ({Math.round(item.qty * 100) / 100} {item.unit} · {item.count}x)
                            </span>
                          </span>
                          <span className="font-mono font-black text-slate-900 whitespace-nowrap">{fmtKes(item.total)}</span>
                        </div>
                        <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div className="h-full bg-amber-400 rounded-full" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Top Suppliers (Up to Bottom) */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <Building2 size={15} className="text-emerald-700" /> Top Suppliers (Highest to Lowest)
                </h3>
                <span className="text-[11px] font-bold text-slate-400">{analytics.topSuppliers.length} suppliers</span>
              </div>
              {analytics.topSuppliers.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">No supplier spend in this date range.</p>
              ) : (
                <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                  {analytics.topSuppliers.map((sup, idx) => {
                    const share = Math.round((sup.total / analytics.supplierGrandTotal) * 100);
                    return (
                      <div key={sup.supplier} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-slate-800 truncate pr-2">
                            <span className="text-slate-400 mr-1.5">#{idx + 1}</span>
                            {sup.supplier}
                            <span className="text-[11px] font-normal text-slate-400 ml-1.5">
                              ({sup.count} · {share}%)
                            </span>
                          </span>
                          <span className="font-mono font-black text-slate-900 whitespace-nowrap">{fmtKes(sup.total)}</span>
                        </div>
                        <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${Math.max(4, share)}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Searchable Expenses Ledger */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                <TrendingUp size={15} className="text-slate-600" /> Expenses Ledger
              </h3>
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search supplier, category, notes..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-xl w-60"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: 'all', label: `All expenses (${baseFilteredExpenses.length})` },
                { id: 'with', label: `With receipt (${receiptsList.length})` },
                { id: 'without', label: `Without receipt (${baseFilteredExpenses.length - receiptsList.length})` },
              ].map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setReceiptFilter(chip.id)}
                  className={`px-3 py-1.5 rounded-full text-[11px] font-black border transition-colors ${receiptFilter === chip.id ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'}`}
                >
                  {chip.label}
                </button>
              ))}
              {receiptsList.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLightboxIndex(0)}
                  className="ml-auto px-3 py-1.5 rounded-full text-[11px] font-black border bg-slate-900 border-slate-900 text-white hover:bg-slate-800 flex items-center gap-1.5"
                >
                  <Eye size={13} /> View receipt history
                </button>
              )}
            </div>
            <div className="overflow-x-auto border border-slate-100 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-black uppercase text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Supplier</th>
                    <th className="py-2.5 px-3">Category</th>
                    <th className="py-2.5 px-3">Description</th>
                    <th className="py-2.5 px-3">PO</th>
                    <th className="py-2.5 px-3">Receipt</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredExpenses.length === 0 ? (
                    <tr><td colSpan={7} className="py-8 text-center text-slate-400">No expenses found for this date range.</td></tr>
                  ) : (
                    filteredExpenses.slice(0, 150).map((e) => (
                      <tr key={e.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">{String(e.date || e.created_at || '').slice(0, 10)}</td>
                        <td className="py-2 px-3 font-bold text-slate-800">{e.supplier || e.vendor || '—'}</td>
                        <td className="py-2 px-3 text-slate-600">{e.category || '—'}</td>
                        <td className="py-2 px-3 text-slate-500 truncate max-w-[260px]">{e.description || '—'}</td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          {(e.po_id || e.po_number) ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-black text-[10px]">PO #{e.po_number || purchaseOrders.find((p) => String(p.id) === String(e.po_id))?.po_number || 'linked'}</span>
                          ) : (
                            <select
                              aria-label="Link expense to a purchase order"
                              defaultValue=""
                              onChange={(ev) => linkExpenseToPo(e, ev.target.value)}
                              className="border border-slate-200 rounded-lg px-2 py-1 text-[11px] font-bold text-slate-700 bg-white max-w-[150px]"
                            >
                              <option value="" disabled>Link PO…</option>
                              {purchaseOrders
                                .filter((p) => !['cancelled', 'closed', 'voided'].includes(String(p.status || '').toLowerCase()))
                                .map((p) => (
                                  <option key={p.id} value={p.id}>{p.po_number} · {p.supplier_name || 'Supplier'}</option>
                                ))}
                            </select>
                          )}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          {e.receipt_url ? (
                            <button
                              type="button"
                              onClick={() => setLightboxIndex(Math.max(0, receiptsList.findIndex((r) => r.id === e.id)))}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-700 text-[11px] font-black hover:bg-blue-100"
                            >
                              <Eye size={12} /> View
                            </button>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-black text-slate-900 whitespace-nowrap">{fmtKes(e.amount)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {lightboxIndex !== null && receiptsList[lightboxIndex] && (
            <div
              className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
              onClick={() => setLightboxIndex(null)}
              role="dialog"
              aria-label="Expense receipt viewer"
            >
              <div
                className="bg-white rounded-3xl w-full max-w-3xl max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200"
                onClick={(ev) => ev.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-slate-100 shrink-0">
                  <div className="min-w-0">
                    <p className="text-sm font-black text-slate-900 truncate">
                      {receiptsList[lightboxIndex].supplier || receiptsList[lightboxIndex].vendor || 'Expense'} · {fmtKes(receiptsList[lightboxIndex].amount)}
                    </p>
                    <p className="text-[11px] font-semibold text-slate-400">
                      {String(receiptsList[lightboxIndex].date || receiptsList[lightboxIndex].created_at || '').slice(0, 10)}
                      {receiptsList[lightboxIndex].description ? ` · ${receiptsList[lightboxIndex].description}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[11px] font-black text-slate-400 mr-1">{lightboxIndex + 1} of {receiptsList.length}</span>
                    <button type="button" aria-label="Previous receipt" onClick={() => setLightboxIndex((lightboxIndex - 1 + receiptsList.length) % receiptsList.length)} className="p-2 rounded-full hover:bg-slate-100 text-slate-600"><ChevronLeft size={18} /></button>
                    <button type="button" aria-label="Next receipt" onClick={() => setLightboxIndex((lightboxIndex + 1) % receiptsList.length)} className="p-2 rounded-full hover:bg-slate-100 text-slate-600"><ChevronRight size={18} /></button>
                    <button type="button" aria-label="Close receipt viewer" onClick={() => setLightboxIndex(null)} className="p-2 rounded-full hover:bg-slate-100 text-slate-600"><X size={18} /></button>
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto bg-slate-50 flex items-center justify-center p-4">
                  {/\.pdf(\?|$)/i.test(receiptsList[lightboxIndex].receipt_url) ? (
                    <iframe title="Expense receipt PDF" src={receiptsList[lightboxIndex].receipt_url} className="w-full h-[68dvh] rounded-xl bg-white border border-slate-200" />
                  ) : (
                    <img src={receiptsList[lightboxIndex].receipt_url} alt="Uploaded expense receipt" className="max-w-full max-h-[68dvh] object-contain rounded-xl" />
                  )}
                </div>
                <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between gap-2 shrink-0">
                  <span className="text-[11px] font-bold text-slate-400">Use ← → keys to browse receipt history</span>
                  <div className="flex gap-2">
                    <a href={receiptsList[lightboxIndex].receipt_url} target="_blank" rel="noreferrer" className="px-3 py-1.5 rounded-full bg-slate-900 text-white text-[11px] font-black hover:bg-slate-800">Open original</a>
                    <a href={receiptsList[lightboxIndex].receipt_url} download target="_blank" rel="noreferrer" className="px-3 py-1.5 rounded-full bg-emerald-600 text-white text-[11px] font-black hover:bg-emerald-500 flex items-center gap-1"><Download size={12} /> Download</a>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
