import React, { useEffect, useMemo, useState } from 'react';
import {
  Boxes, Plus, Download, Upload, Search, AlertTriangle, Calendar, ArrowLeftRight,
  ClipboardCheck, ShoppingCart, Settings, ChefHat, BarChart3, Trash2, CheckCircle2,
  X, Edit3, RefreshCw, PackageCheck, Receipt, MessageCircle, Eye, Palette, Archive, RotateCcw, Copy, Mail
} from 'lucide-react';
import jsPDF from 'jspdf';
import { PojOperationsView } from './PojOperationsView';
import { supabase, setTenantContext } from '../../lib/supabase';
import {
  MANIPOS_UNITS,
  MANIPOS_MOVEMENT_TYPES,
  MANIPOS_SHRINKAGE_REASONS,
  recordInventoryMovement,
  syncAuto86MenuAvailability,
} from '../../lib/inventoryErpEngine';
import { SlideOverDrawer } from './SlideOverDrawer';
import { canNativeSharePdfFile, sharePdfViaWhatsApp } from '../../lib/whatsappPdfShare';

const REPORT_TABS = [
  { id: 'variance', label: 'Variance' },
  { id: 'expiring', label: 'Expiring Stock' },
  { id: 'stock-level', label: 'Stock Level (15 Cols)' },
  { id: 'pnl', label: 'Profit & Loss' },
  { id: 'shrinkage', label: 'Shrinkage Logs' },
  { id: 'food-cost', label: 'Food Cost Analysis' },
  { id: 'reorder', label: 'Stock Reorder' },
];

function csvEscape(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function loadPoLogoDataUrl(url) {
  if (!url) return null;
  if (String(url).startsWith('data:image/')) return url;
  try {
    const res = await fetch(url, { mode: 'cors' });
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [15, 23, 42];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function downloadCsv(filename, headers, rows) {
  const lines = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function ManiPosInventoryErpView({
  mode = 'items', // 'reports' | 'items' | 'stores' | 'recipes' | 'count' | 'transfers' | 'purchase-orders' | 'inv-settings'
  restaurantId,
  restaurantName = 'ManiPOS Store',
  settings = null,
  menuItems = [],
  orders = [],
  branches = [],
  suppliers = [],
  staffName = 'Admin',
  onRefreshDashboard,
}) {
  const [section, setSection] = useState(mode);
  useEffect(() => {
    setSection(mode);
  }, [mode]);

  const [reportTab, setReportTab] = useState('stock-level');
  const [itemsSubTab, setItemsSubTab] = useState('ingredients'); // 'ingredients' | 'sub-recipes'
  const [storesSubTab, setStoresSubTab] = useState('stock'); // 'stock' | 'batches' | 'sub-recipes' | 'movements'
  const [recipesSubTab, setRecipesSubTab] = useState('menu'); // 'menu' | 'modifiers'
  const [poSubTab, setPoSubTab] = useState('orders'); // 'orders' | 'suppliers'

  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);

  // Data collections
  const [stores, setStores] = useState([]);
  const [selectedStoreId, setSelectedStoreId] = useState('');
  const [storeStock, setStoreStock] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [subRecipes, setSubRecipes] = useState([]);
  const [batches, setBatches] = useState([]);
  const [movements, setMovements] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [modifierGroups, setModifierGroups] = useState([]);
  const [stockCounts, setStockCounts] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [reorderTemplates, setReorderTemplates] = useState([]);
  const [templateSupplier, setTemplateSupplier] = useState(null);
  const [templateLines, setTemplateLines] = useState([]);
  const [templateNotes, setTemplateNotes] = useState('');
  const [invSettings, setInvSettings] = useState({
    disable_menu_item_when_out_of_stock: false,
    auto_deduct_on_order: true,
    expiry_alert_days: 7,
  });

  // Modals / Drawers
  const [ingredientDrawer, setIngredientDrawer] = useState(null);
  const [ingForm, setIngForm] = useState({
    name: '',
    category: 'Proteins',
    unit: 'kg',
    quantity: '0',
    reorder_threshold: '5',
    cost_price: '0',
    sku: '',
    brand: '',
    supplier: '',
  });

  const [subRecipeDrawer, setSubRecipeDrawer] = useState(null);
  const [subForm, setSubForm] = useState({
    name: '',
    category: 'Prep / Sauce',
    unit: 'kg',
    use_for_preparation: true,
    yield_qty: '5',
    components: [],
  });

  // Batch modal & Shrinkage modal & Prep SubRecipe modal
  const [batchModal, setBatchModal] = useState(false);
  const [batchForm, setBatchForm] = useState({
    inventory_item_id: '',
    batch_code: '',
    quantity: '10',
    unit_cost: '0',
    expiry_date: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
  });

  const [shrinkModal, setShrinkModal] = useState(null);
  const [shrinkForm, setShrinkForm] = useState({
    quantity: '1',
    reason: MANIPOS_SHRINKAGE_REASONS[1],
    notes: '',
  });

  const [prepModal, setPrepModal] = useState(null);
  const [prepMultiplier, setPrepMultiplier] = useState('1');

  const [movementTypeFilter, setMovementTypeFilter] = useState('All');

  // Recipe BOM draft
  const [recipeTarget, setRecipeTarget] = useState({
    target_type: 'menu_item',
    menu_item_id: '',
    menu_item_name: '',
    modifier_group_id: '',
    modifier_option_name: '',
    component_type: 'ingredient',
    inventory_item_id: '',
    sub_recipe_id: '',
    quantity: '0.25',
    unit: 'kg',
  });

  // Stock Count sheet draft
  const [countInputs, setCountInputs] = useState({});
  const [countNote, setCountNote] = useState('');

  // Transfer draft
  const [transferForm, setTransferForm] = useState({
    transfer_type: 'push',
    from_store_id: '',
    to_store_id: '',
    inventory_item_id: '',
    qty: '1',
    notes: '',
  });

  // Purchase Order drawer & history controls
  const [poDrawer, setPoDrawer] = useState(false);
  const [editingPoId, setEditingPoId] = useState(null);
  const [viewingPo, setViewingPo] = useState(null);
  const [justCreatedPo, setJustCreatedPo] = useState(null);
  const [poSearch, setPoSearch] = useState('');
  const [poStatusFilter, setPoStatusFilter] = useState('all');
  const [poForm, setPoForm] = useState({
    supplier_name: '',
    store_id: '',
    order_date: new Date().toISOString().slice(0, 10),
    expected_date: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
    lines: [],
    delivery_included: false,
    delivery_address: '',
    delivery_fee: '',
    delivery_charged_to_bill: true,
    rider_name: '',
    delivery_payment_method: 'M-Pesa',
    is_taxable: false,
    tax_rate: '16',
  });
  const [showArchivedItems, setShowArchivedItems] = useState(false);
  const [archivedItemIds, setArchivedItemIds] = useState(() => {
    try {
      const raw = localStorage.getItem(restaurantId ? `manipos_archived_items_${restaurantId}` : 'manipos_archived_items');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [poQuickSupplier, setPoQuickSupplier] = useState(null);
  const [poQuickItem, setPoQuickItem] = useState(null);

  // New Store quick input
  const [newStoreName, setNewStoreName] = useState('');

  // Suppliers state (synced with prop + newly added)
  const [localSuppliers, setLocalSuppliers] = useState(suppliers);
  useEffect(() => {
    setLocalSuppliers(Array.isArray(suppliers) ? suppliers : []);
  }, [suppliers]);
  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [editingSupplierId, setEditingSupplierId] = useState(null);
  const [supplierForm, setSupplierForm] = useState({ name: '', category: 'Food & Produce', phone: '', email: '', kra_pin: '', address: '' });
  const [syncingPojHistory, setSyncingPojHistory] = useState(false);

  const poTemplateStorageKey = restaurantId ? `manipos_po_template_${restaurantId}` : 'manipos_po_template_default';
  const defaultPoTemplate = useMemo(
    () => ({
      business_name: restaurantName || 'ManiPOS Store',
      logo_url: settings?.logo_url || '',
      business_address: settings?.address || '',
      delivery_address: settings?.address || '',
      business_phone: settings?.phone || '',
      business_email: settings?.email || '',
      tax_pin: '',
      doc_title: 'PURCHASE ORDER',
      accent_color: '#f59e0b',
      header_layout: 'left',
      footer_notes: 'Please confirm item availability and delivery timeline upon receipt of this Purchase Order.',
      show_signature_line: true,
    }),
    [restaurantName, settings?.logo_url, settings?.address, settings?.phone, settings?.email]
  );
  const [poTemplate, setPoTemplate] = useState(defaultPoTemplate);

  useEffect(() => {
    let loaded = null;
    try {
      const raw = localStorage.getItem(poTemplateStorageKey);
      if (raw) loaded = JSON.parse(raw);
    } catch {
      loaded = null;
    }
    const dbTemplate = invSettings?.po_template && typeof invSettings.po_template === 'object' ? invSettings.po_template : null;
    setPoTemplate({ ...defaultPoTemplate, ...(loaded || {}), ...(dbTemplate || {}) });
  }, [poTemplateStorageKey, defaultPoTemplate, invSettings?.po_template]);

  const handlePoLogoUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        setPoTemplate((p) => ({ ...p, logo_url: reader.result }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSavePoTemplate = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      localStorage.setItem(poTemplateStorageKey, JSON.stringify(poTemplate));
      if (restaurantId) {
        setTenantContext(restaurantId);
        const { error } = await supabase
          .from('inventory_settings')
          .upsert({
            restaurant_id: restaurantId,
            disable_menu_item_when_out_of_stock: Boolean(invSettings.disable_menu_item_when_out_of_stock),
            auto_deduct_on_order: invSettings.auto_deduct_on_order !== false,
            expiry_alert_days: Number(invSettings.expiry_alert_days || 7),
            po_template: poTemplate,
          });
        if (error && !String(error.message || '').toLowerCase().includes('po_template')) {
          throw error;
        }
      }
      setNotice('Purchase Order design & branding saved.');
    } catch (err) {
      alert('Saved locally, but cloud sync note: ' + (err?.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleSyncPojHistory = async () => {
    if (!restaurantId) return;
    setSyncingPojHistory(true);
    try {
      const [invRes, ordRes] = await Promise.all([
        supabase.functions.invoke('poj-orders-sync', {
          body: { action: 'sync_inventory_and_pos', restaurant_id: restaurantId },
        }),
        supabase.functions.invoke('poj-orders-sync', {
          body: { restaurant_id: restaurantId, limit: 1000, sync_to_manipos: true },
        }),
      ]);
      const invData = invRes?.data || {};
      const ordData = ordRes?.data || {};
      if (!invData.ok && invRes?.error) throw invRes.error;
      await loadAll();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('manipos:orders-updated'));
      }
      alert(
        `POJ Sync complete!\n• Inventory items imported: ${invData.inventoryImported || 0} (of ${invData.totalPojInventory || 0})\n• Suppliers imported: ${invData.suppliersImported || 0}\n• Purchase Orders imported: ${invData.purchaseOrdersImported || 0} (of ${invData.totalPojPOs || 0})\n• Historical Orders synced: ${ordData.synced || 0} orders, ${ordData.synced_items || 0} items`
      );
    } catch (err) {
      alert('POJ Inventory/Order sync note: ' + (err?.message || err));
    } finally {
      setSyncingPojHistory(false);
    }
  };

  const handleSaveSupplier = async (e) => {
    e.preventDefault();
    if (!supplierForm.name.trim() || !restaurantId) return;
    setSaving(true);
    setTenantContext(restaurantId);
    try {
      const basePayload = {
        restaurant_id: restaurantId,
        name: supplierForm.name.trim(),
        category: supplierForm.category.trim() || 'Vendor',
        phone: supplierForm.phone.trim() || null,
        email: supplierForm.email.trim() || null,
        kra_pin: supplierForm.kra_pin.trim() || null,
        address: supplierForm.address.trim() || null,
      };
      const optionalSupplierCols = ['kra_pin', 'address', 'category'];
      let workingPayload = { ...basePayload };
      let data = null;
      let error = null;
      for (let i = 0; i <= optionalSupplierCols.length; i += 1) {
        const res = editingSupplierId
          ? await supabase
              .from('suppliers')
              .update(workingPayload)
              .eq('id', editingSupplierId)
              .eq('restaurant_id', restaurantId)
              .select('*')
              .single()
          : await supabase
              .from('suppliers')
              .insert([workingPayload])
              .select('*')
              .single();
        data = res.data;
        error = res.error;
        if (!error) break;
        const msg = String(error.message || '').toLowerCase();
        const missingCol = optionalSupplierCols.find((c) => c in workingPayload && msg.includes(c));
        if (!missingCol) break;
        const next = { ...workingPayload };
        delete next[missingCol];
        workingPayload = next;
      }
      if (error) throw error;
      if (editingSupplierId) {
        if (data) {
          setLocalSuppliers((prev) => prev.map((s) => (s.id === editingSupplierId ? data : s)));
        }
        setNotice(`Supplier "${basePayload.name}" updated.`);
      } else {
        if (data) setLocalSuppliers((prev) => [data, ...prev]);
        setNotice(`Supplier "${basePayload.name}" added.`);
      }
      setSupplierForm({ name: '', category: 'Food & Produce', phone: '', email: '', kra_pin: '', address: '' });
      setEditingSupplierId(null);
      setShowAddSupplier(false);
      onRefreshDashboard?.();
    } catch (err) {
      alert('Failed to save supplier: ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const openEditSupplier = (supplier) => {
    if (!supplier) return;
    setEditingSupplierId(supplier.id);
    setSupplierForm({
      name: supplier.name || '',
      category: supplier.category || 'Food & Produce',
      phone: supplier.phone || '',
      email: supplier.email || '',
      kra_pin: supplier.kra_pin || '',
      address: supplier.address || '',
    });
    setShowAddSupplier(true);
  };

  const handleDeleteSupplier = async (supplier) => {
    if (!supplier?.id || !restaurantId) return;
    if (!window.confirm(`Delete supplier "${supplier.name}"?`)) return;
    setSaving(true);
    setTenantContext(restaurantId);
    try {
      const { error } = await supabase
        .from('suppliers')
        .delete()
        .eq('id', supplier.id)
        .eq('restaurant_id', restaurantId);
      if (error) throw error;
      setLocalSuppliers((prev) => prev.filter((s) => s.id !== supplier.id));
      if (editingSupplierId === supplier.id) {
        setEditingSupplierId(null);
        setShowAddSupplier(false);
      }
      setNotice(`Supplier "${supplier.name}" deleted.`);
      onRefreshDashboard?.();
    } catch (err) {
      alert('Failed to delete supplier: ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const loadAll = async () => {
    if (!restaurantId) {
      setLoading(false);
      return;
    }
    setTenantContext(restaurantId);
    setLoading(true);
    try {
      const [
        stRes,
        ssRes,
        ingRes,
        subRes,
        batRes,
        movRes,
        recRes,
        modRes,
        cntRes,
        trnRes,
        poRes,
        setRes,
        supRes,
      ] = await Promise.all([
        supabase.from('inventory_stores').select('*').eq('restaurant_id', restaurantId).order('created_at', { ascending: true }),
        supabase.from('inventory_store_stock').select('*').eq('restaurant_id', restaurantId),
        supabase.from('inventory_items').select('*').eq('restaurant_id', restaurantId).order('name', { ascending: true }),
        supabase.from('inventory_sub_recipes').select('*').eq('restaurant_id', restaurantId).order('name', { ascending: true }),
        supabase.from('inventory_batches').select('*').eq('restaurant_id', restaurantId).order('expiry_date', { ascending: true }),
        supabase.from('stock_movements').select('*').eq('restaurant_id', restaurantId).order('created_at', { ascending: false }).limit(250),
        supabase.from('inventory_recipes').select('*').eq('restaurant_id', restaurantId),
        supabase.from('menu_modifier_groups').select('*').eq('restaurant_id', restaurantId),
        supabase.from('inventory_stock_counts').select('*').eq('restaurant_id', restaurantId).order('created_at', { ascending: false }).limit(50),
        supabase.from('inventory_transfers').select('*').eq('restaurant_id', restaurantId).order('created_at', { ascending: false }).limit(100),
        supabase.from('purchase_orders').select('*, purchase_order_items (*)').eq('restaurant_id', restaurantId).order('created_at', { ascending: false }).limit(2000),
        supabase.from('inventory_settings').select('*').eq('restaurant_id', restaurantId).maybeSingle(),
        supabase.from('suppliers').select('*').eq('restaurant_id', restaurantId).order('name', { ascending: true }),
      ]);

      if (!stRes.error) {
        const sList = stRes.data || [];
        setStores(sList);
        if (!selectedStoreId && sList[0]?.id) setSelectedStoreId(sList[0].id);
      }
      if (!ssRes.error) setStoreStock(ssRes.data || []);
      if (!ingRes.error) setIngredients(ingRes.data || []);
      if (!subRes.error) setSubRecipes(subRes.data || []);
      if (!batRes.error) setBatches(batRes.data || []);
      if (!movRes.error) setMovements(movRes.data || []);
      if (!recRes.error) setRecipes(recRes.data || []);
      if (!modRes.error) setModifierGroups(modRes.data || []);
      if (!cntRes.error) setStockCounts(cntRes.data || []);
      if (!trnRes.error) setTransfers(trnRes.data || []);
      if (!poRes.error) {
        setPurchaseOrders(poRes.data || []);
      } else {
        // Fallback when nested purchase_order_items join fails on older schema caches
        const plainPoRes = await supabase
          .from('purchase_orders')
          .select('*')
          .eq('restaurant_id', restaurantId)
          .order('created_at', { ascending: false })
          .limit(2000);
        if (!plainPoRes.error) {
          const poList = plainPoRes.data || [];
          const poIds = poList.map((p) => p.id).filter(Boolean);
          let itemsByPo = new Map();
          if (poIds.length > 0) {
            const poItemsRes = await supabase
              .from('purchase_order_items')
              .select('*')
              .in('purchase_order_id', poIds);
            if (!poItemsRes.error && Array.isArray(poItemsRes.data)) {
              poItemsRes.data.forEach((it) => {
                const list = itemsByPo.get(it.purchase_order_id) || [];
                list.push(it);
                itemsByPo.set(it.purchase_order_id, list);
              });
            }
          }
          setPurchaseOrders(
            poList.map((p) => ({
              ...p,
              purchase_order_items: itemsByPo.get(p.id) || p.purchase_order_items || [],
            }))
          );
        } else {
          setNotice(`Could not load Purchase Orders: ${plainPoRes.error.message || poRes.error.message}`);
        }
      }
      if (!setRes.error && setRes.data) setInvSettings(setRes.data);
      if (!supRes.error && Array.isArray(supRes.data)) setLocalSuppliers(supRes.data);
      try {
        const tplRes = await supabase
          .from('supplier_reorder_templates')
          .select('*')
          .eq('restaurant_id', restaurantId)
          .order('supplier_name', { ascending: true });
        if (!tplRes.error) setReorderTemplates(tplRes.data || []);
      } catch (_) {
        // Template table may not exist on older deployments yet.
      }
    } catch (err) {
      console.warn('Inventory ERP load note:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [restaurantId]);

  const ingredientMap = useMemo(() => new Map(ingredients.map((i) => [i.id, i])), [ingredients]);
  const subRecipeMap = useMemo(() => new Map(subRecipes.map((s) => [s.id, s])), [subRecipes]);

  const storeStockQty = (itemId) => {
    if (!selectedStoreId) return Number(ingredientMap.get(itemId)?.quantity || 0);
    const hit = storeStock.find((s) => s.store_id === selectedStoreId && s.inventory_item_id === itemId);
    return hit ? Number(hit.quantity || 0) : Number(ingredientMap.get(itemId)?.quantity || 0);
  };

  const isItemArchived = (item) => Boolean(item?.is_archived) || archivedItemIds.includes(item?.id);

  const archivedCount = useMemo(
    () => ingredients.filter((i) => isItemArchived(i)).length,
    [ingredients, archivedItemIds]
  );

  const activeIngredients = useMemo(
    () => ingredients.filter((i) => !isItemArchived(i)),
    [ingredients, archivedItemIds]
  );

  const filteredIngredients = useMemo(() => {
    const base = ingredients.filter((i) => (showArchivedItems ? isItemArchived(i) : !isItemArchived(i)));
    if (!search.trim()) return base;
    const q = search.toLowerCase().trim();
    return base.filter(
      (i) =>
        String(i.name || '').toLowerCase().includes(q) ||
        String(i.category || '').toLowerCase().includes(q) ||
        String(i.sku || '').toLowerCase().includes(q)
    );
  }, [ingredients, search, showArchivedItems, archivedItemIds]);

  const handleToggleArchiveIngredient = async (item) => {
    if (!item?.id || !restaurantId) return;
    const currentlyArchived = isItemArchived(item);
    const nextArchived = !currentlyArchived;
    setTenantContext(restaurantId);
    const storageKey = `manipos_archived_items_${restaurantId}`;
    const nextIds = nextArchived
      ? Array.from(new Set([...archivedItemIds, item.id]))
      : archivedItemIds.filter((id) => id !== item.id);
    setArchivedItemIds(nextIds);
    try {
      localStorage.setItem(storageKey, JSON.stringify(nextIds));
    } catch {
      // ignore storage errors
    }
    try {
      const { error } = await supabase
        .from('inventory_items')
        .update({ is_archived: nextArchived })
        .eq('id', item.id)
        .eq('restaurant_id', restaurantId);
      if (!error) {
        setIngredients((prev) => prev.map((row) => (row.id === item.id ? { ...row, is_archived: nextArchived } : row)));
      }
    } catch {
      // column may not exist yet; localStorage state handles archive cleanly
    }
    setNotice(nextArchived ? `"${item.name}" archived. You can restore it anytime from Archived items.` : `"${item.name}" restored to active store items.`);
  };

  // --- CRUD HANDLERS ---
  const saveIngredient = async (e) => {
    e.preventDefault();
    if (!restaurantId) return;
    setSaving(true);
    try {
      const payload = {
        restaurant_id: restaurantId,
        name: ingForm.name.trim(),
        category: ingForm.category.trim() || 'Other',
        unit: ingForm.unit || 'kg',
        quantity: Number(ingForm.quantity || 0),
        reorder_threshold: Number(ingForm.reorder_threshold || 0),
        cost_price: Number(ingForm.cost_price || 0),
        sku: ingForm.sku.trim() || null,
        brand: ingForm.brand.trim() || null,
        supplier: ingForm.supplier.trim() || null,
      };
      let res;
      if (ingredientDrawer && ingredientDrawer !== 'new' && ingredientDrawer.id) {
        res = await supabase.from('inventory_items').update(payload).eq('id', ingredientDrawer.id).eq('restaurant_id', restaurantId);
      } else {
        res = await supabase.from('inventory_items').insert([payload]).select('*').single();
        if (!res.error && res.data?.id && Number(payload.quantity) > 0) {
          await recordInventoryMovement({
            restaurantId,
            inventoryItemId: res.data.id,
            storeId: selectedStoreId || null,
            movementType: 'Manual Update',
            quantityDelta: Number(payload.quantity),
            staffName,
            notes: 'Initial Ingredient Stock',
          });
        }
      }
      if (res.error) throw res.error;
      setIngredientDrawer(null);
      setNotice('Ingredient saved.');
      await loadAll();
      await onRefreshDashboard?.();
    } catch (err) {
      alert('Failed to save ingredient: ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleCsvUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !restaurantId) return;
    try {
      const text = await file.text();
      const rows = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(1)
        .map((line) => line.split(',').map((c) => c.replace(/^"|"$/g, '').trim()));
      const inserts = rows
        .filter((cols) => cols[0])
        .map((cols) => ({
          restaurant_id: restaurantId,
          name: cols[0],
          category: cols[1] || 'Other',
          unit: MANIPOS_UNITS.includes(cols[2]) ? cols[2] : (cols[2] || 'kg'),
          quantity: Number(cols[3] || 0),
          reorder_threshold: Number(cols[4] || 5),
          cost_price: Number(cols[5] || 0),
          sku: cols[6] || null,
        }));
      if (inserts.length === 0) {
        alert('CSV had no valid ingredient rows.');
        return;
      }
      const { error } = await supabase.from('inventory_items').insert(inserts);
      if (error) throw error;
      setNotice(`Imported ${inserts.length} ingredients from CSV.`);
      await loadAll();
    } catch (err) {
      alert('CSV import error: ' + (err.message || err));
    } finally {
      e.target.value = '';
    }
  };

  const saveSubRecipe = async (e) => {
    e.preventDefault();
    if (!restaurantId) return;
    setSaving(true);
    try {
      const totalBatchCost = (subForm.components || []).reduce(
        (s, c) => s + Number(c.qty || 0) * Number(ingredientMap.get(c.inventory_item_id)?.cost_price || c.unit_cost || 0),
        0
      );
      const yieldQty = Math.max(0.01, Number(subForm.yield_qty || 1));
      const payload = {
        restaurant_id: restaurantId,
        name: subForm.name.trim(),
        category: subForm.category.trim() || 'Prep / Sauce',
        unit: subForm.unit || 'kg',
        use_for_preparation: subForm.use_for_preparation,
        yield_qty: yieldQty,
        components: subForm.components || [],
        unit_cost: Number((totalBatchCost / yieldQty).toFixed(2)),
      };
      let res;
      if (subRecipeDrawer && subRecipeDrawer !== 'new' && subRecipeDrawer.id) {
        res = await supabase.from('inventory_sub_recipes').update(payload).eq('id', subRecipeDrawer.id);
      } else {
        res = await supabase.from('inventory_sub_recipes').insert([payload]);
      }
      if (res.error) throw res.error;
      setSubRecipeDrawer(null);
      setNotice('Sub-recipe saved.');
      await loadAll();
    } catch (err) {
      alert('Could not save sub-recipe (apply Wave 4 migration if table missing): ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handlePrepareSubRecipe = async (e) => {
    e.preventDefault();
    if (!prepModal?.id || !restaurantId) return;
    const mult = Math.max(0.1, Number(prepMultiplier || 1));
    setSaving(true);
    try {
      const comps = Array.isArray(prepModal.components) ? prepModal.components : [];
      for (const c of comps) {
        await recordInventoryMovement({
          restaurantId,
          inventoryItemId: c.inventory_item_id,
          storeId: selectedStoreId || null,
          movementType: 'Preparation',
          quantityDelta: -(Number(c.qty || 0) * mult),
          staffName,
          notes: `Prepared ${mult}x batch of ${prepModal.name}`,
        });
      }
      const nextSubQty = Number(prepModal.current_stock || 0) + Number(prepModal.yield_qty || 1) * mult;
      await supabase.from('inventory_sub_recipes').update({ current_stock: nextSubQty }).eq('id', prepModal.id);
      setPrepModal(null);
      setNotice(`Prepared ${(Number(prepModal.yield_qty || 1) * mult).toFixed(2)} ${prepModal.unit} of ${prepModal.name}.`);
      await loadAll();
    } catch (err) {
      alert('Failed to prepare sub-recipe: ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBatch = async (e) => {
    e.preventDefault();
    if (!batchForm.inventory_item_id || !restaurantId) return;
    setSaving(true);
    try {
      const qty = Number(batchForm.quantity || 0);
      const { error } = await supabase.from('inventory_batches').insert([
        {
          restaurant_id: restaurantId,
          store_id: selectedStoreId || null,
          inventory_item_id: batchForm.inventory_item_id,
          batch_code: batchForm.batch_code.trim() || `B-${Date.now().toString().slice(-6)}`,
          quantity: qty,
          unit_cost: Number(batchForm.unit_cost || 0),
          expiry_date: batchForm.expiry_date,
        },
      ]);
      if (error) throw error;
      if (qty > 0) {
        await recordInventoryMovement({
          restaurantId,
          inventoryItemId: batchForm.inventory_item_id,
          storeId: selectedStoreId || null,
          movementType: 'Purchase',
          quantityDelta: qty,
          unitCost: Number(batchForm.unit_cost || 0),
          staffName,
          referenceCode: batchForm.batch_code.trim() || 'BATCH',
          notes: `Added Batch exp ${batchForm.expiry_date}`,
        });
      }
      setBatchModal(false);
      setNotice('Batch added & stock updated.');
      await loadAll();
    } catch (err) {
      alert('Batch save failed: ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleLogShrinkage = async (e) => {
    e.preventDefault();
    if (!shrinkModal?.id || !restaurantId) return;
    const qty = Math.abs(Number(shrinkForm.quantity || 0));
    if (qty <= 0) return;
    setSaving(true);
    try {
      await recordInventoryMovement({
        restaurantId,
        inventoryItemId: shrinkModal.id,
        storeId: selectedStoreId || null,
        movementType: 'Shrinkage',
        quantityDelta: -qty,
        reason: shrinkForm.reason,
        staffName,
        notes: shrinkForm.notes.trim() || shrinkForm.reason,
      });
      await syncAuto86MenuAvailability(restaurantId);
      setShrinkModal(null);
      setNotice(`Logged Shrinkage (-${qty} ${shrinkModal.unit}) for ${shrinkModal.name}.`);
      await loadAll();
    } catch (err) {
      alert('Failed to log shrinkage: ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleAddRecipeLink = async (e) => {
    e.preventDefault();
    if (!restaurantId) return;
    setSaving(true);
    try {
      const mItem = menuItems.find((m) => m.id === recipeTarget.menu_item_id);
      const isMenuTarget = recipesSubTab === 'menu';
      const payload = {
        restaurant_id: restaurantId,
        target_type: isMenuTarget ? 'menu_item' : 'modifier_option',
        menu_item_id: isMenuTarget ? recipeTarget.menu_item_id || null : null,
        menu_item_name: isMenuTarget
          ? (mItem?.name || recipeTarget.menu_item_name)
          : recipeTarget.modifier_option_name,
        modifier_group_id: !isMenuTarget ? recipeTarget.modifier_group_id || null : null,
        modifier_option_name: !isMenuTarget ? recipeTarget.modifier_option_name : null,
        component_type: recipeTarget.component_type,
        inventory_item_id: recipeTarget.component_type === 'ingredient' ? recipeTarget.inventory_item_id : null,
        sub_recipe_id: recipeTarget.component_type === 'sub_recipe' ? recipeTarget.sub_recipe_id : null,
        quantity: Number(recipeTarget.quantity || 1),
        unit: recipeTarget.unit || 'kg',
      };
      const { error } = await supabase.from('inventory_recipes').insert([payload]);
      if (error) throw error;
      setNotice('Recipe BOM component linked.');
      await loadAll();
    } catch (err) {
      alert('Could not link recipe (apply Wave 4 migration if table missing): ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitStockCount = async () => {
    if (!restaurantId) return;
    const changedLines = ingredients
      .filter((i) => countInputs[i.id] !== undefined && countInputs[i.id] !== '')
      .map((i) => {
        const sysQty = storeStockQty(i.id);
        const cntQty = Number(countInputs[i.id]);
        const varQty = Number((cntQty - sysQty).toFixed(3));
        const varVal = Number((varQty * Number(i.cost_price || 0)).toFixed(2));
        return {
          inventory_item_id: i.id,
          name: i.name,
          unit: i.unit,
          system_qty: sysQty,
          counted_qty: cntQty,
          variance_qty: varQty,
          variance_value: varVal,
        };
      });

    if (changedLines.length === 0) {
      alert('Enter counted quantities for at least one ingredient first.');
      return;
    }

    setSaving(true);
    try {
      const ref = `CNT-${Date.now().toString().slice(-6)}`;
      const totalVarVal = changedLines.reduce((s, l) => s + l.variance_value, 0);
      const { error } = await supabase.from('inventory_stock_counts').insert([
        {
          restaurant_id: restaurantId,
          store_id: selectedStoreId || null,
          count_reference: ref,
          counted_by: staffName,
          status: 'completed',
          lines: changedLines,
          total_variance_value: totalVarVal,
          notes: countNote.trim() || null,
        },
      ]);
      if (error) throw error;

      for (const l of changedLines) {
        if (l.variance_qty !== 0) {
          await recordInventoryMovement({
            restaurantId,
            inventoryItemId: l.inventory_item_id,
            storeId: selectedStoreId || null,
            movementType: 'Reconciliation',
            quantityDelta: l.variance_qty,
            reason: 'Inventory Count',
            staffName,
            referenceCode: ref,
            notes: `Physical Count Variance (${l.system_qty} -> ${l.counted_qty})`,
          });
        }
      }
      setCountInputs({});
      setCountNote('');
      setNotice(`Stock Count ${ref} posted & ${changedLines.length} items reconciled.`);
      await loadAll();
    } catch (err) {
      alert('Failed to post stock count: ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitTransfer = async (e) => {
    e.preventDefault();
    if (!transferForm.inventory_item_id || !transferForm.from_store_id || !transferForm.to_store_id) {
      alert('Select Source Store, Destination Store, and Ingredient.');
      return;
    }
    if (transferForm.from_store_id === transferForm.to_store_id) {
      alert('Source and Destination stores must be different.');
      return;
    }
    const qty = Math.abs(Number(transferForm.qty || 0));
    if (qty <= 0) return;

    const item = ingredientMap.get(transferForm.inventory_item_id);
    setSaving(true);
    try {
      const isPush = transferForm.transfer_type === 'push';
      const { error } = await supabase.from('inventory_transfers').insert([
        {
          restaurant_id: restaurantId,
          transfer_type: transferForm.transfer_type,
          from_store_id: transferForm.from_store_id,
          to_store_id: transferForm.to_store_id,
          status: isPush ? 'completed' : 'pending',
          lines: [{ inventory_item_id: item?.id, name: item?.name, qty, unit: item?.unit }],
          requested_by: staffName,
          notes: transferForm.notes.trim() || null,
        },
      ]);
      if (error) throw error;

      if (isPush) {
        await recordInventoryMovement({
          restaurantId,
          inventoryItemId: item.id,
          storeId: transferForm.from_store_id,
          movementType: 'Outbound transfer',
          quantityDelta: -qty,
          staffName,
          notes: `Transfer out (${qty} ${item.unit})`,
        });
        await recordInventoryMovement({
          restaurantId,
          inventoryItemId: item.id,
          storeId: transferForm.to_store_id,
          movementType: 'Inbound transfer',
          quantityDelta: qty,
          staffName,
          notes: `Transfer in (${qty} ${item.unit})`,
        });
      }
      setNotice(isPush ? 'Inter-store transfer completed.' : 'Pull transfer request created (pending fulfillment).');
      await loadAll();
    } catch (err) {
      alert('Transfer failed: ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const fulfillTransferRequest = async (trn) => {
    setSaving(true);
    try {
      for (const l of trn.lines || []) {
        await recordInventoryMovement({
          restaurantId,
          inventoryItemId: l.inventory_item_id,
          storeId: trn.from_store_id,
          movementType: 'Outbound transfer',
          quantityDelta: -Math.abs(Number(l.qty || 0)),
          staffName,
          notes: `Fulfilled Pull Request`,
        });
        await recordInventoryMovement({
          restaurantId,
          inventoryItemId: l.inventory_item_id,
          storeId: trn.to_store_id,
          movementType: 'Inbound transfer',
          quantityDelta: Math.abs(Number(l.qty || 0)),
          staffName,
          notes: `Received Pull Request`,
        });
      }
      await supabase.from('inventory_transfers').update({ status: 'completed' }).eq('id', trn.id);
      setNotice('Transfer request fulfilled & stock moved.');
      await loadAll();
    } catch (err) {
      alert('Could not fulfill transfer: ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const getPoLines = (po) => {
    const raw = Array.isArray(po?.purchase_order_items) && po.purchase_order_items.length > 0
      ? po.purchase_order_items
      : (Array.isArray(po?.items) ? po.items : []);
    return raw.map((l) => {
      const qty = Number(l.ordered_qty ?? l.qty ?? l.quantity ?? 1);
      const unitCost = Number(l.unit_cost ?? l.unit_price ?? l.price ?? 0);
      return {
        inventory_item_id: l.inventory_item_id || l.id || '',
        item_name: l.item_name || l.name || 'Item',
        unit: l.unit || 'pcs',
        ordered_qty: qty,
        unit_cost: unitCost,
        line_total: Number(l.line_total || 0) || qty * unitCost,
      };
    });
  };

  const getPoTotal = (po) => {
    const direct = Number(po?.total_cost || po?.total_amount || 0);
    if (direct > 0) return direct;
    return getPoLines(po).reduce((s, l) => s + l.line_total, 0);
  };

  const downloadPoPdf = async (po, { download = true } = {}) => {
    if (!po) return null;
    try {
      const lines = getPoLines(po);
      const total = getPoTotal(po);
      const sup = localSuppliers.find((s) => String(s.name || '').trim().toLowerCase() === String(po.supplier_name || '').trim().toLowerCase());
      const doc = new jsPDF({ unit: 'pt', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();
      const [accentR, accentG, accentB] = hexToRgb(poTemplate.accent_color || '#f59e0b');
      const businessName = poTemplate.business_name || restaurantName || 'ManiPOS Store';
      const docTitle = poTemplate.doc_title || 'PURCHASE ORDER';
      const orderDateStr = po.order_date
        ? String(po.order_date).slice(0, 10)
        : (po.created_at ? String(po.created_at).slice(0, 10) : new Date().toISOString().slice(0, 10));
      const deliveryDateStr = po.expected_date ? String(po.expected_date).slice(0, 10) : '—';
      const deliveryAddr = po.delivery_address || poTemplate.delivery_address || poTemplate.business_address || '';
      const deliveryFeeAmt = Number(po.delivery_fee || 0);
      const hasDelivery = Boolean(po.delivery_included || deliveryFeeAmt > 0 || po.delivery_address);

      // Top accent bar
      doc.setFillColor(accentR, accentG, accentB);
      doc.rect(0, 0, pageWidth, 8, 'F');

      let y = 38;
      const logoDataUrl = poTemplate.logo_url ? await loadPoLogoDataUrl(poTemplate.logo_url) : null;

      // Top Left: Supplier Business Name + PO Meta (Doc Title, PO #, Order Date, Delivery Date)
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.setTextColor(accentR, accentG, accentB);
      doc.text(docTitle, 40, y + 14);

      doc.setFontSize(11);
      doc.setTextColor(15, 23, 42);
      doc.text(`Supplier: ${po.supplier_name || 'General Supplier'}`, 40, y + 31);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(71, 85, 105);
      let leftY = y + 44;
      if (sup?.address) {
        doc.text(`Location: ${sup.address}`, 40, leftY);
        leftY += 12;
      }
      if (sup?.kra_pin) {
        doc.text(`KRA PIN: ${sup.kra_pin}`, 40, leftY);
        leftY += 12;
      }
      if (sup?.phone || po.supplier_phone) {
        doc.text(`Supplier Tel: ${sup?.phone || po.supplier_phone}`, 40, leftY);
        leftY += 12;
      }
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(`PO #: ${po.po_number || 'PO'}`, 40, leftY);
      leftY += 12;
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(71, 85, 105);
      doc.text(`Order Date: ${orderDateStr}`, 40, leftY);
      leftY += 12;
      doc.text(`Delivery Date: ${deliveryDateStr}`, 40, leftY);
      leftY += 12;

      // Top Right: Company Logo + Our Company Details (Name, Location, KRA PIN, Email, Phone)
      if (logoDataUrl) {
        try {
          doc.addImage(logoDataUrl, pageWidth - 94, y, 54, 54);
        } catch {
          // ignore image decode error
        }
      }
      const rightTextX = logoDataUrl ? pageWidth - 104 : pageWidth - 40;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      doc.setTextColor(15, 23, 42);
      doc.text(businessName, rightTextX, y + 14, { align: 'right' });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(71, 85, 105);
      let rightY = y + 28;
      if (poTemplate.business_address) {
        doc.text(`Location: ${poTemplate.business_address}`, rightTextX, rightY, { align: 'right' });
        rightY += 12;
      }
      if (poTemplate.tax_pin) {
        doc.text(`KRA PIN: ${poTemplate.tax_pin}`, rightTextX, rightY, { align: 'right' });
        rightY += 12;
      }
      if (poTemplate.business_phone) {
        doc.text(`Tel: ${poTemplate.business_phone}`, rightTextX, rightY, { align: 'right' });
        rightY += 12;
      }
      if (poTemplate.business_email) {
        doc.text(`Email: ${poTemplate.business_email}`, rightTextX, rightY, { align: 'right' });
        rightY += 12;
      }

      y = Math.max(leftY, rightY, y + 66) + 8;

      doc.setDrawColor(accentR, accentG, accentB);
      doc.setLineWidth(1.2);
      doc.line(40, y, pageWidth - 40, y);
      y += 16;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text(`Status: ${String(po.status || 'ordered').toUpperCase()}`, 40, y);
      if (po.created_by) {
        doc.text(`Prepared By: ${po.created_by}`, pageWidth - 40, y, { align: 'right' });
      }
      y += 18;

      doc.setFillColor(248, 250, 252);
      doc.rect(40, y - 12, pageWidth - 80, 20, 'F');
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.75);
      doc.line(40, y + 8, pageWidth - 40, y + 8);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text('Item', 46, y);
      doc.text('Qty', 290, y, { align: 'right' });
      doc.text('Unit', 335, y);
      doc.text('Unit Price', 445, y, { align: 'right' });
      doc.text('Total (KES)', pageWidth - 46, y, { align: 'right' });
      y += 22;

      doc.setFont('helvetica', 'normal');
      lines.forEach((l) => {
        if (y > 720) {
          doc.addPage();
          y = 48;
        }
        doc.text(String(l.item_name || 'Item').slice(0, 38), 46, y);
        doc.text(String(l.ordered_qty), 290, y, { align: 'right' });
        doc.text(String(l.unit || 'pcs'), 335, y);
        doc.text(`KES ${Number(l.unit_cost || 0).toLocaleString()}`, 445, y, { align: 'right' });
        doc.text(`KES ${Number(l.line_total || 0).toLocaleString()}`, pageWidth - 46, y, { align: 'right' });
        y += 18;
      });

      // Delivery address & fee rendered as an item row
      if (hasDelivery) {
        if (y > 720) {
          doc.addPage();
          y = 48;
        }
        const billMode = po.delivery_charged_to_bill === false ? 'Paid Separately' : 'Included in Bill';
        const delLabel = `Delivery${deliveryAddr ? ` to ${deliveryAddr}` : ''} (${billMode})`.slice(0, 46);
        doc.text(delLabel, 46, y);
        doc.text('1', 290, y, { align: 'right' });
        doc.text('trip', 335, y);
        doc.text(`KES ${deliveryFeeAmt.toLocaleString()}`, 445, y, { align: 'right' });
        doc.text(
          po.delivery_charged_to_bill === false ? 'Paid Separately' : `KES ${deliveryFeeAmt.toLocaleString()}`,
          pageWidth - 46,
          y,
          { align: 'right' }
        );
        y += 18;
      }

      if (po.notes) {
        y += 6;
        doc.setFontSize(9);
        doc.setTextColor(71, 85, 105);
        doc.text(`Notes: ${String(po.notes).slice(0, 110)}`, 40, y);
        y += 16;
      }

      y += 8;
      doc.setDrawColor(accentR, accentG, accentB);
      doc.line(40, y, pageWidth - 40, y);
      y += 22;
      doc.setFontSize(13);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(`TOTAL: KES ${total.toLocaleString()}`, pageWidth - 40, y, { align: 'right' });

      y += 32;
      if (y > 740) {
        doc.addPage();
        y = 48;
      }
      if (poTemplate.footer_notes) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(100, 116, 139);
        doc.text(String(poTemplate.footer_notes).slice(0, 140), 40, y);
        y += 20;
      }
      if (poTemplate.show_signature_line) {
        doc.setDrawColor(148, 163, 184);
        doc.line(40, y + 12, 220, y + 12);
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text('Authorized Signature & Stamp', 40, y + 24);
        y += 36;
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(71, 85, 105);
      doc.text(`Purchase Order Generated by ${businessName}`, pageWidth / 2, Math.max(y + 12, 800), { align: 'center' });

      const safeFile = String(po.po_number || 'purchase-order').replace(/[^a-zA-Z0-9._-]+/g, '-');
      const fileName = `${safeFile}.pdf`;
      if (download) {
        doc.save(fileName);
      }
      return { doc, fileName };
    } catch (err) {
      alert('Failed to generate PO PDF: ' + (err?.message || err));
      return null;
    }
  };

  const sendPoViaWhatsApp = async (po) => {
    if (!po) return;
    const pendingPopup = !canNativeSharePdfFile() && typeof window !== 'undefined'
      ? window.open('about:blank', '_blank')
      : null;

    const lines = getPoLines(po);
    const total = getPoTotal(po);
    const sup = localSuppliers.find((s) => String(s.name || '').trim().toLowerCase() === String(po.supplier_name || '').trim().toLowerCase());
    const rawPhone = String(sup?.phone || po.supplier_phone || '').trim();
    const orderDateStr = po.order_date
      ? String(po.order_date).slice(0, 10)
      : (po.created_at ? String(po.created_at).slice(0, 10) : new Date().toISOString().slice(0, 10));
    const deliveryDateStr = po.expected_date ? String(po.expected_date).slice(0, 10) : '';
    const deliveryAddr = po.delivery_address || poTemplate.delivery_address || poTemplate.business_address || '';
    const itemLines = lines
      .map((l, i) => `${i + 1}. ${l.item_name} — ${l.ordered_qty} ${l.unit} @ KES ${Number(l.unit_cost || 0).toLocaleString()} = KES ${Number(l.line_total || 0).toLocaleString()}`)
      .join('\n');
    const businessName = poTemplate.business_name || restaurantName || 'ManiPOS Store';
    const msg = [
      `*PURCHASE ORDER: ${po.po_number || ''}*`,
      `From: ${businessName}`,
      `Supplier: ${po.supplier_name || 'Supplier'}`,
      `Order Date: ${orderDateStr}`,
      deliveryDateStr ? `Delivery Date: ${deliveryDateStr}` : '',
      deliveryAddr ? `Delivery Address: ${deliveryAddr}` : '',
      '',
      itemLines || 'See attached PO PDF',
      '',
      po.notes ? `${po.notes}\n` : '',
      `*TOTAL: KES ${total.toLocaleString()}*`,
      `_Purchase Order Generated by ${businessName}_`,
    ].filter(Boolean).join('\n');

    const pdfResult = await downloadPoPdf(po, { download: false });
    if (!pdfResult?.doc) {
      if (pendingPopup && !pendingPopup.closed) pendingPopup.close();
      return;
    }

    await sharePdfViaWhatsApp({
      doc: pdfResult.doc,
      fileName: pdfResult.fileName,
      phone: rawPhone,
      message: msg,
      title: `Purchase Order ${po.po_number || ''}`,
      pendingPopup,
      onFallbackNotice: (note) => setNotice(note),
    });
  };

  const openEditPo = (po) => {
    if (!po) return;
    const lines = getPoLines(po);
    setEditingPoId(po.id);
    setPoForm({
      supplier_name: po.supplier_name || '',
      store_id: po.store_id || selectedStoreId || '',
      order_date: po.order_date
        ? String(po.order_date).slice(0, 10)
        : (po.created_at ? String(po.created_at).slice(0, 10) : new Date().toISOString().slice(0, 10)),
      expected_date: po.expected_date ? String(po.expected_date).slice(0, 10) : new Date().toISOString().slice(0, 10),
      lines: lines.length > 0 ? lines : [],
      delivery_included: Boolean(po.delivery_included || Number(po.delivery_fee || 0) > 0 || po.delivery_address),
      delivery_address: po.delivery_address || poTemplate.delivery_address || poTemplate.business_address || '',
      delivery_fee: po.delivery_fee ? String(po.delivery_fee) : '',
      delivery_charged_to_bill: po.delivery_charged_to_bill !== false,
      rider_name: po.rider_name || '',
      delivery_payment_method: po.delivery_payment_method || 'M-Pesa',
    });
    setPoQuickSupplier(null);
    setPoQuickItem(null);
    setPoDrawer(true);
  };

  const handleDeletePo = async (po) => {
    if (!po?.id || !restaurantId) return;
    if (!window.confirm(`Delete Purchase Order ${po.po_number || ''}? This cannot be undone.`)) return;
    setSaving(true);
    setTenantContext(restaurantId);
    try {
      await supabase.from('purchase_order_items').delete().eq('purchase_order_id', po.id);
      const { error } = await supabase
        .from('purchase_orders')
        .delete()
        .eq('id', po.id)
        .eq('restaurant_id', restaurantId);
      if (error) throw error;
      if (viewingPo?.id === po.id) setViewingPo(null);
      setNotice(`Deleted Purchase Order ${po.po_number || ''}.`);
      await loadAll();
    } catch (err) {
      alert('Failed to delete Purchase Order: ' + (err?.message || err));
    } finally {
      setSaving(false);
    }
  };

  const createPurchaseOrder = async ({ supplierName, lines, orderDate, expectedDate, notes, storeId, isTaxable, taxRate }) => {
    const cleanLines = (lines || []).filter((l) => Number(l.ordered_qty || 0) > 0);
    if (!cleanLines.length) throw new Error('No order lines to save.');
    const itemsTotal = cleanLines.reduce((s, l) => s + Number(l.ordered_qty || 0) * Number(l.unit_cost || 0), 0);
    const rate = isTaxable ? Number(taxRate || 0) : 0;
    const taxAmount = rate ? Math.round(itemsTotal * (rate / 100) * 100) / 100 : 0;
    const basePayload = {
      restaurant_id: restaurantId,
      po_number: `PO-${Date.now().toString().slice(-6)}`,
      supplier_name: supplierName || 'General Supplier',
      store_id: storeId || selectedStoreId || null,
      status: 'ordered',
      total_cost: itemsTotal + taxAmount,
      order_date: orderDate,
      created_at: new Date(`${orderDate}T12:00:00`).toISOString(),
      expected_date: expectedDate || null,
      notes: notes || null,
      created_by: staffName,
      is_taxable: Boolean(isTaxable),
      tax_rate: rate,
      tax_amount: taxAmount,
    };
    const optionalCols = ['order_date', 'notes', 'is_taxable', 'tax_rate', 'tax_amount'];
    let working = { ...basePayload };
    let poData = null;
    let poErr = null;
    for (let i = 0; i <= optionalCols.length; i += 1) {
      const res = await supabase.from('purchase_orders').insert([working]).select('*').single();
      poData = res.data;
      poErr = res.error;
      if (!poErr) break;
      const msg = String(poErr.message || '').toLowerCase();
      const missingCol = optionalCols.find((c) => c in working && msg.includes(c));
      if (!missingCol) break;
      const next = { ...working };
      delete next[missingCol];
      working = next;
    }
    if (poErr) throw poErr;
    const itemsRows = cleanLines.map((l) => ({
      purchase_order_id: poData.id,
      inventory_item_id: l.inventory_item_id || null,
      item_name: l.item_name,
      unit: l.unit || '',
      ordered_qty: Number(l.ordered_qty || 0),
      received_qty: 0,
      unit_cost: Number(l.unit_cost || 0),
      line_total: Number(l.ordered_qty || 0) * Number(l.unit_cost || 0),
    }));
    const { error: itemsErr } = await supabase.from('purchase_order_items').insert(itemsRows);
    if (itemsErr) throw itemsErr;
    const { data: fullPo } = await supabase
      .from('purchase_orders')
      .select('*, purchase_order_items (*)')
      .eq('id', poData.id)
      .single();
    return fullPo || { ...poData, purchase_order_items: itemsRows };
  };

  const sharePoByEmail = async (po) => {
    if (!po?.id) return { ok: false, error: 'PO not found.' };
    try {
      const pdfResult = await downloadPoPdf(po, { download: false });
      const pdfBase64 = pdfResult?.doc?.output ? String(pdfResult.doc.output('datauristring')).split(',')[1] : null;
      const sup = localSuppliers.find(
        (s) => String(s.name || '').trim().toLowerCase() === String(po.supplier_name || '').trim().toLowerCase()
      );
      const { data, error } = await supabase.functions.invoke('send-po-email', {
        body: {
          restaurant_id: restaurantId,
          po_id: po.id,
          supplier_email: sup?.email || undefined,
          pdf_base64: pdfBase64,
          pdf_filename: pdfResult?.fileName || undefined,
        },
      });
      if (error) throw error;
      if (data && data.ok === false) return { ok: false, error: data.error || 'Email failed.' };
      return { ok: true, sent: data?.sent ?? 0 };
    } catch (err) {
      return { ok: false, error: err?.message || 'Email failed.' };
    }
  };

  const handleDuplicatePo = async (po) => {
    if (!po?.id || !restaurantId) return;
    const lines = getPoLines(po);
    if (!lines.length) {
      setNotice('This PO has no lines to duplicate.');
      return;
    }
    const todayStr = new Date().toISOString().slice(0, 10);
    const dateInput = window.prompt(`Duplicate PO ${po.po_number || ''} for which date? (YYYY-MM-DD)`, todayStr);
    if (!dateInput) return;
    const orderDate = dateInput.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(orderDate)) {
      setNotice('Please enter the date as YYYY-MM-DD (e.g. 2026-12-23).');
      return;
    }
    const expectedDate = new Date(`${orderDate}T12:00:00`);
    expectedDate.setDate(expectedDate.getDate() + 2);
    if (!window.confirm(`Create a new PO for ${po.supplier_name} dated ${orderDate} with the same ${lines.length} line(s) and quantities?`)) return;
    setSaving(true);
    setTenantContext(restaurantId);
    try {
      const newPo = await createPurchaseOrder({
        supplierName: po.supplier_name,
        lines: lines.map((l) => ({
          inventory_item_id: l.inventory_item_id || null,
          item_name: l.item_name,
          unit: l.unit,
          ordered_qty: l.ordered_qty,
          unit_cost: l.unit_cost,
        })),
        orderDate,
        expectedDate: expectedDate.toISOString().slice(0, 10),
        notes: po.notes || null,
        storeId: po.store_id,
        isTaxable: po.is_taxable,
        taxRate: po.tax_rate,
      });
      setNotice(`Duplicated as Purchase Order ${newPo.po_number} dated ${orderDate}.`);
      setViewingPo(newPo);
      await loadAll();
    } catch (err) {
      setNotice(err.message || 'Could not duplicate the PO.');
    } finally {
      setSaving(false);
    }
  };

  const findReorderTemplate = (supplierName) =>
    reorderTemplates.find(
      (t) => String(t.supplier_name || '').trim().toLowerCase() === String(supplierName || '').trim().toLowerCase()
    ) || null;

  const openTemplateEditor = (supplier) => {
    if (!supplier) return;
    const existing = findReorderTemplate(supplier.name);
    if (existing && Array.isArray(existing.lines) && existing.lines.length) {
      setTemplateLines(
        existing.lines.map((l) => ({
          inventory_item_id: l.inventory_item_id || '',
          item_name: l.item_name || '',
          unit: l.unit || '',
          ordered_qty: l.ordered_qty ?? '',
          unit_cost: l.unit_cost ?? '',
        }))
      );
      setTemplateNotes(existing.notes || '');
    } else {
      const lastPo = purchaseOrders.find(
        (p) => String(p.supplier_name || '').trim().toLowerCase() === String(supplier.name || '').trim().toLowerCase()
      );
      const seedLines = lastPo
        ? getPoLines(lastPo).map((l) => ({
            inventory_item_id: l.inventory_item_id || '',
            item_name: l.item_name || '',
            unit: l.unit || '',
            ordered_qty: l.ordered_qty ?? '',
            unit_cost: l.unit_cost ?? '',
          }))
        : [];
      setTemplateLines(seedLines.length ? seedLines : [{ inventory_item_id: '', item_name: '', unit: '', ordered_qty: '', unit_cost: '' }]);
      setTemplateNotes('');
    }
    setTemplateSupplier(supplier);
  };

  const saveReorderTemplate = async () => {
    if (!templateSupplier || !restaurantId) return;
    const cleanLines = templateLines
      .filter((l) => String(l.item_name || '').trim() && Number(l.ordered_qty || 0) > 0)
      .map((l) => ({
        inventory_item_id: l.inventory_item_id || null,
        item_name: String(l.item_name).trim(),
        unit: l.unit || '',
        ordered_qty: Number(l.ordered_qty || 0),
        unit_cost: Number(l.unit_cost || 0),
      }));
    if (!cleanLines.length) {
      setNotice('Add at least one recurring item with a quantity.');
      return;
    }
    setSaving(true);
    try {
      setTenantContext(restaurantId);
      const existing = findReorderTemplate(templateSupplier.name);
      const payload = {
        restaurant_id: restaurantId,
        supplier_id: templateSupplier.id || null,
        supplier_name: templateSupplier.name,
        lines: cleanLines,
        notes: templateNotes.trim() || null,
        is_active: true,
        created_by: staffName,
        updated_at: new Date().toISOString(),
      };
      const res = existing
        ? await supabase.from('supplier_reorder_templates').update(payload).eq('id', existing.id).eq('restaurant_id', restaurantId).select('*').single()
        : await supabase.from('supplier_reorder_templates').insert([payload]).select('*').single();
      if (res.error) throw res.error;
      setReorderTemplates((prev) => {
        const others = prev.filter((t) => t.id !== res.data.id);
        return [...others, res.data].sort((a, b) => String(a.supplier_name).localeCompare(String(b.supplier_name)));
      });
      setNotice(`Recurring reorder quantities saved for ${templateSupplier.name}. Use “Reorder now” anytime to autogenerate the PO.`);
    } catch (err) {
      setNotice(err.message || 'Could not save the recurring reorder quantities.');
    } finally {
      setSaving(false);
    }
  };

  const handleReorderNow = async (supplier) => {
    if (!supplier || !restaurantId) return;
    const template = findReorderTemplate(supplier.name);
    if (!template || !Array.isArray(template.lines) || !template.lines.length) {
      openTemplateEditor(supplier);
      setNotice(`Set ${supplier.name}'s recurring quantities first, then hit Reorder now.`);
      return;
    }
    const lines = template.lines.map((l) => ({
      inventory_item_id: l.inventory_item_id || null,
      item_name: l.item_name,
      unit: l.unit || '',
      ordered_qty: Number(l.ordered_qty || 0),
      unit_cost: Number(l.unit_cost || 0),
    }));
    const estimated = lines.reduce((s, l) => s + l.ordered_qty * l.unit_cost, 0);
    if (!window.confirm(`Reorder from ${supplier.name} now?\n\n${lines.length} recurring item(s) · est. KES ${estimated.toLocaleString()}\n\nA PO will be autogenerated and shared with the supplier by email${supplier.phone ? ' and WhatsApp' : ''}.`)) return;
    setSaving(true);
    setTenantContext(restaurantId);
    try {
      const todayStr = new Date().toISOString().slice(0, 10);
      const expected = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
      const newPo = await createPurchaseOrder({
        supplierName: supplier.name,
        lines,
        orderDate: todayStr,
        expectedDate: expected,
        notes: template.notes || null,
        storeId: selectedStoreId || null,
      });
      setNotice(`Purchase Order ${newPo.po_number} generated for ${supplier.name}. Sharing with supplier…`);
      await loadAll();
      const emailResult = await sharePoByEmail(newPo);
      if (supplier.phone) {
        await sendPoViaWhatsApp(newPo).catch(() => {});
      }
      setNotice(
        `Purchase Order ${newPo.po_number} created for ${supplier.name}. Email: ${emailResult.ok ? 'sent to supplier' : `failed (${emailResult.error})`}${supplier.phone ? ' · WhatsApp share opened' : ' · no supplier phone for WhatsApp'}.`
      );
      setViewingPo(newPo);
    } catch (err) {
      setNotice(err.message || 'Could not generate the reorder PO.');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePo = async (e) => {
    e.preventDefault();
    if (!restaurantId || poForm.lines.length === 0) {
      alert('Add at least one item line to the Purchase Order.');
      return;
    }
    setSaving(true);
    setTenantContext(restaurantId);
    try {
      const existingPo = editingPoId ? purchaseOrders.find((p) => p.id === editingPoId) : null;
      const poNumber = existingPo?.po_number || `PO-${Date.now().toString().slice(-6)}`;
      const itemsTotal = poForm.lines.reduce((s, l) => s + Number(l.ordered_qty || 0) * Number(l.unit_cost || 0), 0);
      const deliveryFee = poForm.delivery_included ? (Number(poForm.delivery_fee) || 0) : 0;
      const chargedToBill = Boolean(poForm.delivery_charged_to_bill);
      const isTaxable = Boolean(poForm.is_taxable);
      const taxRate = isTaxable ? (Number(poForm.tax_rate) || 0) : 0;
      const taxAmount = isTaxable ? Math.round((itemsTotal * (taxRate / 100)) * 100) / 100 : 0;
      const totalCost = itemsTotal + taxAmount + (chargedToBill ? deliveryFee : 0);
      const deliveryAddr = poForm.delivery_address?.trim() || '';
      const deliveryNote = poForm.delivery_included
        ? (chargedToBill
          ? `Delivery${deliveryAddr ? ` to ${deliveryAddr}` : ''}: KES ${deliveryFee.toLocaleString()} (Included in Supplier Bill)`
          : `Delivery${deliveryAddr ? ` to ${deliveryAddr}` : ''}: KES ${deliveryFee.toLocaleString()} (Paid Separately to Rider${poForm.rider_name ? ` — ${poForm.rider_name}` : ''} via ${poForm.delivery_payment_method || 'M-Pesa'})`)
        : (deliveryAddr ? `Delivery Address: ${deliveryAddr}` : null);
      const orderDateStr = poForm.order_date || new Date().toISOString().slice(0, 10);
      const backdatedCreatedAt = new Date(`${orderDateStr}T12:00:00`).toISOString();

      const basePoPayload = {
        restaurant_id: restaurantId,
        po_number: poNumber,
        supplier_name: poForm.supplier_name.trim() || 'General Supplier',
        store_id: poForm.store_id || selectedStoreId || null,
        status: existingPo?.status || 'ordered',
        total_cost: totalCost,
        order_date: orderDateStr,
        created_at: backdatedCreatedAt,
        expected_date: poForm.expected_date || null,
        created_by: existingPo?.created_by || staffName,
        is_taxable: isTaxable,
        tax_rate: taxRate,
        tax_amount: taxAmount,
        ...(deliveryAddr ? { delivery_address: deliveryAddr } : {}),
        ...(deliveryNote ? { notes: deliveryNote } : {}),
        ...(poForm.delivery_included
          ? {
              delivery_included: true,
              delivery_fee: deliveryFee,
              delivery_charged_to_bill: chargedToBill,
              ...(poForm.rider_name?.trim() ? { rider_name: poForm.rider_name.trim() } : {}),
              ...(!chargedToBill ? { delivery_payment_method: poForm.delivery_payment_method || 'M-Pesa' } : {}),
            }
          : { delivery_included: false, delivery_fee: 0 }),
      };

      const optionalPoCols = ['order_date', 'delivery_address', 'notes', 'delivery_included', 'delivery_fee', 'delivery_charged_to_bill', 'rider_name', 'delivery_payment_method', 'is_taxable', 'tax_rate', 'tax_amount'];
      let workingPo = { ...basePoPayload };
      let poData = null;
      let poErr = null;
      for (let i = 0; i <= optionalPoCols.length; i += 1) {
        const res = editingPoId
          ? await supabase.from('purchase_orders').update(workingPo).eq('id', editingPoId).eq('restaurant_id', restaurantId).select('*').single()
          : await supabase.from('purchase_orders').insert([workingPo]).select('*').single();
        poData = res.data;
        poErr = res.error;
        if (!poErr) break;
        const msg = String(poErr.message || '').toLowerCase();
        const missingCol = optionalPoCols.find((c) => c in workingPo && msg.includes(c));
        if (!missingCol) break;
        const next = { ...workingPo };
        delete next[missingCol];
        workingPo = next;
      }
      if (poErr) throw poErr;

      if (editingPoId) {
        await supabase.from('purchase_order_items').delete().eq('purchase_order_id', editingPoId);
      }

      const itemsRows = poForm.lines
        .filter((l) => l.inventory_item_id)
        .map((l) => ({
          purchase_order_id: poData.id,
          inventory_item_id: l.inventory_item_id,
          item_name: l.item_name,
          unit: l.unit,
          ordered_qty: Number(l.ordered_qty || 0),
          received_qty: 0,
          unit_cost: Number(l.unit_cost || 0),
          line_total: Number(l.ordered_qty || 0) * Number(l.unit_cost || 0),
        }));
      if (itemsRows.length > 0) {
        await supabase.from('purchase_order_items').insert(itemsRows);
      }

      // Sync PO delivery fee into delivery_fees expense tracker
      if (poData?.id) {
        const poRefKey = `po_id:${poData.id}`;
        await supabase.from('delivery_fees').delete().eq('restaurant_id', restaurantId).eq('reference_id', poRefKey);
        if (deliveryFee > 0) {
          await supabase.from('delivery_fees').insert([{
            restaurant_id: restaurantId,
            fee_date: poForm.order_date || new Date().toISOString().slice(0, 10),
            date: poForm.order_date || new Date().toISOString().slice(0, 10),
            logistics_type: 'Inbound Supplies',
            fee_type: 'bringing_goods',
            provider: poForm.rider_name?.trim() || poForm.supplier_name || 'Supplier Delivery',
            supplier_or_partner: poForm.rider_name?.trim() || poForm.supplier_name || 'Supplier Delivery',
            cost_amount: deliveryFee,
            amount: deliveryFee,
            customer_charged: 0,
            variance_amount: -deliveryFee,
            po_ref: poData.po_number || poData.id,
            supplier_name: poForm.supplier_name || '',
            reference_id: poRefKey,
            is_included_in_bill: Boolean(chargedToBill),
            payment_status: chargedToBill ? 'Charged to Bill' : 'Paid Separately',
            notes: `PO ${poData.po_number || ''} delivery fee${deliveryAddr ? ` (${deliveryAddr})` : ''}`,
          }]);
        }
      }

      const createdPoSnapshot = !editingPoId
        ? { ...poData, purchase_order_items: itemsRows }
        : null;

      setPoDrawer(false);
      setEditingPoId(null);
      setPoForm({
        supplier_name: '',
        store_id: '',
        order_date: new Date().toISOString().slice(0, 10),
        expected_date: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
        lines: [],
        delivery_included: false,
        delivery_address: poTemplate.delivery_address || poTemplate.business_address || '',
        delivery_fee: '',
        delivery_charged_to_bill: true,
        rider_name: '',
        delivery_payment_method: 'M-Pesa',
      });
      setPoQuickSupplier(null);
      setPoQuickItem(null);
      setNotice(editingPoId ? `Purchase Order ${poNumber} updated.` : `Purchase Order ${poNumber} created.`);
      if (createdPoSnapshot) {
        setJustCreatedPo(createdPoSnapshot);
      }
      await loadAll();
    } catch (err) {
      alert('Failed to save Purchase Order: ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleReceiveGrn = async (po) => {
    if (!window.confirm(`Mark Purchase Order ${po.po_number} received (GRN) and add quantities into stock?`)) return;
    setSaving(true);
    try {
      for (const line of po.purchase_order_items || []) {
        const qty = Number(line.ordered_qty || 0);
        if (line.inventory_item_id && qty > 0) {
          await recordInventoryMovement({
            restaurantId,
            inventoryItemId: line.inventory_item_id,
            storeId: po.store_id || null,
            movementType: 'Purchase',
            quantityDelta: qty,
            unitCost: Number(line.unit_cost || 0),
            staffName,
            referenceCode: po.po_number,
            notes: `GRN Received from ${po.supplier_name}`,
          });
          if (Number(line.unit_cost || 0) > 0) {
            await supabase
              .from('inventory_items')
              .update({ cost_price: Number(line.unit_cost) })
              .eq('id', line.inventory_item_id);
          }
        }
        await supabase
          .from('purchase_order_items')
          .update({ received_qty: qty })
          .eq('id', line.id);
      }
      await supabase
        .from('purchase_orders')
        .update({ status: 'received', received_at: new Date().toISOString() })
        .eq('id', po.id);
      setNotice(`GRN received for ${po.po_number}. Stock and unit costs updated.`);
      await loadAll();
    } catch (err) {
      alert('GRN receive error: ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleAddStore = async (e) => {
    e.preventDefault();
    if (!newStoreName.trim() || !restaurantId) return;
    const { error } = await supabase.from('inventory_stores').insert([
      {
        restaurant_id: restaurantId,
        name: newStoreName.trim(),
        branch_id: branches[0]?.id || null,
        is_default: stores.length === 0,
      },
    ]);
    if (!error) {
      setNewStoreName('');
      setNotice('Inventory Store created.');
      await loadAll();
    } else {
      alert('Could not create store: ' + error.message);
    }
  };

  const toggleAuto86 = async () => {
    const nextVal = !invSettings.disable_menu_item_when_out_of_stock;
    setInvSettings((p) => ({ ...p, disable_menu_item_when_out_of_stock: nextVal }));
    await supabase.from('inventory_settings').upsert({
      restaurant_id: restaurantId,
      disable_menu_item_when_out_of_stock: nextVal,
      auto_deduct_on_order: invSettings.auto_deduct_on_order !== false,
      expiry_alert_days: Number(invSettings.expiry_alert_days || 7),
    });
    setNotice(`Auto-86 ("Disable Menu item when out of stock") set to ${nextVal ? 'ON' : 'OFF'}.`);
  };

  // --- ANALYTICS COMPUTATIONS FOR 7 INVENTORY REPORTS ---
  const completedOrders = useMemo(
    () => orders.filter((o) => ['completed', 'settled', 'delivered'].includes(String(o.status || '').toLowerCase())),
    [orders]
  );
  const totalSalesRev = useMemo(
    () => completedOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0),
    [completedOrders]
  );
  const depletionCostTotal = useMemo(
    () =>
      movements
        .filter((m) => m.movement_type === 'Order Depletion')
        .reduce((s, m) => s + Math.abs(Number(m.quantity || 0)) * Number(m.unit_cost || ingredientMap.get(m.inventory_item_id)?.cost_price || 0), 0),
    [movements, ingredientMap]
  );
  const purchaseSpendTotal = useMemo(
    () =>
      movements
        .filter((m) => m.movement_type === 'Purchase')
        .reduce((s, m) => s + Math.abs(Number(m.quantity || 0)) * Number(m.unit_cost || ingredientMap.get(m.inventory_item_id)?.cost_price || 0), 0),
    [movements, ingredientMap]
  );
  const shrinkageCostTotal = useMemo(
    () =>
      movements
        .filter((m) => m.movement_type === 'Shrinkage')
        .reduce((s, m) => s + Math.abs(Number(m.quantity || 0)) * Number(m.unit_cost || ingredientMap.get(m.inventory_item_id)?.cost_price || 0), 0),
    [movements, ingredientMap]
  );
  const lowStockItems = useMemo(
    () => ingredients.filter((i) => Number(i.quantity || 0) <= Number(i.reorder_threshold || 0)),
    [ingredients]
  );

  return (
    <div className="space-y-5">
      {/* Top Bar Navigation */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-slate-900">Inventory & Food Costing ERP</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              ManiPos multi-store stock, sub-recipes, expiry batches, BOM costing, counts, transfers, POs & 7 ERP reports.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedStoreId}
              onChange={(e) => setSelectedStoreId(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-800"
            >
              <option value="">All Stores (Global Balance)</option>
              {stores.map((st) => (
                <option key={st.id} value={st.id}>{st.name}</option>
              ))}
            </select>
            <button
              type="button"
              disabled={syncingPojHistory}
              onClick={handleSyncPojHistory}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-amber-300 bg-amber-50 text-xs font-black text-amber-900 hover:bg-amber-100 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={13} className={syncingPojHistory ? 'animate-spin' : ''} />
              {syncingPojHistory ? 'Syncing POJ…' : 'Sync POJ Inventory, POs & Orders'}
            </button>
            <button
              type="button"
              onClick={loadAll}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100 text-xs font-bold">
          {[
            { id: 'reports', label: 'Inventory Reports', icon: BarChart3 },
            { id: 'items', label: 'Ingredients & Sub-Recipes', icon: Boxes },
            { id: 'stores', label: 'Stores, Batches & Movements', icon: Calendar },
            { id: 'recipes', label: 'Menu & Modifier Recipes', icon: ChefHat },
            { id: 'count', label: 'Physical Stock Count', icon: ClipboardCheck },
            { id: 'transfers', label: 'Transfers & Pull Requests', icon: ArrowLeftRight },
            { id: 'purchase-orders', label: 'Purchase Orders & Suppliers', icon: ShoppingCart },
            { id: 'expenses', label: 'Expense & Receipt Upload', icon: Receipt },
            { id: 'inv-settings', label: 'Stores & Auto-86 Settings', icon: Settings },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSection(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border transition ${
                  section === t.id
                    ? 'bg-amber-50 border-amber-400 text-slate-900'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Icon size={13} /> {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {notice && (
        <div className="bg-amber-50 border border-amber-200 text-slate-900 rounded-xl px-4 py-2.5 text-xs font-bold flex items-center justify-between">
          <span className="flex items-center gap-2"><CheckCircle2 size={15} /> {notice}</span>
          <button type="button" onClick={() => setNotice('')} className="hover:underline">Dismiss</button>
        </div>
      )}

      {/* SECTION 1: 7 INVENTORY REPORTS */}
      {section === 'reports' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5 text-xs font-bold">
            {REPORT_TABS.map((rt) => (
              <button
                key={rt.id}
                type="button"
                onClick={() => setReportTab(rt.id)}
                className={`px-3 py-1.5 rounded-xl border ${
                  reportTab === rt.id
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {rt.label}
              </button>
            ))}
          </div>

          {reportTab === 'stock-level' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
              <div className="p-4 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-sm font-black text-slate-900">Stock Level Report (15 Columns)</h3>
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      'stock-level-report.csv',
                      ['Name', 'SKU', 'Category', 'Brand', 'Unit', 'Qty', 'Reorder', 'Unit Cost', 'Value KES', 'Status'],
                      ingredients.map((i) => [
                        i.name,
                        i.sku || '',
                        i.category,
                        i.brand || '',
                        i.unit,
                        i.quantity,
                        i.reorder_threshold,
                        i.cost_price,
                        Number(i.quantity || 0) * Number(i.cost_price || 0),
                        Number(i.quantity || 0) <= Number(i.reorder_threshold || 0) ? 'LOW STOCK' : 'OK',
                      ])
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold"
                >
                  <Download size={13} /> Export 15-Col CSV
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                    <tr>
                      <th className="py-2.5 px-3">Item</th>
                      <th className="py-2.5 px-3">SKU</th>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3">Brand</th>
                      <th className="py-2.5 px-3">Unit</th>
                      <th className="py-2.5 px-3 text-right">Store Qty</th>
                      <th className="py-2.5 px-3 text-right">Total Qty</th>
                      <th className="py-2.5 px-3 text-right">Reorder</th>
                      <th className="py-2.5 px-3 text-right">Unit Cost</th>
                      <th className="py-2.5 px-3 text-right">Stock Value</th>
                      <th className="py-2.5 px-3 text-right">Batches</th>
                      <th className="py-2.5 px-3">Supplier</th>
                      <th className="py-2.5 px-3">Store</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Updated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {ingredients.map((i) => {
                      const sq = storeStockQty(i.id);
                      const val = Number(i.quantity || 0) * Number(i.cost_price || 0);
                      const isLow = Number(i.quantity || 0) <= Number(i.reorder_threshold || 0);
                      const bCnt = batches.filter((b) => b.inventory_item_id === i.id).length;
                      return (
                        <tr key={i.id}>
                          <td className="py-2.5 px-3 font-bold text-slate-900">{i.name}</td>
                          <td className="py-2.5 px-3 font-mono text-slate-500">{i.sku || '—'}</td>
                          <td className="py-2.5 px-3">{i.category}</td>
                          <td className="py-2.5 px-3">{i.brand || '—'}</td>
                          <td className="py-2.5 px-3">{i.unit}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{sq}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold">{i.quantity}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{i.reorder_threshold}</td>
                          <td className="py-2.5 px-3 text-right font-mono">KES {Number(i.cost_price || 0).toLocaleString()}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-amber-700">KES {Math.round(val).toLocaleString()}</td>
                          <td className="py-2.5 px-3 text-right">{bCnt}</td>
                          <td className="py-2.5 px-3">{i.supplier || '—'}</td>
                          <td className="py-2.5 px-3">{stores.find((s) => s.id === selectedStoreId)?.name || 'All'}</td>
                          <td className="py-2.5 px-3">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${isLow ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'}`}>
                              {isLow ? 'Reorder' : 'Healthy'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-slate-400">{i.updated_at ? new Date(i.updated_at).toLocaleDateString('en-KE') : '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {reportTab === 'food-cost' && (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
              <div className="bg-white border border-slate-200 rounded-2xl p-4">
                <p className="text-[10px] font-bold uppercase text-slate-400">Completed Revenue</p>
                <p className="text-xl font-black text-slate-900 mt-1">KES {totalSalesRev.toLocaleString()}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-4">
                <p className="text-[10px] font-bold uppercase text-slate-400">Ideal Food Cost (BOM)</p>
                <p className="text-xl font-black text-amber-700 mt-1">
                  KES {Math.round(depletionCostTotal).toLocaleString()} (
                  {totalSalesRev > 0 ? ((depletionCostTotal / totalSalesRev) * 100).toFixed(1) : '0.0'}%)
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-4">
                <p className="text-[10px] font-bold uppercase text-slate-400">Actual Cost (Purchases + Waste)</p>
                <p className="text-xl font-black text-amber-700 mt-1">
                  KES {Math.round(purchaseSpendTotal + shrinkageCostTotal).toLocaleString()} (
                  {totalSalesRev > 0 ? (((purchaseSpendTotal + shrinkageCostTotal) / totalSalesRev) * 100).toFixed(1) : '0.0'}%)
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl p-4">
                <p className="text-[10px] font-bold uppercase text-slate-400">Ideal vs Actual Variance</p>
                <p className="text-xl font-black text-rose-700 mt-1">
                  KES {Math.round(purchaseSpendTotal + shrinkageCostTotal - depletionCostTotal).toLocaleString()}
                </p>
              </div>
            </div>
          )}

          {reportTab === 'pnl' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2 text-xs max-w-xl">
              <h3 className="text-sm font-black text-slate-900">Inventory Profit & Loss Summary</h3>
              <div className="flex justify-between py-2 border-b border-slate-100"><span>Gross Completed Sales</span><span className="font-mono font-bold">KES {totalSalesRev.toLocaleString()}</span></div>
              <div className="flex justify-between py-2 border-b border-slate-100 text-rose-700"><span>Theoretical COGS (BOM Depletion)</span><span className="font-mono">-KES {Math.round(depletionCostTotal).toLocaleString()}</span></div>
              <div className="flex justify-between py-2 border-b border-slate-100 text-rose-700"><span>Shrinkage / Spoilage / Wastage Cost</span><span className="font-mono">-KES {Math.round(shrinkageCostTotal).toLocaleString()}</span></div>
              <div className="flex justify-between py-2 font-black text-sm text-amber-700">
                <span>Estimated Gross Food Profit</span>
                <span className="font-mono">KES {Math.round(totalSalesRev - depletionCostTotal - shrinkageCostTotal).toLocaleString()}</span>
              </div>
            </div>
          )}

          {reportTab === 'expiring' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Batch Code</th>
                    <th className="py-3 px-4">Ingredient</th>
                    <th className="py-3 px-4 text-right">Qty</th>
                    <th className="py-3 px-4">Expiry Date</th>
                    <th className="py-3 px-4">Days Remaining</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {batches.map((b) => {
                    const ing = ingredientMap.get(b.inventory_item_id);
                    const days = Math.ceil((new Date(b.expiry_date).getTime() - Date.now()) / 86400000);
                    return (
                      <tr key={b.id}>
                        <td className="py-3 px-4 font-mono font-bold">{b.batch_code}</td>
                        <td className="py-3 px-4 font-bold">{ing?.name || 'Ingredient'}</td>
                        <td className="py-3 px-4 text-right font-mono">{b.quantity} {ing?.unit || ''}</td>
                        <td className="py-3 px-4">{b.expiry_date}</td>
                        <td className="py-3 px-4">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${days <= 0 ? 'bg-rose-100 text-rose-800' : days <= 7 ? 'bg-amber-100 text-amber-800' : 'bg-amber-50 text-amber-700'}`}>
                            {days <= 0 ? 'EXPIRED' : `${days} days left`}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {batches.length === 0 && (
                    <tr><td colSpan={5} className="py-10 text-center text-slate-400">No expiry batches recorded yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {reportTab === 'variance' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Count Reference</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Counted By</th>
                    <th className="py-3 px-4 text-right">Items Reconciled</th>
                    <th className="py-3 px-4 text-right">Net Variance Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stockCounts.map((sc) => (
                    <tr key={sc.id}>
                      <td className="py-3 px-4 font-mono font-bold">{sc.count_reference}</td>
                      <td className="py-3 px-4">{new Date(sc.created_at).toLocaleString('en-KE')}</td>
                      <td className="py-3 px-4">{sc.counted_by || 'Staff'}</td>
                      <td className="py-3 px-4 text-right font-bold">{(sc.lines || []).length}</td>
                      <td className={`py-3 px-4 text-right font-mono font-black ${Number(sc.total_variance_value) < 0 ? 'text-rose-700' : 'text-amber-700'}`}>
                        KES {Number(sc.total_variance_value || 0).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                  {stockCounts.length === 0 && (
                    <tr><td colSpan={5} className="py-10 text-center text-slate-400">No physical stock counts posted yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {reportTab === 'shrinkage' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Ingredient</th>
                    <th className="py-3 px-4">Shrinkage Reason</th>
                    <th className="py-3 px-4 text-right">Qty Lost</th>
                    <th className="py-3 px-4 text-right">Est. Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {movements
                    .filter((m) => m.movement_type === 'Shrinkage')
                    .map((m) => {
                      const ing = ingredientMap.get(m.inventory_item_id);
                      const lost = Math.abs(Number(m.quantity || 0));
                      return (
                        <tr key={m.id}>
                          <td className="py-3 px-4">{new Date(m.created_at).toLocaleString('en-KE')}</td>
                          <td className="py-3 px-4 font-bold">{ing?.name || m.inventory_item_id}</td>
                          <td className="py-3 px-4 text-rose-700 font-bold">{m.reason || m.notes || 'Shrinkage'}</td>
                          <td className="py-3 px-4 text-right font-mono">-{lost} {ing?.unit || ''}</td>
                          <td className="py-3 px-4 text-right font-mono font-bold">
                            KES {Math.round(lost * Number(m.unit_cost || ing?.cost_price || 0)).toLocaleString()}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}

          {reportTab === 'reorder' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
              <div className="p-4 border-b border-slate-100 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-600">{lowStockItems.length} ingredients at or below reorder threshold</span>
                {lowStockItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setPoForm({
                        supplier_name: lowStockItems[0]?.supplier || 'Main Supplier',
                        store_id: selectedStoreId || '',
                        expected_date: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
                        lines: lowStockItems.map((i) => ({
                          inventory_item_id: i.id,
                          item_name: i.name,
                          unit: i.unit,
                          ordered_qty: Math.max(5, Number(i.reorder_threshold || 5) * 2),
                          unit_cost: Number(i.cost_price || 0),
                        })),
                      });
                      setSection('purchase-orders');
                      setPoDrawer(true);
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-amber-400 text-black text-xs font-black"
                  >
                    Create PO from Low Stock
                  </button>
                )}
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Ingredient</th>
                    <th className="py-3 px-4 text-right">Current Qty</th>
                    <th className="py-3 px-4 text-right">Reorder Threshold</th>
                    <th className="py-3 px-4 text-right">Suggested Order</th>
                    <th className="py-3 px-4 text-right">Est. PO Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lowStockItems.map((i) => {
                    const sug = Math.max(5, Number(i.reorder_threshold || 5) * 2);
                    return (
                      <tr key={i.id}>
                        <td className="py-3 px-4 font-bold text-rose-700">{i.name}</td>
                        <td className="py-3 px-4 text-right font-mono">{i.quantity} {i.unit}</td>
                        <td className="py-3 px-4 text-right font-mono">{i.reorder_threshold} {i.unit}</td>
                        <td className="py-3 px-4 text-right font-mono font-bold">{sug} {i.unit}</td>
                        <td className="py-3 px-4 text-right font-mono">KES {Math.round(sug * Number(i.cost_price || 0)).toLocaleString()}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SECTION 2: ITEMS (MASTER INGREDIENTS + SUB RECIPES) */}
      {section === 'items' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => setItemsSubTab('ingredients')}
                className={`px-3.5 py-1.5 rounded-lg ${itemsSubTab === 'ingredients' ? 'bg-amber-400 text-black' : 'text-slate-600'}`}
              >
                Ingredients ({ingredients.length})
              </button>
              <button
                type="button"
                onClick={() => setItemsSubTab('sub-recipes')}
                className={`px-3.5 py-1.5 rounded-lg ${itemsSubTab === 'sub-recipes' ? 'bg-amber-400 text-black' : 'text-slate-600'}`}
              >
                Sub Recipes ({subRecipes.length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {itemsSubTab === 'ingredients' ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        'manipos-ingredients-sample.csv',
                        ['Item Name', 'Category', 'Unit', 'Quantity', 'Low Stock Quantity', 'Unit Cost KES', 'SKU'],
                        [['Basmati Rice', 'Grains', 'kg', '50', '10', '240', 'RIC-001']]
                      )
                    }
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold"
                  >
                    <Download size={13} /> Sample CSV
                  </button>
                  <label className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold cursor-pointer">
                    <Upload size={13} /> Bulk CSV Upload
                    <input type="file" accept=".csv" className="hidden" onChange={handleCsvUpload} />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setIngForm({ name: '', category: 'Proteins', unit: 'kg', quantity: '0', reorder_threshold: '5', cost_price: '0', sku: '', brand: '', supplier: '' });
                      setIngredientDrawer('new');
                    }}
                    className="inline-flex items-center gap-1 px-4 py-2 rounded-xl bg-amber-400 text-black text-xs font-black"
                  >
                    <Plus size={14} /> Add Ingredient
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSubForm({ name: '', category: 'Prep / Sauce', unit: 'kg', use_for_preparation: true, yield_qty: '5', components: [] });
                    setSubRecipeDrawer('new');
                  }}
                  className="inline-flex items-center gap-1 px-4 py-2 rounded-xl bg-amber-400 text-black text-xs font-black"
                >
                  <Plus size={14} /> Add Sub Recipe
                </button>
              )}
            </div>
          </div>

          {itemsSubTab === 'ingredients' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search size={14} className="absolute left-3.5 top-3 text-slate-400" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={showArchivedItems ? 'Search archived items...' : 'Search ingredients, category, SKU...'}
                    className="w-full bg-white border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs"
                  />
                </div>
                <div className="flex items-center gap-1.5 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setShowArchivedItems(false)}
                    className={`px-3 py-2 rounded-xl cursor-pointer ${!showArchivedItems ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}
                  >
                    Active ({activeIngredients.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowArchivedItems(true)}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl cursor-pointer ${showArchivedItems ? 'bg-amber-400 text-black' : 'bg-white border border-slate-200 text-slate-600'}`}
                  >
                    <Archive size={13} /> Archived ({archivedCount})
                  </button>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                    <tr>
                      <th className="py-3 px-4">Item Name</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">SKU</th>
                      <th className="py-3 px-4">Unit</th>
                      <th className="py-3 px-4 text-right">Stock Qty</th>
                      <th className="py-3 px-4 text-right">Low Stock Qty</th>
                      <th className="py-3 px-4 text-right">Unit Cost</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredIngredients.map((i) => (
                      <tr key={i.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-bold text-slate-900">
                          {i.name}
                          {isItemArchived(i) && (
                            <span className="ml-2 px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-bold">Archived</span>
                          )}
                        </td>
                        <td className="py-3 px-4">{i.category}</td>
                        <td className="py-3 px-4 font-mono text-slate-500">{i.sku || '—'}</td>
                        <td className="py-3 px-4">{i.unit}</td>
                        <td className={`py-3 px-4 text-right font-mono font-bold ${Number(i.quantity) <= Number(i.reorder_threshold) ? 'text-rose-600' : 'text-amber-700'}`}>
                          {storeStockQty(i.id)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono">{i.reorder_threshold}</td>
                        <td className="py-3 px-4 text-right font-mono">KES {Number(i.cost_price || 0).toLocaleString()}</td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setIngForm({
                                  name: i.name || '',
                                  category: i.category || 'Other',
                                  unit: i.unit || 'kg',
                                  quantity: String(i.quantity || 0),
                                  reorder_threshold: String(i.reorder_threshold || 0),
                                  cost_price: String(i.cost_price || 0),
                                  sku: i.sku || '',
                                  brand: i.brand || '',
                                  supplier: i.supplier || '',
                                });
                                setIngredientDrawer(i);
                              }}
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
                              title="Edit Item"
                            >
                              <Edit3 size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleArchiveIngredient(i)}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                                isItemArchived(i)
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                  : 'border-slate-200 text-slate-600 hover:bg-slate-100'
                              }`}
                              title={isItemArchived(i) ? 'Restore to Active Items' : 'Archive Item'}
                            >
                              {isItemArchived(i) ? <><RotateCcw size={12} /> Restore</> : <><Archive size={12} /> Archive</>}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {filteredIngredients.length === 0 && (
                      <tr>
                        <td colSpan={8} className="py-8 text-center text-slate-400">
                          {showArchivedItems ? 'No archived store items.' : 'No active store items match your search.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {itemsSubTab === 'sub-recipes' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Sub Recipe</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4 text-right">Yield Qty</th>
                    <th className="py-3 px-4 text-right">On-Hand Stock</th>
                    <th className="py-3 px-4 text-right">Unit Cost</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {subRecipes.map((sr) => (
                    <tr key={sr.id}>
                      <td className="py-3 px-4 font-bold text-slate-900">{sr.name}</td>
                      <td className="py-3 px-4">{sr.category}</td>
                      <td className="py-3 px-4 text-right font-mono">{sr.yield_qty} {sr.unit}</td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-amber-700">{sr.current_stock || 0} {sr.unit}</td>
                      <td className="py-3 px-4 text-right font-mono">KES {Number(sr.unit_cost || 0).toLocaleString()} / {sr.unit}</td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => { setPrepModal(sr); setPrepMultiplier('1'); }}
                          className="px-2.5 py-1 rounded-lg bg-amber-50 text-slate-900 font-bold"
                        >
                          Prepare Sub Recipe
                        </button>
                      </td>
                    </tr>
                  ))}
                  {subRecipes.length === 0 && (
                    <tr><td colSpan={6} className="py-10 text-center text-slate-400">No sub-recipes defined yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: STORES, BATCHES, SUB-RECIPES PREP & 9-TYPE MOVEMENTS */}
      {section === 'stores' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1 text-xs font-bold">
              {[
                { id: 'stock', label: 'Store Stock & Shrinkage' },
                { id: 'batches', label: 'Expiry Batches' },
                { id: 'movements', label: 'Movements (9 Types)' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setStoresSubTab(t.id)}
                  className={`px-3.5 py-1.5 rounded-lg ${storesSubTab === t.id ? 'bg-amber-400 text-black' : 'text-slate-600'}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setBatchModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-400 text-black text-xs font-black"
            >
              <Plus size={14} /> Add Batch Item
            </button>
          </div>

          {storesSubTab === 'stock' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Ingredient</th>
                    <th className="py-3 px-4 text-right">On-Hand</th>
                    <th className="py-3 px-4 text-right">Stock Value</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ingredients.map((i) => {
                    const q = storeStockQty(i.id);
                    return (
                      <tr key={i.id}>
                        <td className="py-3 px-4 font-bold">{i.name} <span className="text-slate-400">({i.unit})</span></td>
                        <td className="py-3 px-4 text-right font-mono font-bold">{q}</td>
                        <td className="py-3 px-4 text-right font-mono">KES {Math.round(q * Number(i.cost_price || 0)).toLocaleString()}</td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setShrinkModal(i);
                              setShrinkForm({ quantity: '1', reason: MANIPOS_SHRINKAGE_REASONS[1], notes: '' });
                            }}
                            className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-bold"
                          >
                            Log Shrinkage
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {storesSubTab === 'batches' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Batch Code</th>
                    <th className="py-3 px-4">Ingredient</th>
                    <th className="py-3 px-4 text-right">Qty</th>
                    <th className="py-3 px-4">Expiry Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {batches.map((b) => (
                    <tr key={b.id}>
                      <td className="py-3 px-4 font-mono font-bold">{b.batch_code}</td>
                      <td className="py-3 px-4 font-bold">{ingredientMap.get(b.inventory_item_id)?.name || 'Item'}</td>
                      <td className="py-3 px-4 text-right font-mono">{b.quantity}</td>
                      <td className="py-3 px-4">{b.expiry_date}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {storesSubTab === 'movements' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
                {['All', ...MANIPOS_MOVEMENT_TYPES].map((mt) => (
                  <button
                    key={mt}
                    type="button"
                    onClick={() => setMovementTypeFilter(mt)}
                    className={`px-2.5 py-1 rounded-lg border ${
                      movementTypeFilter === mt ? 'bg-amber-50 border-amber-400 text-slate-900' : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    {mt}
                  </button>
                ))}
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                    <tr>
                      <th className="py-3 px-4">Timestamp</th>
                      <th className="py-3 px-4">Movement Type</th>
                      <th className="py-3 px-4">Ingredient</th>
                      <th className="py-3 px-4 text-right">Delta</th>
                      <th className="py-3 px-4 text-right">Balance After</th>
                      <th className="py-3 px-4">Reason / Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {movements
                      .filter((m) => movementTypeFilter === 'All' || m.movement_type === movementTypeFilter)
                      .map((m) => {
                        const ing = ingredientMap.get(m.inventory_item_id);
                        return (
                          <tr key={m.id}>
                            <td className="py-2.5 px-4 text-slate-500">{new Date(m.created_at).toLocaleString('en-KE')}</td>
                            <td className="py-2.5 px-4 font-bold">{m.movement_type}</td>
                            <td className="py-2.5 px-4 font-bold text-slate-900">{ing?.name || 'Item'}</td>
                            <td className={`py-2.5 px-4 text-right font-mono font-bold ${Number(m.quantity) < 0 ? 'text-rose-700' : 'text-amber-700'}`}>
                              {Number(m.quantity) > 0 ? `+${m.quantity}` : m.quantity} {ing?.unit || ''}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono">{m.balance_after ?? '—'}</td>
                            <td className="py-2.5 px-4 text-slate-500">{m.reason || m.notes || '—'}</td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SECTION 4: MENU & MODIFIER BOM RECIPES */}
      {section === 'recipes' && (
        <div className="space-y-4">
          <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => setRecipesSubTab('menu')}
              className={`px-3.5 py-1.5 rounded-lg ${recipesSubTab === 'menu' ? 'bg-amber-400 text-black' : 'text-slate-600'}`}
            >
              Menu Item Recipes
            </button>
            <button
              type="button"
              onClick={() => setRecipesSubTab('modifiers')}
              className={`px-3.5 py-1.5 rounded-lg ${recipesSubTab === 'modifiers' ? 'bg-amber-400 text-black' : 'text-slate-600'}`}
            >
              Modifier Recipes
            </button>
          </div>

          <form onSubmit={handleAddRecipeLink} className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs items-end">
            {recipesSubTab === 'menu' ? (
              <div>
                <label className="block font-bold text-slate-600 mb-1">Menu Item *</label>
                <select
                  required
                  value={recipeTarget.menu_item_id}
                  onChange={(e) => setRecipeTarget((p) => ({ ...p, menu_item_id: e.target.value }))}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold"
                >
                  <option value="">Select Menu Item</option>
                  {menuItems.map((m) => (
                    <option key={m.id} value={m.id}>{m.name} (KES {Number(m.price || 0).toLocaleString()})</option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block font-bold text-slate-600 mb-1">Modifier Option Name *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Extra Cheese"
                  value={recipeTarget.modifier_option_name}
                  onChange={(e) => setRecipeTarget((p) => ({ ...p, modifier_option_name: e.target.value }))}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>
            )}

            <div>
              <label className="block font-bold text-slate-600 mb-1">Component Type</label>
              <select
                value={recipeTarget.component_type}
                onChange={(e) => setRecipeTarget((p) => ({ ...p, component_type: e.target.value }))}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
              >
                <option value="ingredient">Master Ingredient</option>
                <option value="sub_recipe">Sub Recipe</option>
              </select>
            </div>

            <div>
              <label className="block font-bold text-slate-600 mb-1">Component *</label>
              {recipeTarget.component_type === 'ingredient' ? (
                <select
                  required
                  value={recipeTarget.inventory_item_id}
                  onChange={(e) => {
                    const ing = ingredientMap.get(e.target.value);
                    setRecipeTarget((p) => ({ ...p, inventory_item_id: e.target.value, unit: ing?.unit || 'kg' }));
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                >
                  <option value="">Select Ingredient</option>
                  {ingredients.map((i) => (
                    <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>
                  ))}
                </select>
              ) : (
                <select
                  required
                  value={recipeTarget.sub_recipe_id}
                  onChange={(e) => {
                    const sr = subRecipeMap.get(e.target.value);
                    setRecipeTarget((p) => ({ ...p, sub_recipe_id: e.target.value, unit: sr?.unit || 'kg' }));
                  }}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                >
                  <option value="">Select Sub Recipe</option>
                  {subRecipes.map((s) => (
                    <option key={s.id} value={s.id}>{s.name} ({s.unit})</option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block font-bold text-slate-600 mb-1">Qty ({recipeTarget.unit}) *</label>
              <input
                type="number"
                step="any"
                required
                min="0.001"
                value={recipeTarget.quantity}
                onChange={(e) => setRecipeTarget((p) => ({ ...p, quantity: e.target.value }))}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono"
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              className="py-2 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-black font-black"
            >
              + Link Component
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-3 px-4">{recipesSubTab === 'menu' ? 'Menu Item' : 'Modifier Option'}</th>
                  <th className="py-3 px-4">Component</th>
                  <th className="py-3 px-4 text-right">Qty / Order</th>
                  <th className="py-3 px-4 text-right">Est. Ideal Cost</th>
                  <th className="py-3 px-4 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recipes
                  .filter((r) => (recipesSubTab === 'menu' ? r.target_type === 'menu_item' : r.target_type === 'modifier_option'))
                  .map((r) => {
                    const ing = ingredientMap.get(r.inventory_item_id);
                    const sub = subRecipeMap.get(r.sub_recipe_id);
                    const unitCost = Number(ing?.cost_price || sub?.unit_cost || 0);
                    return (
                      <tr key={r.id}>
                        <td className="py-3 px-4 font-bold text-slate-900">{r.menu_item_name}</td>
                        <td className="py-3 px-4">{ing?.name || sub?.name || 'Component'} ({r.component_type})</td>
                        <td className="py-3 px-4 text-right font-mono">{r.quantity} {r.unit}</td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-amber-700">
                          KES {(Number(r.quantity || 0) * unitCost).toFixed(2)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              await supabase.from('inventory_recipes').delete().eq('id', r.id);
                              await loadAll();
                            }}
                            className="p-1 rounded text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION 5: PHYSICAL STOCK COUNT */}
      {section === 'count' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-black text-slate-900">Physical Stock Count & Reconciliation</h3>
              <p className="text-xs text-slate-500">Enter actual shelf counts. Variances automatically post `Reconciliation` movements.</p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={countNote}
                onChange={(e) => setCountNote(e.target.value)}
                placeholder="Count note (e.g. Weekly Audit)"
                className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={saving}
                onClick={handleSubmitStockCount}
                className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black"
              >
                Post Stock Count
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-2.5 px-3">Ingredient</th>
                  <th className="py-2.5 px-3 text-right">System Qty</th>
                  <th className="py-2.5 px-3 text-right">Physical Counted Qty</th>
                  <th className="py-2.5 px-3 text-right">Variance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ingredients.map((i) => {
                  const sys = storeStockQty(i.id);
                  const val = countInputs[i.id];
                  const variance = val !== undefined && val !== '' ? Number(val) - sys : null;
                  return (
                    <tr key={i.id}>
                      <td className="py-2.5 px-3 font-bold">{i.name} ({i.unit})</td>
                      <td className="py-2.5 px-3 text-right font-mono">{sys}</td>
                      <td className="py-2.5 px-3 text-right">
                        <input
                          type="number"
                          step="any"
                          value={val ?? ''}
                          onChange={(e) => setCountInputs((p) => ({ ...p, [i.id]: e.target.value }))}
                          placeholder={String(sys)}
                          className="w-24 text-right bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-mono"
                        />
                      </td>
                      <td className={`py-2.5 px-3 text-right font-mono font-bold ${variance !== null && variance < 0 ? 'text-rose-700' : 'text-amber-700'}`}>
                        {variance === null ? '—' : `${variance > 0 ? '+' : ''}${variance.toFixed(2)}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION 6: INTER-STORE TRANSFERS & PULL REQUESTS */}
      {section === 'transfers' && (
        <div className="space-y-4">
          <form onSubmit={handleSubmitTransfer} className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 text-xs items-end shadow-sm">
            <div>
              <label className="block font-bold text-slate-600 mb-1">Mode</label>
              <select
                value={transferForm.transfer_type}
                onChange={(e) => setTransferForm((p) => ({ ...p, transfer_type: e.target.value }))}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold"
              >
                <option value="push">Transfer Inventory (Push)</option>
                <option value="pull_request">Request Inventory (Pull)</option>
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">From Store</label>
              <select
                required
                value={transferForm.from_store_id}
                onChange={(e) => setTransferForm((p) => ({ ...p, from_store_id: e.target.value }))}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
              >
                <option value="">Select Store</option>
                {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">To Store</label>
              <select
                required
                value={transferForm.to_store_id}
                onChange={(e) => setTransferForm((p) => ({ ...p, to_store_id: e.target.value }))}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
              >
                <option value="">Select Store</option>
                {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">Ingredient</label>
              <select
                required
                value={transferForm.inventory_item_id}
                onChange={(e) => setTransferForm((p) => ({ ...p, inventory_item_id: e.target.value }))}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
              >
                <option value="">Select Item</option>
                {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">Qty</label>
              <input
                type="number"
                step="any"
                min="0.1"
                required
                value={transferForm.qty}
                onChange={(e) => setTransferForm((p) => ({ ...p, qty: e.target.value }))}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono"
              />
            </div>
            <button type="submit" disabled={saving} className="py-2 px-4 rounded-xl bg-amber-400 text-black font-black">
              Submit
            </button>
          </form>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">From</th>
                  <th className="py-3 px-4">To</th>
                  <th className="py-3 px-4">Items</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transfers.map((tr) => (
                  <tr key={tr.id}>
                    <td className="py-3 px-4 font-bold uppercase">{tr.transfer_type === 'pull_request' ? 'Pull Request' : 'Push Transfer'}</td>
                    <td className="py-3 px-4">{stores.find((s) => s.id === tr.from_store_id)?.name || '—'}</td>
                    <td className="py-3 px-4">{stores.find((s) => s.id === tr.to_store_id)?.name || '—'}</td>
                    <td className="py-3 px-4">{(tr.lines || []).map((l) => `${l.qty} ${l.unit} ${l.name}`).join(', ')}</td>
                    <td className="py-3 px-4 uppercase font-bold">{tr.status}</td>
                    <td className="py-3 px-4 text-right">
                      {tr.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => fulfillTransferRequest(tr)}
                          className="px-2.5 py-1 rounded-lg bg-amber-400 text-black font-bold"
                        >
                          Approve & Fulfill
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION 7: PURCHASE ORDERS + GRN + SUPPLIERS */}
      {section === 'purchase-orders' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => setPoSubTab('orders')}
                className={`px-3.5 py-1.5 rounded-lg ${poSubTab === 'orders' ? 'bg-amber-400 text-black' : 'text-slate-600'}`}
              >
                Purchase Orders ({purchaseOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setPoSubTab('suppliers')}
                className={`px-3.5 py-1.5 rounded-lg ${poSubTab === 'suppliers' ? 'bg-amber-400 text-black' : 'text-slate-600'}`}
              >
                Suppliers ({localSuppliers.length})
              </button>
              <button
                type="button"
                onClick={() => setPoSubTab('design')}
                className={`px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1 ${poSubTab === 'design' ? 'bg-amber-400 text-black' : 'text-slate-600'}`}
              >
                <Palette size={13} /> PO Design
              </button>
            </div>
            {poSubTab === 'orders' ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={loadAll}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold cursor-pointer hover:bg-slate-50"
                >
                  <RefreshCw size={13} /> Refresh
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingPoId(null);
                    setPoForm({
                      supplier_name: '',
                      store_id: selectedStoreId || '',
                      order_date: new Date().toISOString().slice(0, 10),
                      expected_date: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
                      lines: [],
                      delivery_included: false,
                      delivery_address: poTemplate.delivery_address || poTemplate.business_address || '',
                      delivery_fee: '',
                      delivery_charged_to_bill: true,
                      rider_name: '',
                      delivery_payment_method: 'M-Pesa',
                    });
                    setPoDrawer(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-400 text-black text-xs font-black cursor-pointer"
                >
                  <Plus size={14} /> Create Purchase Order
                </button>
              </div>
            ) : poSubTab === 'suppliers' ? (
              <button
                type="button"
                onClick={() => {
                  setEditingSupplierId(null);
                  setSupplierForm({ name: '', category: 'Food & Produce', phone: '', email: '', kra_pin: '', address: '' });
                  setShowAddSupplier((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-400 text-black text-xs font-black cursor-pointer"
              >
                <Plus size={14} /> Add Supplier
              </button>
            ) : null}
          </div>

          {poSubTab === 'orders' ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-2xl p-3">
                <div className="relative flex-1 min-w-[200px]">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={poSearch}
                    onChange={(e) => setPoSearch(e.target.value)}
                    placeholder="Search PO #, supplier, or item..."
                    className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5 text-xs font-bold">
                  {['all', 'ordered', 'received', 'draft', 'cancelled'].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setPoStatusFilter(st)}
                      className={`px-3 py-1.5 rounded-xl capitalize cursor-pointer ${
                        poStatusFilter === st ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        'purchase-orders.csv',
                        ['Date', 'PO #', 'Supplier', 'Items', 'Total Cost (KES)', 'Status', 'Created By'],
                        purchaseOrders.map((po) => [
                          po.created_at ? String(po.created_at).slice(0, 10) : '',
                          po.po_number || '',
                          po.supplier_name || '',
                          getPoLines(po).map((l) => `${l.ordered_qty} ${l.unit} ${l.item_name}`).join('; '),
                          getPoTotal(po),
                          po.status || '',
                          po.created_by || '',
                        ])
                      )
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Download size={13} /> Export All CSV
                  </button>
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-2xl overflow-x-auto shadow-sm">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500">
                    <tr>
                      <th className="py-3 px-4">Order Date</th>
                      <th className="py-3 px-4">Delivery Date</th>
                      <th className="py-3 px-4">PO #</th>
                      <th className="py-3 px-4">Supplier</th>
                      <th className="py-3 px-4">Items</th>
                      <th className="py-3 px-4 text-right">Total Cost</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {purchaseOrders
                      .filter((po) => {
                        if (poStatusFilter !== 'all' && String(po.status || '').toLowerCase() !== poStatusFilter) return false;
                        const q = poSearch.trim().toLowerCase();
                        if (!q) return true;
                        const itemTxt = getPoLines(po).map((l) => l.item_name).join(' ').toLowerCase();
                        return (
                          String(po.po_number || '').toLowerCase().includes(q) ||
                          String(po.supplier_name || '').toLowerCase().includes(q) ||
                          itemTxt.includes(q)
                        );
                      })
                      .map((po) => {
                        const poLines = getPoLines(po);
                        return (
                          <tr key={po.id} className="hover:bg-slate-50/60">
                            <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                              {po.order_date ? String(po.order_date).slice(0, 10) : (po.created_at ? String(po.created_at).slice(0, 10) : '—')}
                            </td>
                            <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                              {po.expected_date ? String(po.expected_date).slice(0, 10) : '—'}
                            </td>
                            <td className="py-3 px-4 font-mono font-bold whitespace-nowrap">{po.po_number}</td>
                            <td className="py-3 px-4 font-bold">{po.supplier_name}</td>
                            <td className="py-3 px-4 text-slate-600 max-w-xs truncate">
                              {poLines.map((l) => `${l.ordered_qty} ${l.unit} ${l.item_name}`).join(', ') || '—'}
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold whitespace-nowrap">
                              KES {getPoTotal(po).toLocaleString()}
                            </td>
                            <td className="py-3 px-4 uppercase font-bold">{po.status}</td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setViewingPo(po)}
                                  className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold inline-flex items-center gap-1 cursor-pointer"
                                  title="View PO"
                                >
                                  <Eye size={12} /> View
                                </button>
                                <button
                                  type="button"
                                  onClick={() => downloadPoPdf(po)}
                                  className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold inline-flex items-center gap-1 cursor-pointer"
                                  title="Download PDF"
                                >
                                  <Download size={12} /> PDF
                                </button>
                                <button
                                  type="button"
                                  onClick={() => sendPoViaWhatsApp(po)}
                                  className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold inline-flex items-center gap-1 cursor-pointer"
                                  title="Send PO & PDF to Supplier via WhatsApp"
                                >
                                  <MessageCircle size={12} /> WhatsApp + PDF
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDuplicatePo(po)}
                                  disabled={saving}
                                  className="px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="Duplicate this PO (same lines/quantities, new date)"
                                >
                                  <Copy size={12} /> Duplicate
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const result = await sharePoByEmail(po);
                                    setNotice(result.ok ? `Purchase Order ${po.po_number} emailed to supplier.` : `Could not email PO: ${result.error}`);
                                  }}
                                  disabled={saving}
                                  className="px-2 py-1 rounded-lg bg-violet-50 hover:bg-violet-100 text-violet-700 font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="Email PO (PDF attached) to supplier"
                                >
                                  <Mail size={12} /> Email
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditPo(po)}
                                  className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold inline-flex items-center gap-1 cursor-pointer"
                                  title="Edit PO"
                                >
                                  <Edit3 size={12} /> Edit
                                </button>
                                {po.status !== 'received' && (
                                  <button
                                    type="button"
                                    onClick={() => handleReceiveGrn(po)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400 text-black font-bold cursor-pointer"
                                  >
                                    <PackageCheck size={12} /> GRN
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleDeletePo(po)}
                                  className="p-1 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                                  title="Delete PO"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    {purchaseOrders.length === 0 && (
                      <tr><td colSpan={8} className="py-10 text-center text-slate-400">No purchase orders created yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : poSubTab === 'suppliers' ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
              {showAddSupplier && (
                <form onSubmit={handleSaveSupplier} className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="font-black text-slate-800">{editingSupplierId ? 'Edit Supplier' : 'Add New Supplier'}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddSupplier(false);
                        setEditingSupplierId(null);
                      }}
                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Supplier Name *"
                      value={supplierForm.name}
                      onChange={(e) => setSupplierForm((p) => ({ ...p, name: e.target.value }))}
                      className="px-3 py-2 bg-white border border-slate-200 rounded-xl font-bold"
                    />
                    <input
                      type="text"
                      placeholder="Category (e.g. Meats, Produce)"
                      value={supplierForm.category}
                      onChange={(e) => setSupplierForm((p) => ({ ...p, category: e.target.value }))}
                      className="px-3 py-2 bg-white border border-slate-200 rounded-xl"
                    />
                    <input
                      type="text"
                      placeholder="Phone (e.g. 0712345678)"
                      value={supplierForm.phone}
                      onChange={(e) => setSupplierForm((p) => ({ ...p, phone: e.target.value }))}
                      className="px-3 py-2 bg-white border border-slate-200 rounded-xl"
                    />
                    <input
                      type="email"
                      placeholder="Email"
                      value={supplierForm.email}
                      onChange={(e) => setSupplierForm((p) => ({ ...p, email: e.target.value }))}
                      className="px-3 py-2 bg-white border border-slate-200 rounded-xl"
                    />
                    <input
                      type="text"
                      placeholder="KRA PIN (e.g. P051...)"
                      value={supplierForm.kra_pin}
                      onChange={(e) => setSupplierForm((p) => ({ ...p, kra_pin: e.target.value }))}
                      className="px-3 py-2 bg-white border border-slate-200 rounded-xl font-mono"
                    />
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        placeholder="Location / Address"
                        value={supplierForm.address}
                        onChange={(e) => setSupplierForm((p) => ({ ...p, address: e.target.value }))}
                        className="flex-1 px-3 py-2 bg-white border border-slate-200 rounded-xl"
                      />
                      <button type="submit" disabled={saving} className="px-3 py-2 rounded-xl bg-amber-400 text-black font-black cursor-pointer">
                        {editingSupplierId ? 'Update' : 'Save'}
                      </button>
                    </div>
                  </div>
                </form>
              )}
              <div className="flex justify-between items-center">
                <p className="font-bold text-slate-700">Synced Restaurant Suppliers</p>
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      'suppliers.csv',
                      ['Name', 'Category', 'Phone', 'Email', 'KRA PIN', 'Location'],
                      localSuppliers.map((s) => [s.name, s.category || '', s.phone || '', s.email || '', s.kra_pin || '', s.address || ''])
                    )
                  }
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 font-bold cursor-pointer"
                >
                  <Download size={13} /> Export CSV
                </button>
              </div>
              {localSuppliers.map((s) => (
                <div key={s.id} className="p-3 rounded-xl border border-slate-100 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-slate-900">{s.name}</p>
                    <p className="text-slate-400">
                      {s.category || 'Vendor'}
                      {s.phone ? ` · ${s.phone}` : ''}
                      {s.email ? ` · ${s.email}` : ''}
                      {s.kra_pin ? ` · KRA: ${s.kra_pin}` : ''}
                      {s.address ? ` · ${s.address}` : ''}
                    </p>
                  </div>
                  <div className="inline-flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                    <button
                      type="button"
                      onClick={() => openTemplateEditor(s)}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold inline-flex items-center gap-1 cursor-pointer"
                      title="Set recurring restock quantities for this supplier"
                    >
                      <RefreshCw size={12} /> Recurring qty
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReorderNow(s)}
                      disabled={saving}
                      className={`px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 ${findReorderTemplate(s.name) ? 'bg-amber-400 hover:bg-amber-300 text-black' : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200'}`}
                      title={findReorderTemplate(s.name) ? 'Autogenerate a PO from recurring quantities and share it with the supplier' : 'Set recurring quantities first'}
                    >
                      <ShoppingCart size={12} /> Reorder now
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditSupplier(s)}
                      className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Edit3 size={12} /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSupplier(s)}
                      className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                      title="Delete Supplier"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
              {localSuppliers.length === 0 && (
                <p className="text-center text-slate-400 py-4">No suppliers yet. Click &quot;+ Add Supplier&quot; above.</p>
              )}

              {templateSupplier && (
                <div className="mt-4 p-4 rounded-2xl border-2 border-amber-300 bg-amber-50/50 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-black text-slate-900 text-sm">
                      Recurring restock quantities — {templateSupplier.name}
                    </p>
                    <button type="button" onClick={() => setTemplateSupplier(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer" title="Close">
                      <X size={16} />
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Save the usual quantities once. Hit <strong>Reorder now</strong> and a PO is autogenerated and shared with the supplier by email{templateSupplier.phone ? ' and WhatsApp' : ''}.
                  </p>
                  <div className="space-y-2">
                    {templateLines.map((line, idx) => (
                      <div key={idx} className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2">
                        <select
                          value={line.inventory_item_id || ''}
                          onChange={(e) => {
                            const item = ingredients.find((i) => i.id === e.target.value);
                            setTemplateLines((prev) =>
                              prev.map((l, i) =>
                                i === idx
                                  ? {
                                      ...l,
                                      inventory_item_id: e.target.value,
                                      item_name: item?.name || l.item_name,
                                      unit: item?.unit || l.unit,
                                      unit_cost: item?.cost_price ?? l.unit_cost,
                                    }
                                  : l
                              )
                            );
                          }}
                          className="flex-1 min-w-[180px] border border-slate-200 rounded-lg px-2 py-1.5 font-bold bg-white"
                        >
                          <option value="">Select item…</option>
                          {ingredients.map((i) => (
                            <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>
                          ))}
                        </select>
                        {!line.inventory_item_id && (
                          <input
                            type="text"
                            value={line.item_name}
                            onChange={(e) => setTemplateLines((prev) => prev.map((l, i) => (i === idx ? { ...l, item_name: e.target.value } : l)))}
                            placeholder="Item name"
                            className="w-36 border border-slate-200 rounded-lg px-2 py-1.5 font-bold"
                          />
                        )}
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={line.ordered_qty}
                          onChange={(e) => setTemplateLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ordered_qty: e.target.value } : l)))}
                          placeholder="Qty"
                          className="w-20 border border-slate-200 rounded-lg px-2 py-1.5 font-bold text-right"
                        />
                        <span className="text-[11px] text-slate-400 font-bold">{line.unit || ''}</span>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={line.unit_cost}
                          onChange={(e) => setTemplateLines((prev) => prev.map((l, i) => (i === idx ? { ...l, unit_cost: e.target.value } : l)))}
                          placeholder="Unit cost"
                          className="w-24 border border-slate-200 rounded-lg px-2 py-1.5 font-bold text-right"
                        />
                        <button
                          type="button"
                          onClick={() => setTemplateLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                          title="Remove line"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setTemplateLines((prev) => [...prev, { inventory_item_id: '', item_name: '', unit: '', ordered_qty: '', unit_cost: '' }])}
                      className="px-3 py-2 rounded-xl border border-dashed border-slate-300 bg-white text-xs font-black hover:bg-slate-50 cursor-pointer"
                    >
                      + Add item
                    </button>
                    <input
                      type="text"
                      value={templateNotes}
                      onChange={(e) => setTemplateNotes(e.target.value)}
                      placeholder="Note for orders (optional)"
                      className="flex-1 min-w-[180px] border border-slate-200 rounded-xl px-3 py-2 bg-white font-bold"
                    />
                    <button
                      type="button"
                      onClick={saveReorderTemplate}
                      disabled={saving}
                      className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-black hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                    >
                      {saving ? 'Saving…' : 'Save recurring quantities'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReorderNow(templateSupplier)}
                      disabled={saving}
                      className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                    >
                      <ShoppingCart size={13} /> Reorder now
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
              <form onSubmit={handleSavePoTemplate} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 shadow-sm">
                <div>
                  <h3 className="text-sm font-black text-slate-900">Design Purchase Order Template</h3>
                  <p className="text-slate-500 mt-0.5">Customize your business name, logo, address, and layout for downloaded PO PDFs.</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold mb-1">Business Name</label>
                    <input
                      type="text"
                      value={poTemplate.business_name}
                      onChange={(e) => setPoTemplate((p) => ({ ...p, business_name: e.target.value }))}
                      placeholder={restaurantName || 'Business Name'}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Document Title</label>
                    <input
                      type="text"
                      value={poTemplate.doc_title}
                      onChange={(e) => setPoTemplate((p) => ({ ...p, doc_title: e.target.value }))}
                      placeholder="PURCHASE ORDER"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-bold mb-1">Business Logo</label>
                  <div className="flex flex-wrap items-center gap-2">
                    {poTemplate.logo_url && (
                      <img src={poTemplate.logo_url} alt="PO Logo" className="w-12 h-12 rounded-xl object-contain border border-slate-200 bg-slate-50 p-1" />
                    )}
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer">
                      <Upload size={13} /> Upload Logo
                      <input type="file" accept="image/*" onChange={handlePoLogoUpload} className="hidden" />
                    </label>
                    {settings?.logo_url && (
                      <button
                        type="button"
                        onClick={() => setPoTemplate((p) => ({ ...p, logo_url: settings.logo_url }))}
                        className="px-3 py-2 rounded-xl border border-slate-200 font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Use Store Logo
                      </button>
                    )}
                    {poTemplate.logo_url && (
                      <button
                        type="button"
                        onClick={() => setPoTemplate((p) => ({ ...p, logo_url: '' }))}
                        className="px-3 py-2 rounded-xl text-rose-600 hover:bg-rose-50 font-bold cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={poTemplate.logo_url}
                    onChange={(e) => setPoTemplate((p) => ({ ...p, logo_url: e.target.value }))}
                    placeholder="Or paste logo image URL (https://...)"
                    className="mt-2 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Company Location / Address</label>
                  <input
                    type="text"
                    value={poTemplate.business_address}
                    onChange={(e) => setPoTemplate((p) => ({ ...p, business_address: e.target.value }))}
                    placeholder="e.g. Kilimani, Nairobi, Kenya"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-bold mb-1">Default Delivery Address (for Goods Delivered)</label>
                  <input
                    type="text"
                    value={poTemplate.delivery_address || ''}
                    onChange={(e) => setPoTemplate((p) => ({ ...p, delivery_address: e.target.value }))}
                    placeholder="e.g. Main Kitchen Receiving Bay, Kilimani"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block font-bold mb-1">Phone</label>
                    <input
                      type="text"
                      value={poTemplate.business_phone}
                      onChange={(e) => setPoTemplate((p) => ({ ...p, business_phone: e.target.value }))}
                      placeholder="+254..."
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Email</label>
                    <input
                      type="email"
                      value={poTemplate.business_email}
                      onChange={(e) => setPoTemplate((p) => ({ ...p, business_email: e.target.value }))}
                      placeholder="orders@..."
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Tax / KRA PIN</label>
                    <input
                      type="text"
                      value={poTemplate.tax_pin}
                      onChange={(e) => setPoTemplate((p) => ({ ...p, tax_pin: e.target.value }))}
                      placeholder="P051..."
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold mb-1">Header Layout</label>
                    <select
                      value={poTemplate.header_layout}
                      onChange={(e) => setPoTemplate((p) => ({ ...p, header_layout: e.target.value }))}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold"
                    >
                      <option value="left">Logo &amp; Business Left · Title Right</option>
                      <option value="split">Title Left · Business Right</option>
                      <option value="center">Centered Header</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Accent Color</label>
                    <div className="flex items-center gap-2">
                      {['#f59e0b', '#0f172a', '#059669', '#2563eb', '#dc2626'].map((col) => (
                        <button
                          key={col}
                          type="button"
                          onClick={() => setPoTemplate((p) => ({ ...p, accent_color: col }))}
                          className={`w-6 h-6 rounded-full border-2 cursor-pointer ${poTemplate.accent_color === col ? 'border-slate-900 scale-110' : 'border-transparent'}`}
                          style={{ backgroundColor: col }}
                        />
                      ))}
                      <input
                        type="color"
                        value={poTemplate.accent_color || '#f59e0b'}
                        onChange={(e) => setPoTemplate((p) => ({ ...p, accent_color: e.target.value }))}
                        className="w-8 h-7 rounded cursor-pointer border border-slate-200"
                      />
                    </div>
                  </div>
                </div>
                <div>
                  <label className="block font-bold mb-1">Footer / Terms Note</label>
                  <textarea
                    rows={2}
                    value={poTemplate.footer_notes}
                    onChange={(e) => setPoTemplate((p) => ({ ...p, footer_notes: e.target.value }))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
                  />
                </div>
                <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(poTemplate.show_signature_line)}
                    onChange={(e) => setPoTemplate((p) => ({ ...p, show_signature_line: e.target.checked }))}
                  />
                  Include Authorized Signature &amp; Stamp line on PDF
                </label>
                <button type="submit" disabled={saving} className="w-full py-2.5 rounded-xl bg-amber-400 text-black font-black cursor-pointer">
                  {saving ? 'Saving...' : 'Save Purchase Order Design'}
                </button>
              </form>

              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-3">
                <div className="flex items-center justify-between">
                  <p className="font-black text-slate-800">Live PO PDF Preview</p>
                  <span className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">A4 Layout</span>
                </div>
                <div className="border border-slate-200 rounded-xl overflow-hidden bg-white shadow-inner">
                  <div className="h-2" style={{ backgroundColor: poTemplate.accent_color || '#f59e0b' }} />
                  <div className="p-5 space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="text-left shrink-0">
                        <p className="text-sm font-black" style={{ color: poTemplate.accent_color || '#f59e0b' }}>
                          {poTemplate.doc_title || 'PURCHASE ORDER'}
                        </p>
                        <p className="text-[11px] font-bold text-slate-900">Supplier: Sample Supplier Ltd</p>
                        <p className="text-[10px] font-mono font-bold text-slate-700">PO #: PO-123456</p>
                        <p className="text-[10px] text-slate-500">Order Date: {new Date().toISOString().slice(0, 10)}</p>
                        <p className="text-[10px] text-slate-500">Delivery Date: {new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)}</p>
                      </div>
                      <div className="flex items-start justify-end gap-3 text-right">
                        <div>
                          <p className="text-sm font-black text-slate-900">{poTemplate.business_name || restaurantName || 'Company Name'}</p>
                          {poTemplate.business_address && <p className="text-[10px] text-slate-500">Location: {poTemplate.business_address}</p>}
                          {poTemplate.tax_pin && <p className="text-[10px] text-slate-500">KRA PIN: {poTemplate.tax_pin}</p>}
                          {poTemplate.business_phone && <p className="text-[10px] text-slate-500">Tel: {poTemplate.business_phone}</p>}
                          {poTemplate.business_email && <p className="text-[10px] text-slate-500">Email: {poTemplate.business_email}</p>}
                        </div>
                        {poTemplate.logo_url && (
                          <img src={poTemplate.logo_url} alt="Logo preview" className="w-12 h-12 object-contain rounded-lg border border-slate-100 shrink-0" />
                        )}
                      </div>
                    </div>
                    <div className="border-t pt-3" style={{ borderColor: poTemplate.accent_color || '#f59e0b' }}>
                      <table className="w-full text-[11px]">
                        <thead className="bg-slate-50 text-slate-500">
                          <tr>
                            <th className="py-1.5 px-2 text-left">Item</th>
                            <th className="py-1.5 px-2 text-right">Qty</th>
                            <th className="py-1.5 px-2 text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          <tr>
                            <td className="py-1.5 px-2">Sample Ingredient (kg)</td>
                            <td className="py-1.5 px-2 text-right">10</td>
                            <td className="py-1.5 px-2 text-right font-mono">KES 5,000</td>
                          </tr>
                          <tr>
                            <td className="py-1.5 px-2 text-slate-600">
                              Delivery{poTemplate.delivery_address || poTemplate.business_address ? ` to ${poTemplate.delivery_address || poTemplate.business_address}` : ''} (Included in Bill)
                            </td>
                            <td className="py-1.5 px-2 text-right">1</td>
                            <td className="py-1.5 px-2 text-right font-mono">KES 400</td>
                          </tr>
                        </tbody>
                      </table>
                      <div className="mt-3 pt-2 border-t flex justify-end font-black text-slate-900">
                        TOTAL: KES 5,400
                      </div>
                    </div>
                    <div className="pt-2 space-y-2 text-[10px] text-slate-500">
                      {poTemplate.footer_notes && <p>{poTemplate.footer_notes}</p>}
                      {poTemplate.show_signature_line && (
                        <div className="pt-2">
                          <div className="w-36 border-b border-slate-400" />
                          <p className="mt-1 text-[9px]">Authorized Signature &amp; Stamp</p>
                        </div>
                      )}
                      <p className="pt-2 text-center font-bold text-slate-600 border-t border-slate-100">
                        Purchase Order Generated by {poTemplate.business_name || restaurantName || 'Company'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {section === 'expenses' && (
        <PojOperationsView
          mode="expenses"
          restaurantId={restaurantId}
          restaurantName={restaurantName}
          orders={orders}
          staffUser={{ name: staffName }}
          canUploadReceipts
        />
      )}

      {/* SECTION 8: INVENTORY STORES & AUTO-86 SETTINGS */}
      {section === 'inv-settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs shadow-sm">
            <h3 className="text-sm font-black text-slate-900">Stores / Warehouses</h3>
            <form onSubmit={handleAddStore} className="flex gap-2">
              <input
                type="text"
                value={newStoreName}
                onChange={(e) => setNewStoreName(e.target.value)}
                placeholder="e.g. Main Kitchen Cold Room / Bar Store"
                className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
              />
              <button type="submit" className="px-4 py-2 rounded-xl bg-amber-400 text-black font-black">
                + Add Store
              </button>
            </form>
            <div className="space-y-2">
              {stores.map((st) => (
                <div key={st.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between">
                  <span className="font-bold text-slate-900">{st.name}</span>
                  <span className="text-[10px] font-bold uppercase text-slate-400">{st.is_default ? 'Default' : st.store_type}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs shadow-sm">
            <h3 className="text-sm font-black text-slate-900">Automation & Auto-86 Controls</h3>
            <label className="flex items-start gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(invSettings.disable_menu_item_when_out_of_stock)}
                onChange={toggleAuto86}
                className="mt-0.5"
              />
              <div>
                <p className="font-black text-slate-900">Disable Menu Item When Out of Stock (Auto-86)</p>
                <p className="text-slate-500 mt-0.5">
                  Automatically hides menu items from Web POS and Storefront Microsite whenever a linked recipe ingredient reaches 0 stock.
                </p>
              </div>
            </label>
          </div>
        </div>
      )}

      {/* INGREDIENT DRAWER */}
      <SlideOverDrawer
        open={Boolean(ingredientDrawer)}
        onClose={() => setIngredientDrawer(null)}
        title={ingredientDrawer === 'new' ? 'Add Master Ingredient' : 'Edit Ingredient'}
        subtitle="Configure unit of measure, cost price KES & reorder threshold"
      >
        <form onSubmit={saveIngredient} className="space-y-3 text-xs">
          <div>
            <label className="block font-bold text-slate-600 mb-1">Item Name *</label>
            <input type="text" required value={ingForm.name} onChange={(e) => setIngForm((p) => ({ ...p, name: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-600 mb-1">Category</label>
              <input type="text" value={ingForm.category} onChange={(e) => setIngForm((p) => ({ ...p, category: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2" />
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">Unit (17 ManiPos Units)</label>
              <select value={ingForm.unit} onChange={(e) => setIngForm((p) => ({ ...p, unit: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold">
                {MANIPOS_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">Unit Cost (KES)</label>
              <input type="number" step="any" min="0" value={ingForm.cost_price} onChange={(e) => setIngForm((p) => ({ ...p, cost_price: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono" />
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">Low Stock Quantity</label>
              <input type="number" step="any" min="0" value={ingForm.reorder_threshold} onChange={(e) => setIngForm((p) => ({ ...p, reorder_threshold: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono" />
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">Opening / Current Qty</label>
              <input type="number" step="any" min="0" value={ingForm.quantity} onChange={(e) => setIngForm((p) => ({ ...p, quantity: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono" />
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">SKU</label>
              <input type="text" value={ingForm.sku} onChange={(e) => setIngForm((p) => ({ ...p, sku: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono" />
            </div>
          </div>
          <button type="submit" disabled={saving} className="w-full py-2.5 rounded-xl bg-amber-400 text-black font-black">
            {saving ? 'Saving...' : 'Save Ingredient'}
          </button>
        </form>
      </SlideOverDrawer>

      {/* SUB RECIPE DRAWER */}
      <SlideOverDrawer
        open={Boolean(subRecipeDrawer)}
        onClose={() => setSubRecipeDrawer(null)}
        title="Add Sub Recipe"
        subtitle="Batch sauces, marinades, or prep stocks consumed in Menu BOMs"
      >
        <form onSubmit={saveSubRecipe} className="space-y-3 text-xs">
          <div>
            <label className="block font-bold text-slate-600 mb-1">Sub Recipe Name *</label>
            <input type="text" required value={subForm.name} onChange={(e) => setSubForm((p) => ({ ...p, name: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-bold text-slate-600 mb-1">Yield Qty</label>
              <input type="number" step="any" min="0.1" value={subForm.yield_qty} onChange={(e) => setSubForm((p) => ({ ...p, yield_qty: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono" />
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">Unit</label>
              <select value={subForm.unit} onChange={(e) => setSubForm((p) => ({ ...p, unit: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                {MANIPOS_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
          </div>
          <div className="space-y-2 border-t border-slate-100 pt-2">
            <div className="flex justify-between items-center">
              <span className="font-bold text-slate-700">Ingredients Used per Batch</span>
              <button
                type="button"
                onClick={() =>
                  setSubForm((p) => ({
                    ...p,
                    components: [...p.components, { inventory_item_id: ingredients[0]?.id || '', qty: 1 }],
                  }))
                }
                className="text-amber-700 font-bold hover:underline"
              >
                + Add Ingredient
              </button>
            </div>
            {subForm.components.map((c, idx) => (
              <div key={idx} className="flex gap-2">
                <select
                  value={c.inventory_item_id}
                  onChange={(e) =>
                    setSubForm((p) => ({
                      ...p,
                      components: p.components.map((x, k) => (k === idx ? { ...x, inventory_item_id: e.target.value } : x)),
                    }))
                  }
                  className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-2 py-1.5"
                >
                  {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
                </select>
                <input
                  type="number"
                  step="any"
                  value={c.qty}
                  onChange={(e) =>
                    setSubForm((p) => ({
                      ...p,
                      components: p.components.map((x, k) => (k === idx ? { ...x, qty: e.target.value } : x)),
                    }))
                  }
                  className="w-20 bg-slate-50 border border-slate-200 rounded-xl px-2 py-1.5 font-mono"
                />
              </div>
            ))}
          </div>
          <button type="submit" disabled={saving} className="w-full py-2.5 rounded-xl bg-amber-400 text-black font-black">
            {saving ? 'Saving...' : 'Save Sub Recipe'}
          </button>
        </form>
      </SlideOverDrawer>

      {/* PO CREATE / EDIT DRAWER */}
      <SlideOverDrawer
        open={poDrawer}
        onClose={() => {
          setPoDrawer(false);
          setEditingPoId(null);
        }}
        title={editingPoId ? 'Edit Purchase Order' : 'Create Purchase Order'}
        subtitle="Order stock from suppliers and receive via GRN"
      >
        <form onSubmit={handleSavePo} className="space-y-3 text-xs">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="font-bold text-slate-600">Supplier *</label>
              <button
                type="button"
                onClick={() => setPoQuickSupplier((v) => (v ? null : { name: '', phone: '' }))}
                className="text-amber-700 font-bold hover:underline cursor-pointer"
              >
                {poQuickSupplier ? 'Close' : '+ New Supplier'}
              </button>
            </div>
            <input
              type="text"
              required
              list="manipos-suppliers-list"
              value={poForm.supplier_name}
              onChange={(e) => setPoForm((p) => ({ ...p, supplier_name: e.target.value }))}
              placeholder="Select or enter supplier name"
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
            />
            <datalist id="manipos-suppliers-list">
              {localSuppliers.map((s) => <option key={s.id} value={s.name} />)}
            </datalist>
            {poQuickSupplier && (
              <div className="mt-2 p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Supplier Name *"
                    value={poQuickSupplier.name}
                    onChange={(e) => setPoQuickSupplier((s) => ({ ...s, name: e.target.value }))}
                    className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                  <input
                    type="text"
                    placeholder="Phone (optional)"
                    value={poQuickSupplier.phone}
                    onChange={(e) => setPoQuickSupplier((s) => ({ ...s, phone: e.target.value }))}
                    className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const nm = String(poQuickSupplier.name || '').trim();
                    if (!nm || !restaurantId) return;
                    try {
                      const { data, error } = await supabase
                        .from('suppliers')
                        .insert([{ restaurant_id: restaurantId, name: nm, phone: poQuickSupplier.phone.trim() || null }])
                        .select('*')
                        .single();
                      if (error) throw error;
                      if (data) setLocalSuppliers((prev) => [data, ...prev]);
                      setPoForm((p) => ({ ...p, supplier_name: nm }));
                      setPoQuickSupplier(null);
                    } catch (err) {
                      alert('Could not add supplier: ' + (err?.message || err));
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer"
                >
                  Save &amp; Select Supplier
                </button>
              </div>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="block font-bold text-slate-600 mb-1">Order Date (Backdate Allowed)</label>
              <input
                type="date"
                required
                value={poForm.order_date}
                onChange={(e) => setPoForm((p) => ({ ...p, order_date: e.target.value }))}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-600 mb-1">Delivery Date</label>
              <input
                type="date"
                value={poForm.expected_date}
                onChange={(e) => setPoForm((p) => ({ ...p, expected_date: e.target.value }))}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2"
              />
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex justify-between items-center">
              <span className="font-bold text-slate-700">PO Items</span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setPoQuickItem((v) => (v ? null : { name: '', unit: 'pcs', ordered_qty: '1', cost_price: '', category: 'Supplies' }))}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold hover:bg-slate-800 cursor-pointer"
                >
                  {poQuickItem ? 'Close New Item' : '+ New Stock Item'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const first = activeIngredients[0] || ingredients[0];
                    if (!first) {
                      setPoQuickItem({ name: '', unit: 'kg', cost_price: '', category: 'Food & Produce' });
                      return;
                    }
                    setPoForm((p) => ({
                      ...p,
                      lines: [
                        ...p.lines,
                        { inventory_item_id: first.id, item_name: first.name, unit: first.unit, ordered_qty: 10, unit_cost: Number(first.cost_price || 0) },
                      ],
                    }));
                  }}
                  className="text-amber-700 font-bold hover:underline cursor-pointer"
                >
                  + Add Line
                </button>
              </div>
            </div>
            {poQuickItem && (
              <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2">
                <div className="text-[11px] font-black text-amber-900">
                  Add New Item (Automatically saved to Store Items &amp; added to this PO)
                </div>
                <div className="grid grid-cols-12 gap-1.5">
                  <input
                    type="text"
                    placeholder="Item Name (e.g. Television) *"
                    value={poQuickItem.name}
                    onChange={(e) => setPoQuickItem((it) => ({ ...it, name: e.target.value }))}
                    className="col-span-5 bg-white border border-slate-200 rounded-lg px-2 py-1.5"
                  />
                  <select
                    value={poQuickItem.unit}
                    onChange={(e) => setPoQuickItem((it) => ({ ...it, unit: e.target.value }))}
                    className="col-span-3 bg-white border border-slate-200 rounded-lg px-2 py-1.5 font-bold"
                  >
                    {['pcs', 'kg', 'rolls', 'liters', 'packs', 'boxes', 'trays', 'crates', 'bottles', 'sachets', 'grams', 'ml', 'units'].map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="Qty"
                    value={poQuickItem.ordered_qty ?? '1'}
                    onChange={(e) => setPoQuickItem((it) => ({ ...it, ordered_qty: e.target.value }))}
                    className="col-span-2 bg-white border border-slate-200 rounded-lg px-2 py-1.5 font-mono"
                  />
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="Price"
                    value={poQuickItem.cost_price}
                    onChange={(e) => setPoQuickItem((it) => ({ ...it, cost_price: e.target.value }))}
                    className="col-span-2 bg-white border border-slate-200 rounded-lg px-2 py-1.5 font-mono"
                  />
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const nm = String(poQuickItem.name || '').trim();
                    if (!nm || !restaurantId) return;
                    const cost = Number(poQuickItem.cost_price) || 0;
                    const qty = Math.max(1, Number(poQuickItem.ordered_qty) || 1);
                    const unit = String(poQuickItem.unit || 'pcs').trim() || 'pcs';
                    try {
                      const { data, error } = await supabase
                        .from('inventory_items')
                        .insert([{
                          restaurant_id: restaurantId,
                          name: nm,
                          unit,
                          cost_price: cost,
                          category: poQuickItem.category || 'Supplies',
                          quantity: 0,
                          reorder_threshold: 0,
                          is_active: true,
                        }])
                        .select('*')
                        .single();
                      if (error) throw error;
                      if (data) {
                        const targetStore = poForm.store_id || selectedStoreId;
                        if (targetStore) {
                          try {
                            await supabase.from('inventory_store_stock').upsert(
                              [{ restaurant_id: restaurantId, store_id: targetStore, inventory_item_id: data.id, quantity: 0 }],
                              { onConflict: 'store_id,inventory_item_id' }
                            );
                          } catch (_) {}
                        }
                        setIngredients((prev) => [...prev, data].sort((a, b) => String(a.name).localeCompare(String(b.name))));
                        setPoForm((p) => ({
                          ...p,
                          lines: [
                            ...p.lines,
                            { inventory_item_id: data.id, item_name: data.name, unit: data.unit, ordered_qty: qty, unit_cost: Number(data.cost_price || 0) },
                          ],
                        }));
                      }
                      setPoQuickItem(null);
                    } catch (err) {
                      alert('Could not add inventory item: ' + (err?.message || err));
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer"
                >
                  Save to Store Items &amp; Add to PO
                </button>
              </div>
            )}
            {poForm.lines.length > 0 && (
              <div className="grid grid-cols-12 gap-1 text-[10px] font-bold uppercase text-slate-400 px-0.5">
                <span className="col-span-3">Item</span>
                <span className="col-span-2">Qty</span>
                <span className="col-span-2">Unit</span>
                <span className="col-span-2">Price</span>
                <span className="col-span-2 text-right">Total</span>
                <span className="col-span-1" />
              </div>
            )}
            {poForm.lines.map((l, idx) => {
              const lineTotal = (Number(l.ordered_qty) || 0) * (Number(l.unit_cost) || 0);
              const unitList = Array.from(new Set([l.unit || 'pcs', 'pcs', 'kg', 'rolls', 'liters', 'packs', 'boxes', 'trays', 'crates', 'bottles', 'sachets', 'grams', 'ml', 'units']));
              return (
                <div key={idx} className="grid grid-cols-12 gap-1 items-center">
                  <select
                    value={l.inventory_item_id}
                    onChange={(e) => {
                      const ing = ingredientMap.get(e.target.value);
                      if (!ing) return;
                      setPoForm((p) => ({
                        ...p,
                        lines: p.lines.map((x, k) =>
                          k === idx ? { ...x, inventory_item_id: ing.id, item_name: ing.name, unit: ing.unit, unit_cost: Number(ing.cost_price || 0) } : x
                        ),
                      }));
                    }}
                    className="col-span-3 bg-slate-50 border border-slate-200 rounded-lg px-1.5 py-1.5"
                  >
                    {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                  </select>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="Qty"
                    value={l.ordered_qty}
                    onChange={(e) =>
                      setPoForm((p) => ({ ...p, lines: p.lines.map((x, k) => (k === idx ? { ...x, ordered_qty: e.target.value } : x)) }))
                    }
                    className="col-span-2 bg-slate-50 border border-slate-200 rounded-lg px-1.5 py-1.5 font-mono"
                  />
                  <select
                    value={l.unit || 'pcs'}
                    onChange={(e) =>
                      setPoForm((p) => ({ ...p, lines: p.lines.map((x, k) => (k === idx ? { ...x, unit: e.target.value } : x)) }))
                    }
                    className="col-span-2 bg-slate-50 border border-slate-200 rounded-lg px-1 py-1.5 font-bold"
                  >
                    {unitList.map((u) => <option key={u} value={u}>{u}</option>)}
                  </select>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    placeholder="Price"
                    value={l.unit_cost}
                    onChange={(e) =>
                      setPoForm((p) => ({ ...p, lines: p.lines.map((x, k) => (k === idx ? { ...x, unit_cost: e.target.value } : x)) }))
                    }
                    className="col-span-2 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 font-mono"
                  />
                  <span className="col-span-2 text-right font-mono font-bold text-slate-700 truncate">
                    {lineTotal.toLocaleString()}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPoForm((p) => ({ ...p, lines: p.lines.filter((_, k) => k !== idx) }))}
                    className="col-span-1 text-slate-400 hover:text-rose-600 flex justify-center"
                    title="Remove line"
                  >
                    <X size={14} />
                  </button>
                </div>
              );
            })}
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(poForm.delivery_included)}
                onChange={(e) => setPoForm((p) => ({ ...p, delivery_included: e.target.checked }))}
              />
              Include Delivery Address &amp; Fee as Item
            </label>
            {poForm.delivery_included && (
              <div className="space-y-2.5 pt-1">
                <div>
                  <label className="block font-bold text-slate-600 mb-1">Delivery Address</label>
                  <input
                    type="text"
                    placeholder="e.g. Main Kitchen, Kilimani, Nairobi"
                    value={poForm.delivery_address}
                    onChange={(e) => setPoForm((p) => ({ ...p, delivery_address: e.target.value }))}
                    className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-600 mb-1">Delivery Fee (KES)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="e.g. 400"
                    value={poForm.delivery_fee}
                    onChange={(e) => setPoForm((p) => ({ ...p, delivery_fee: e.target.value }))}
                    className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPoForm((p) => ({ ...p, delivery_charged_to_bill: true }))}
                    className={`px-2.5 py-2 rounded-lg border font-bold text-center cursor-pointer ${
                      poForm.delivery_charged_to_bill
                        ? 'bg-amber-400 border-amber-500 text-black'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    Included in Supplier&apos;s Bill
                  </button>
                  <button
                    type="button"
                    onClick={() => setPoForm((p) => ({ ...p, delivery_charged_to_bill: false }))}
                    className={`px-2.5 py-2 rounded-lg border font-bold text-center cursor-pointer ${
                      !poForm.delivery_charged_to_bill
                        ? 'bg-amber-400 border-amber-500 text-black'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    Pay Rider Separately
                  </button>
                </div>
                {!poForm.delivery_charged_to_bill && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-bold text-slate-600 mb-1">Rider Name</label>
                      <input
                        type="text"
                        placeholder="e.g. Patrick"
                        value={poForm.rider_name}
                        onChange={(e) => setPoForm((p) => ({ ...p, rider_name: e.target.value }))}
                        className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-600 mb-1">Rider Payment</label>
                      <select
                        value={poForm.delivery_payment_method}
                        onChange={(e) => setPoForm((p) => ({ ...p, delivery_payment_method: e.target.value }))}
                        className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                      >
                        <option value="M-Pesa">M-Pesa</option>
                        <option value="Cash">Cash</option>
                        <option value="Bank Transfer">Bank Transfer</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          {/* Tax / Input VAT Section */}
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5 text-xs">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="font-bold text-slate-700">PO is Taxable (Input VAT on Supplies)</span>
              <input
                type="checkbox"
                checked={Boolean(poForm.is_taxable)}
                onChange={(e) => setPoForm((p) => ({ ...p, is_taxable: e.target.checked }))}
                className="accent-emerald-700 w-4 h-4"
              />
            </label>
            {poForm.is_taxable && (
              <div className="flex items-center justify-between gap-3 pt-1">
                <label className="text-[11px] font-bold text-slate-600">VAT / Tax Rate (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={poForm.tax_rate}
                  onChange={(e) => setPoForm((p) => ({ ...p, tax_rate: e.target.value }))}
                  className="w-24 bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-right font-mono font-bold"
                />
              </div>
            )}
          </div>

          <div className="px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
            <div className="flex justify-between text-slate-600">
              <span>Items Subtotal</span>
              <span className="font-mono font-bold">
                KES {poForm.lines.reduce((s, l) => s + (Number(l.ordered_qty) || 0) * (Number(l.unit_cost) || 0), 0).toLocaleString()}
              </span>
            </div>
            {poForm.is_taxable && (
              <div className="flex justify-between text-emerald-700">
                <span>Input Tax / VAT ({Number(poForm.tax_rate) || 0}%)</span>
                <span className="font-mono font-bold">
                  KES {Math.round(
                    poForm.lines.reduce((s, l) => s + (Number(l.ordered_qty) || 0) * (Number(l.unit_cost) || 0), 0) *
                    ((Number(poForm.tax_rate) || 0) / 100)
                  ).toLocaleString()}
                </span>
              </div>
            )}
            {poForm.delivery_included && (
              <div className="flex justify-between text-slate-600">
                <span>Delivery ({poForm.delivery_charged_to_bill ? 'In Supplier Bill' : 'Paid to Rider'})</span>
                <span className="font-mono font-bold">KES {(Number(poForm.delivery_fee) || 0).toLocaleString()}</span>
              </div>
            )}
            <div className="flex items-center justify-between pt-1 border-t border-slate-200">
              <span className="font-bold text-slate-700 uppercase">Purchase Order Total</span>
              <span className="font-black text-slate-900 font-mono text-sm">
                KES {(() => {
                  const sub = poForm.lines.reduce((s, l) => s + (Number(l.ordered_qty) || 0) * (Number(l.unit_cost) || 0), 0);
                  const tax = poForm.is_taxable ? Math.round(sub * ((Number(poForm.tax_rate) || 0) / 100)) : 0;
                  const del = poForm.delivery_included && poForm.delivery_charged_to_bill ? (Number(poForm.delivery_fee) || 0) : 0;
                  return (sub + tax + del).toLocaleString();
                })()}
              </span>
            </div>
          </div>
          <button type="submit" disabled={saving} className="w-full py-2.5 rounded-xl bg-amber-400 text-black font-black cursor-pointer">
            {saving ? 'Saving...' : (editingPoId ? 'Save Purchase Order Changes' : 'Create Purchase Order')}
          </button>
        </form>
      </SlideOverDrawer>

      {/* PO VIEW / HISTORY DETAIL DRAWER */}
      <SlideOverDrawer
        open={Boolean(viewingPo)}
        onClose={() => setViewingPo(null)}
        title={`Purchase Order ${viewingPo?.po_number || ''}`}
        subtitle={`${viewingPo?.supplier_name || ''} · ${viewingPo?.created_at ? String(viewingPo.created_at).slice(0, 10) : ''}`}
      >
        {viewingPo && (
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <p><strong>Supplier:</strong> {viewingPo.supplier_name}</p>
              <p><strong>Order Date:</strong> {viewingPo.order_date ? String(viewingPo.order_date).slice(0, 10) : (viewingPo.created_at ? String(viewingPo.created_at).slice(0, 10) : '—')}</p>
              <p><strong>Delivery Date:</strong> {viewingPo.expected_date ? String(viewingPo.expected_date).slice(0, 10) : '—'}</p>
              <p><strong>Status:</strong> {String(viewingPo.status || 'ordered').toUpperCase()}</p>
              {viewingPo.notes && <p><strong>Notes:</strong> {viewingPo.notes}</p>}
            </div>
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
              {getPoLines(viewingPo).length === 0 ? (
                <p className="p-3 text-slate-400 text-center">No line items recorded.</p>
              ) : (
                getPoLines(viewingPo).map((l, idx) => (
                  <div key={idx} className="p-2.5 flex justify-between gap-2">
                    <span>{l.ordered_qty} {l.unit} · {l.item_name} @ KES {Number(l.unit_cost || 0).toLocaleString()}</span>
                    <span className="font-bold font-mono shrink-0">KES {Number(l.line_total || 0).toLocaleString()}</span>
                  </div>
                ))
              )}
              {(viewingPo.delivery_included || Number(viewingPo.delivery_fee || 0) > 0 || viewingPo.delivery_address) && (
                <div className="p-2.5 flex justify-between gap-2 bg-slate-50/70">
                  <span>
                    Delivery{viewingPo.delivery_address ? ` to ${viewingPo.delivery_address}` : ''} ({viewingPo.delivery_charged_to_bill === false ? 'Paid Separately' : 'Included in Bill'})
                  </span>
                  <span className="font-bold font-mono shrink-0">
                    {viewingPo.delivery_charged_to_bill === false
                      ? `KES ${Number(viewingPo.delivery_fee || 0).toLocaleString()} (Rider)`
                      : `KES ${Number(viewingPo.delivery_fee || 0).toLocaleString()}`}
                  </span>
                </div>
              )}
            </div>
            <div className="flex justify-between text-sm font-black pt-2 border-t border-slate-200">
              <span>Purchase Order Total</span>
              <span className="font-mono">KES {getPoTotal(viewingPo).toLocaleString()}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => downloadPoPdf(viewingPo)}
                className="py-2.5 rounded-xl bg-slate-900 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download size={14} /> Download PDF
              </button>
              <button
                type="button"
                onClick={() => sendPoViaWhatsApp(viewingPo)}
                className="py-2.5 rounded-xl bg-emerald-600 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <MessageCircle size={14} /> Send to WhatsApp (PDF)
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = viewingPo;
                  setViewingPo(null);
                  openEditPo(target);
                }}
                className="py-2.5 rounded-xl bg-amber-400 text-black font-black flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Edit3 size={14} /> Edit PO
              </button>
              <button
                type="button"
                onClick={() => handleDeletePo(viewingPo)}
                className="py-2.5 rounded-xl bg-rose-50 text-rose-700 font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Trash2 size={14} /> Delete PO
              </button>
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* PO CREATED — SHARE IMMEDIATELY MODAL */}
      {justCreatedPo && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 text-center shadow-2xl border border-slate-200">
            <CheckCircle2 className="mx-auto text-emerald-600" size={42} />
            <div className="space-y-1">
              <h3 className="text-lg font-black text-slate-900">
                Purchase Order #{justCreatedPo.po_number} Ready!
              </h3>
              <p className="text-xs text-slate-600">
                Supplier: <strong>{justCreatedPo.supplier_name || 'Supplier'}</strong> · Total:{' '}
                <strong className="font-mono">KES {getPoTotal(justCreatedPo).toLocaleString()}</strong>
              </p>
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={() => sendPoViaWhatsApp(justCreatedPo)}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center justify-center gap-2 cursor-pointer shadow-sm"
              >
                <MessageCircle size={16} /> Send to WhatsApp (with PDF)
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => downloadPoPdf(justCreatedPo)}
                  className="py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download size={14} /> Download PDF
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = justCreatedPo;
                    setJustCreatedPo(null);
                    setViewingPo(target);
                  }}
                  className="py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Eye size={14} /> View PO
                </button>
              </div>
              <button
                type="button"
                onClick={() => setJustCreatedPo(null)}
                className="text-xs font-bold text-slate-500 hover:text-slate-700 pt-1 cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EXPIRY BATCH MODAL */}
      {batchModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form onSubmit={handleSaveBatch} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-3 text-xs">
            <div className="flex justify-between items-center">
              <h3 className="text-base font-black">Add Expiry Batch Item</h3>
              <button type="button" onClick={() => setBatchModal(false)}><X size={16} /></button>
            </div>
            <div>
              <label className="block font-bold mb-1">Ingredient *</label>
              <select required value={batchForm.inventory_item_id} onChange={(e) => setBatchForm((p) => ({ ...p, inventory_item_id: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                <option value="">Select Ingredient</option>
                {ingredients.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-bold mb-1">Batch Code</label>
                <input type="text" value={batchForm.batch_code} onChange={(e) => setBatchForm((p) => ({ ...p, batch_code: e.target.value }))} placeholder="Auto if blank" className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono" />
              </div>
              <div>
                <label className="block font-bold mb-1">Qty *</label>
                <input type="number" required step="any" min="0.1" value={batchForm.quantity} onChange={(e) => setBatchForm((p) => ({ ...p, quantity: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono" />
              </div>
            </div>
            <div>
              <label className="block font-bold mb-1">Expiry Date *</label>
              <input type="date" required value={batchForm.expiry_date} onChange={(e) => setBatchForm((p) => ({ ...p, expiry_date: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2" />
            </div>
            <button type="submit" disabled={saving} className="w-full py-2.5 rounded-xl bg-amber-400 text-black font-black">Add Batch & Stock</button>
          </form>
        </div>
      )}

      {/* SHRINKAGE MODAL */}
      {shrinkModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form onSubmit={handleLogShrinkage} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-3 text-xs">
            <div className="flex justify-between items-center">
              <h3 className="text-base font-black">Log Shrinkage · {shrinkModal.name}</h3>
              <button type="button" onClick={() => setShrinkModal(null)}><X size={16} /></button>
            </div>
            <div>
              <label className="block font-bold mb-1">ManiPos Shrinkage Reason</label>
              <select value={shrinkForm.reason} onChange={(e) => setShrinkForm((p) => ({ ...p, reason: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold">
                {MANIPOS_SHRINKAGE_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Quantity Lost ({shrinkModal.unit}) *</label>
              <input type="number" step="any" min="0.01" required value={shrinkForm.quantity} onChange={(e) => setShrinkForm((p) => ({ ...p, quantity: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono" />
            </div>
            <div>
              <label className="block font-bold mb-1">Notes</label>
              <input type="text" value={shrinkForm.notes} onChange={(e) => setShrinkForm((p) => ({ ...p, notes: e.target.value }))} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2" />
            </div>
            <button type="submit" disabled={saving} className="w-full py-2.5 rounded-xl bg-rose-600 text-white font-black">Confirm Shrinkage Deduction</button>
          </form>
        </div>
      )}

      {/* PREPARE SUB RECIPE MODAL */}
      {prepModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form onSubmit={handlePrepareSubRecipe} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-3 text-xs">
            <div className="flex justify-between items-center">
              <h3 className="text-base font-black">Prepare Sub Recipe · {prepModal.name}</h3>
              <button type="button" onClick={() => setPrepModal(null)}><X size={16} /></button>
            </div>
            <p className="text-slate-500">1 batch yields <strong>{prepModal.yield_qty} {prepModal.unit}</strong> and automatically deducts component ingredients.</p>
            <div>
              <label className="block font-bold mb-1">Number of Batches *</label>
              <input type="number" step="0.5" min="0.5" required value={prepMultiplier} onChange={(e) => setPrepMultiplier(e.target.value)} className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-mono" />
            </div>
            <button type="submit" disabled={saving} className="w-full py-2.5 rounded-xl bg-amber-400 text-black font-black">Record Preparation Batch</button>
          </form>
        </div>
      )}
    </div>
  );
}
