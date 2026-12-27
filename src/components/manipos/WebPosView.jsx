import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Search, ShoppingBag, Plus, Minus, Trash2, User, Phone,
  MapPin, Tag, CreditCard, Banknote, Smartphone, CheckCircle2, Loader2,
  Gift, Layers, Store, UtensilsCrossed, Truck, Clock, X, Bookmark, Sparkles, Printer, Bike, Calculator,
  WifiOff, RefreshCw
} from 'lucide-react';
import { supabase, setTenantContext } from '../../lib/supabase';
import { resolveEffectivePrice } from '../../lib/tenantConfig';
import {
  isBrowserOffline,
  isLikelyNetworkError,
  readPosCatalogCache,
  writePosCatalogCache,
  getPosOfflineQueue,
  queuePosOfflineAction,
  syncPosOfflineQueue,
} from '../../lib/posOffline';
import { initiateStkPush } from '../../lib/mpesa';
import { fetchActiveOrderCharges, computeOrderCharges, recordOrderChargeLines } from '../../lib/orderCharges';
import { evaluatePromotionDiscount, awardLoyaltyPointsForOrder } from '../../lib/promoEngine';
import { printCashierSlips, printKitchenSlips, printAllOrderSlips, autoPrintOrder, printGuestReceipts, autoPrintGuestReceipts, getAutoPrintPrefs } from '../../lib/posPrintService';
import {
  GUEST_SPLIT_METHODS,
  isPaybillMethod,
  cartLineKey,
  makeGuestRow,
  splitTotalEqually,
  buildGuestReceipts,
  buildSplitNote,
} from '../../lib/posSplitPayment';
import { attachLineCosting, insertOrderItems, resolveChannelCommissionWithFallback } from '../../lib/productCosting';
import { fetchPojCatalogEnrichment } from '../../services/data/pojSyncService';
import {
  extractBrandTabs,
  itemMatchesBrand,
  resolveBrandItemPrice,
  getLinkedModifierGroupsForItem,
  mergeMenuItemsWithPoj,
  mergeModifierGroupsWithPoj,
  applyFlatMarkupToPrice,
  applyPercentMarkupToPrice,
  applyBulkMarkupToCartItems,
  getLocalDateString,
  getRelativeLocalDateString,
  buildOrderCreatedAtForDate,
  computeManualOrderDiscount,
  normalizeMenuText,
  extractItemNormalizedBrands,
} from '../../lib/webPosCatalog';

const SALES_CHANNELS = [
  'Dine-in',
  'Takeaway',
  'Whatsapp',
  'Glovo',
  'Ubereats',
  'Bolt Food',
  'Microsite',
];

const PAYMENT_TENDERS = [
  { id: 'Mpesa Paybill', label: 'Mpesa Paybill', aliases: ['MPESA Paybill', 'M-PESA Paybill', 'I&M Paybill', 'MPESA'], icon: Smartphone },
  { id: 'Cash', label: 'Cash', aliases: ['Cash'], icon: Banknote },
  { id: 'Card', label: 'Card', aliases: ['CARD', 'Card / PDQ', 'Credit Card', 'Debit Card'], icon: CreditCard },
  { id: 'Paid to App', label: 'Paid to App', aliases: ['Paid to App'], icon: GlobeIcon },
  { id: 'Split Payment', label: 'Split Payment', aliases: ['Split', 'Split Tender', 'Split Payment'], icon: Layers },
];

function GlobeIcon(props) {
  return <Store {...props} />;
}

function makeUuid() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch (_) { }
  return `pos_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

const OPTIONAL_ORDER_COLS = [
  'idempotency_key',
  'items',
  'sales_channel',
  'order_channel',
  'branch_id',
  'delivery_fee',
  'delivery_provider',
  'tax_amount',
  'charges_amount',
  'charges_breakdown',
  'table_number',
  'mpesa_receipt_number',
  'guest_id',
  'discount',
  'packaging_fee',
  'discount_type',
  'discount_value',
  'staff_id',
];

function findMissingOrderColumn(attempt, error) {
  const msg = String(error?.message || error?.details || '');
  const schemaCacheMatch = msg.match(/could not find the ['"]([a-z0-9_]+)['"] column/i)
    || msg.match(/column\s+["']?([a-z0-9_]+)["']?\s+of/i);
  if (schemaCacheMatch?.[1] && schemaCacheMatch[1] in attempt) {
    return schemaCacheMatch[1];
  }
  return OPTIONAL_ORDER_COLS.find((col) => col in attempt && msg.toLowerCase().includes(col)) || null;
}

async function runOrderMutationWithFallback(payload, execute) {
  let attempt = { ...payload };
  for (let i = 0; i <= OPTIONAL_ORDER_COLS.length + 3; i += 1) {
    const res = await execute(attempt);
    if (!res.error) return res;
    const missing = findMissingOrderColumn(attempt, res.error);
    if (!missing) return res;
    const next = { ...attempt };
    delete next[missing];
    attempt = next;
  }
  return execute(attempt);
}

async function safeInsertOrder(payload) {
  const res = await runOrderMutationWithFallback(payload, (attempt) => (
    supabase
      .from('pos_orders')
      .insert([attempt])
      .select('id, ticket_number, created_at')
      .single()
  ));

  // If the same cart draft was already persisted (23505 unique idempotency_key),
  // return the existing order row instead of failing or allowing a duplicate.
  if (res.error && res.error.code === '23505' && payload.idempotency_key) {
    const { data: existing, error: lookupErr } = await supabase
      .from('pos_orders')
      .select('id, ticket_number, created_at')
      .eq('idempotency_key', payload.idempotency_key)
      .maybeSingle();
    if (!lookupErr && existing?.id) {
      return { data: existing, error: null, deduplicated: true };
    }
  }
  return res;
}

async function safeUpdateOrder(orderId, payload) {
  return runOrderMutationWithFallback(payload, (attempt) => (
    supabase
      .from('pos_orders')
      .update(attempt)
      .eq('id', orderId)
  ));
}

export function WebPosView({
  restaurantId,
  restaurantName = 'ManiPOS Store',
  tenantSlug,
  activeBranch = null,
  staffName = 'Web POS Staff',
  brands = [],
  initialOrder = null,
  openOrders = [],
  onSelectOpenOrder = null,
  tendersConfig = null,
  allowNegativeStoreCredit = false,
  baseCogsPercent = 0,
  currencySymbol = 'KSh',
  onBackToOrders,
  onOrderPlaced,
}) {
  const CS = currencySymbol || 'KSh';
  const [loading, setLoading] = useState(true);
  const [offlineMode, setOfflineMode] = useState(() => isBrowserOffline());
  const [pendingSyncCount, setPendingSyncCount] = useState(() => getPosOfflineQueue(restaurantId).length);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [categories, setCategories] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [modifierGroups, setModifierGroups] = useState([]);
  const [combos, setCombos] = useState([]);
  const [guests, setGuests] = useState([]);
  const [floorTables, setFloorTables] = useState([]);
  const [activeCharges, setActiveCharges] = useState([]);

  const [selectedBrand, setSelectedBrand] = useState('All');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [search, setSearch] = useState('');
  const [salesChannel, setSalesChannel] = useState(() => {
    const raw = String(initialOrder?.sales_channel || initialOrder?.order_channel || '').toLowerCase().trim();
    if (raw.includes('takeaway') || raw.includes('pickup')) return 'Takeaway';
    if (raw.includes('whatsapp')) return 'Whatsapp';
    if (raw.includes('glovo')) return 'Glovo';
    if (raw.includes('uber')) return 'Ubereats';
    if (raw.includes('bolt')) return 'Bolt Food';
    if (raw.includes('microsite') || raw.includes('online')) return 'Microsite';
    if (String(initialOrder?.dining_option || '').toLowerCase().includes('takeaway')) return 'Takeaway';
    return 'Dine-in';
  });
  const [showOpenTabsBar, setShowOpenTabsBar] = useState(false);
  const [channelCommissions, setChannelCommissions] = useState([]);

  // Customer selection
  const [customerMode, setCustomerMode] = useState('guest'); // 'guest' | 'lookup'
  const [guestSearch, setGuestSearch] = useState('');
  const [selectedGuest, setSelectedGuest] = useState(null);
  const [customerName, setCustomerName] = useState(initialOrder?.customer_name || 'Guest Customer');
  const [customerPhone, setCustomerPhone] = useState('');

  // Cart & instructions
  const [cart, setCart] = useState([]);
  const [editingMarkupKey, setEditingMarkupKey] = useState(null);
  const [bulkMarkupPct, setBulkMarkupPct] = useState('');
  const [orderDate, setOrderDate] = useState(() => getLocalDateString());
  const [orderInstructions, setOrderInstructions] = useState(initialOrder?.notes || '');
  const [step, setStep] = useState(initialOrder ? 'settle' : 'build'); // 'build' | 'settle'
  const [mobilePane, setMobilePane] = useState(initialOrder ? 'cart' : 'catalog'); // 'catalog' | 'cart' on < lg viewports

  // Settle state
  const [diningMode, setDiningMode] = useState(() => {
    const d = String(initialOrder?.dining_option || '').toLowerCase();
    if (d.includes('deliv')) return 'Delivery';
    if (d.includes('takeaway') || d.includes('pickup')) return 'Pickup';
    return 'Dine In';
  });

  const handleSelectChannel = (nextChannel) => {
    setSalesChannel(nextChannel);
    if (nextChannel === 'Dine-in') {
      setDiningMode('Dine In');
    } else if (nextChannel === 'Takeaway') {
      setDiningMode('Pickup');
    } else {
      setDiningMode('Delivery');
    }
  };
  const [tableNumber, setTableNumber] = useState(() => {
    const match = String(initialOrder?.notes || '').match(/Table:\s*([^|\n]+)/i);
    return initialOrder?.table_number || (match ? match[1].trim() : '');
  });
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryFee, setDeliveryFee] = useState(Number(initialOrder?.delivery_fee || 0));
  const [glovoQuoteBusy, setGlovoQuoteBusy] = useState(false);
  const [glovoBreakdown, setGlovoBreakdown] = useState(null);

  const handleCalculateGlovoFee = async () => {
    const address = String(deliveryAddress || '').trim();
    if (!address) {
      alert('Enter the delivery address first — the Glovo fee is calculated from the dropoff location.');
      return;
    }
    if (!restaurantId) return;
    setGlovoQuoteBusy(true);
    try {
      const subtotalNow = cart.reduce((s, l) => s + Number(l.price || 0) * Number(l.quantity || 1), 0);
      const { data, error } = await supabase.functions.invoke('glovo-dispatch', {
        body: {
          action: 'quoteAddress',
          restaurant_id: restaurantId,
          dropoffAddress: address,
          amount: subtotalNow,
        },
        headers: { 'x-tenant-id': restaurantId },
      });
      if (error) throw error;
      if (!data || data.error || data.customerFee == null) {
        throw new Error(data?.message || data?.error || 'Glovo quote unavailable — enter the fee manually.');
      }
      setDeliveryFee(Math.round(Number(data.customerFee)));
      setGlovoBreakdown(data);
    } catch (err) {
      alert(err?.message || 'Could not calculate the Glovo delivery fee. Enter it manually.');
    } finally {
      setGlovoQuoteBusy(false);
    }
  };
  const [packagingFee, setPackagingFee] = useState(Number(initialOrder?.packaging_fee || 0));
  const [staffId] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('pin_staff_user') || '{}').id || null;
    } catch (_) {
      return null;
    }
  });
  const [discountModalOpen, setDiscountModalOpen] = useState(false);
  const [chargesModalOpen, setChargesModalOpen] = useState(false);
  const [promoCode, setPromoCode] = useState('');
  const [appliedDiscount, setAppliedDiscount] = useState(null);
  const [promoError, setPromoError] = useState('');
  const [manualDiscountType, setManualDiscountType] = useState('amount'); // 'amount' | 'percent'
  const [manualDiscountValue, setManualDiscountValue] = useState('');
  const [manualDiscountReason, setManualDiscountReason] = useState('');
  const [paymentTender, setPaymentTender] = useState('Cash');
  const [paymentReference, setPaymentReference] = useState(
    String(initialOrder?.mpesa_receipt_number || initialOrder?.mpesa_receipt || '')
  );
  const [splitBreakdown, setSplitBreakdown] = useState('');
  const [splitCash, setSplitCash] = useState('');
  const [splitMpesa, setSplitMpesa] = useState('');
  const [splitCard, setSplitCard] = useState('');
  const [splitImRef, setSplitImRef] = useState('');
  // Two different things can be "split":
  //   guests -> the bill is divided between diners (one receipt each)
  //   tender -> one guest pays part cash/card and part I&M Paybill
  const [splitMode, setSplitMode] = useState('guests');
  const [splitGuests, setSplitGuests] = useState(() => [makeGuestRow(0), makeGuestRow(1)]);
  const [guestItemMap, setGuestItemMap] = useState({});
  const [showGuestItems, setShowGuestItems] = useState(false);
  const [sendStk, setSendStk] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const draftIdempotencyKeyRef = useRef(null);
  const createdOrderRef = useRef(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [placedOrder, setPlacedOrder] = useState(null);

  // Reset the cart draft idempotency key & created-order guard whenever the cart
  // is emptied so the next order gets a fresh key, while retries of the SAME cart
  // never insert a second pos_orders row even if a downstream step fails.
  useEffect(() => {
    if (cart.length === 0) {
      draftIdempotencyKeyRef.current = null;
      createdOrderRef.current = null;
    }
  }, [cart.length]);

  // Item customization modal state
  const [customizingItem, setCustomizingItem] = useState(null);
  const [selectedVariation, setSelectedVariation] = useState(null);
  const [modSelections, setModSelections] = useState({});
  const [selectedAdditions, setSelectedAdditions] = useState([]);
  const [itemQty, setItemQty] = useState(1);
  const [itemNote, setItemNote] = useState('');
  const [modalPriceOverride, setModalPriceOverride] = useState('');
  const [modalError, setModalError] = useState('');

  const applyCatalogSnapshot = (snap) => {
    if (!snap) return;
    setChannelCommissions(Array.isArray(snap.channelCommissions) ? snap.channelCommissions : []);
    setCategories(Array.isArray(snap.categories) ? snap.categories : []);
    setMenuItems(Array.isArray(snap.menuItems) ? snap.menuItems : []);
    setModifierGroups(Array.isArray(snap.modifierGroups) ? snap.modifierGroups : []);
    setCombos(Array.isArray(snap.combos) ? snap.combos : []);
    setGuests(Array.isArray(snap.guests) ? snap.guests : []);
    setActiveCharges(Array.isArray(snap.activeCharges) ? snap.activeCharges : []);
    setFloorTables(Array.isArray(snap.floorTables) ? snap.floorTables : []);
  };

  const syncOfflineNow = async () => {
    if (isBrowserOffline() || syncingOffline) return;
    setSyncingOffline(true);
    try {
      const res = await syncPosOfflineQueue(restaurantId);
      setPendingSyncCount(getPosOfflineQueue(restaurantId).length);
      if (res?.synced > 0 && onOrderPlaced) onOrderPlaced();
    } finally {
      setSyncingOffline(false);
    }
  };

  useEffect(() => {
    const handleOnline = () => {
      setOfflineMode(false);
      syncOfflineNow();
    };
    const handleOffline = () => setOfflineMode(true);
    const handleQueueChange = (event) => {
      const rid = event?.detail?.restaurantId;
      if (!rid || rid === restaurantId) {
        setPendingSyncCount(getPosOfflineQueue(restaurantId).length);
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('manipos:pos-offline-queue', handleQueueChange);
    window.addEventListener('manipos:pos-offline-synced', handleQueueChange);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('manipos:pos-offline-queue', handleQueueChange);
      window.removeEventListener('manipos:pos-offline-synced', handleQueueChange);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId]);

  useEffect(() => {
    let active = true;
    const loadCatalog = async () => {
      if (!restaurantId) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        setTenantContext(restaurantId);
        if (isBrowserOffline()) {
          const cached = readPosCatalogCache(restaurantId);
          if (cached) applyCatalogSnapshot(cached);
          if (active) setLoading(false);
          return;
        }
        const [catRes, menuRes, modRes, comboRes, guestRes, chargesList, tableRes, pojEnrichment, commissionRes] = await Promise.all([
          supabase
            .from('pos_categories')
            .select('*')
            .eq('restaurant_id', restaurantId)
            .order('display_order', { ascending: true }),
          supabase
            .from('pos_menu')
            .select('*')
            .eq('restaurant_id', restaurantId)
            .order('display_order', { ascending: true }),
          supabase
            .from('menu_modifier_groups')
            .select('*')
            .eq('restaurant_id', restaurantId),
          supabase
            .from('menu_combos')
            .select('*')
            .eq('restaurant_id', restaurantId)
            .eq('is_available', true),
          supabase
            .from('guests')
            .select('*')
            .eq('restaurant_id', restaurantId)
            .order('created_at', { ascending: false })
            .limit(80),
          fetchActiveOrderCharges(restaurantId),
          supabase
            .from('pos_tables')
            .select('id, name, zone, seats, status')
            .eq('restaurant_id', restaurantId)
            .order('display_order', { ascending: true }),
          fetchPojCatalogEnrichment({ tenantSlug, restaurantId }),
          supabase
            .from('pos_channel_commissions')
            .select('*')
            .eq('restaurant_id', restaurantId),
        ]);

        if (!active) return;
        const networkFailed = Boolean(menuRes.error || catRes.error);
        if (networkFailed) {
          const cached = readPosCatalogCache(restaurantId);
          if (cached) {
            applyCatalogSnapshot(cached);
            if (active) setLoading(false);
            return;
          }
        }
        const snapshot = {
          channelCommissions: commissionRes.error ? [] : (commissionRes.data || []),
          categories: catRes.error ? [] : (catRes.data || []),
          menuItems: menuRes.error ? [] : mergeMenuItemsWithPoj(menuRes.data || [], pojEnrichment?.pojMenuItems || []),
          modifierGroups: modRes.error ? [] : mergeModifierGroupsWithPoj(modRes.data || [], pojEnrichment?.modifierGroups || []),
          combos: comboRes.error ? [] : (comboRes.data || []),
          guests: guestRes.error ? [] : (guestRes.data || []),
          activeCharges: Array.isArray(chargesList) ? chargesList : [],
          floorTables: tableRes.error ? [] : (tableRes.data || []),
        };
        applyCatalogSnapshot(snapshot);
        if (!menuRes.error && !catRes.error) writePosCatalogCache(restaurantId, snapshot);
      } catch (err) {
        console.warn('WebPOS load error:', err);
        if (active) {
          const cached = readPosCatalogCache(restaurantId);
          if (cached) applyCatalogSnapshot(cached);
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    loadCatalog();
    return () => {
      active = false;
    };
  }, [restaurantId, tenantSlug]);

  // Hydrate initial open order items when settling an Open order
  useEffect(() => {
    if (!initialOrder?.id) return;
    const rawItems = Array.isArray(initialOrder.pos_order_items) && initialOrder.pos_order_items.length > 0
      ? initialOrder.pos_order_items
      : Array.isArray(initialOrder.items)
        ? initialOrder.items
        : [];
    if (rawItems.length > 0) {
      setCart(
        rawItems.map((row, idx) => ({
          key: `existing_${row.id || idx}`,
          id: null,
          title: row.item_name,
          unitPrice: Number(row.price || 0),
          quantity: Number(row.quantity || 1),
          summary: row.instructions || '',
          isExisting: true,
        }))
      );
    }
  }, [initialOrder]);

  const modifierMap = useMemo(() => {
    const map = new Map();
    modifierGroups.forEach((g) => map.set(g.id, g));
    return map;
  }, [modifierGroups]);

  const activeBrandSet = useMemo(() => {
    const set = new Set();
    (brands || []).forEach((b) => {
      if (b.is_active !== false && b.name) set.add(normalizeMenuText(b.name));
    });
    return set;
  }, [brands]);

  useEffect(() => {
    if (
      selectedBrand !== 'All'
      && activeBrandSet.size > 0
      && !activeBrandSet.has(normalizeMenuText(selectedBrand))
      && !activeBrandSet.has(selectedBrand)
    ) {
      setSelectedBrand('All');
    }
  }, [activeBrandSet, selectedBrand]);

  const brandTabs = useMemo(() => {
    const tabs = extractBrandTabs(menuItems);
    if (activeBrandSet.size === 0) return tabs;
    return tabs.filter(
      (t) => t.id === 'All' || activeBrandSet.has(normalizeMenuText(t.id)) || activeBrandSet.has(t.id)
    );
  }, [menuItems, activeBrandSet]);

  const brandScopedItems = useMemo(() => {
    let list = menuItems;
    if (activeBranch?.id) {
      list = list.filter((i) => !i.branch_id || i.branch_id === activeBranch.id);
    }
    if (selectedBrand !== 'All') {
      list = list.filter((i) => itemMatchesBrand(i, selectedBrand));
    }
    if (activeBrandSet.size > 0) {
      list = list.filter((item) => {
        const itemBrands = extractItemNormalizedBrands(item);
        if (itemBrands.length === 0) return true;
        return itemBrands.some((b) => activeBrandSet.has(b));
      });
    }
    return list;
  }, [menuItems, selectedBrand, activeBranch, activeBrandSet]);

  const categoryTabs = useMemo(() => {
    const itemCatSet = new Set();
    brandScopedItems.forEach((m) => itemCatSet.add(m.category || 'Uncategorized'));
    const ordered = [];
    categories.forEach((c) => {
      if (c.name && itemCatSet.has(c.name) && !ordered.includes(c.name)) {
        ordered.push(c.name);
      }
    });
    itemCatSet.forEach((name) => {
      if (!ordered.includes(name)) ordered.push(name);
    });
    const list = ['All', ...ordered];
    if (combos.length > 0) list.push('Combos');
    return list;
  }, [categories, brandScopedItems, combos]);

  const filteredItems = useMemo(() => {
    if (selectedCategory === 'Combos') return [];
    let list = brandScopedItems;
    if (selectedCategory !== 'All') {
      list = list.filter((i) => (i.category || 'Uncategorized') === selectedCategory);
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(
        (i) =>
          (i.name || '').toLowerCase().includes(q) ||
          (i.description || '').toLowerCase().includes(q) ||
          (i.category || '').toLowerCase().includes(q)
      );
    }
    return list;
  }, [brandScopedItems, selectedCategory, search]);

  const filteredCombos = useMemo(() => {
    if (selectedCategory !== 'All' && selectedCategory !== 'Combos') return [];
    let list = combos;
    if (activeBrandSet.size > 0) {
      list = list.filter((c) => {
        const cb = extractItemNormalizedBrands(c);
        if (cb.length === 0) return true;
        return cb.some((b) => activeBrandSet.has(b));
      });
    }
    if (!search.trim()) return list;
    const q = search.toLowerCase();
    return list.filter((c) => (c.name || '').toLowerCase().includes(q));
  }, [combos, selectedCategory, search, activeBrandSet]);

  const filteredGuests = useMemo(() => {
    if (!guestSearch.trim()) return guests.slice(0, 12);
    const q = guestSearch.toLowerCase();
    return guests
      .filter((g) => {
        const full = `${g.first_name || ''} ${g.last_name || ''} ${g.phone || ''}`.toLowerCase();
        return full.includes(q);
      })
      .slice(0, 15);
  }, [guests, guestSearch]);

  const openCustomize = (item) => {
    const variations = Array.isArray(item.variations) ? item.variations : [];
    const additions = Array.isArray(item.additions) ? item.additions : [];
    const linkedGroups = getLinkedModifierGroupsForItem(item, modifierGroups);

    // Quick add if item has zero variations, modifiers, or additions
    if (variations.length === 0 && linkedGroups.length === 0 && additions.length === 0) {
      const effective = resolveBrandItemPrice(item, selectedBrand, resolveEffectivePrice);
      setCart((prev) => {
        const existingIdx = prev.findIndex(
          (c) =>
            c.id === item.id &&
            !c.isExisting &&
            c.unitPrice === effective &&
            (c.baseUnitPrice ?? c.unitPrice) === effective &&
            !c.summary
        );
        if (existingIdx >= 0) {
          return prev.map((c, i) => (i === existingIdx ? { ...c, quantity: c.quantity + 1 } : c));
        }
        return [
          ...prev,
          {
            key: `${item.id}_${Date.now()}`,
            id: item.id,
            title: item.name,
            baseUnitPrice: effective,
            unitPrice: effective,
            quantity: 1,
            summary: '',
            cost_price: Number(item.cost_price) || 0,
            cogs_percent: Number(item.cogs_percent) || 0,
            commission_percent: Number(item.commission_percent) || 0,
            excludeFromTax: Boolean(item.exclude_from_tax),
          },
        ];
      });
      return;
    }

    const initMods = {};
    linkedGroups.forEach((g) => {
      initMods[g.id] = {};
    });
    setCustomizingItem({ item, variations, additions, linkedGroups });
    setSelectedVariation(variations[0] || null);
    setModSelections(initMods);
    setSelectedAdditions([]);
    setItemQty(1);
    setItemNote('');
    setModalPriceOverride('');
    setModalError('');
  };

  const toggleModOption = (group, optName, delta = null) => {
    const allowMultiple = Boolean(group.allow_multiple);
    const maxSel = Number(group.max_selected || 1);
    setModSelections((prev) => {
      const cur = { ...(prev[group.id] || {}) };
      const currentCount = Object.values(cur).reduce((s, n) => s + Number(n || 0), 0);

      if (allowMultiple && delta !== null) {
        const nextQty = Math.max(0, Number(cur[optName] || 0) + delta);
        if (delta > 0 && maxSel > 0 && currentCount >= maxSel) return prev;
        if (nextQty === 0) delete cur[optName];
        else cur[optName] = nextQty;
        return { ...prev, [group.id]: cur };
      }

      if (maxSel <= 1) {
        if (cur[optName]) {
          delete cur[optName];
          return { ...prev, [group.id]: {} };
        }
        return { ...prev, [group.id]: { [optName]: 1 } };
      }

      if (cur[optName]) {
        delete cur[optName];
      } else {
        if (currentCount >= maxSel) return prev;
        cur[optName] = 1;
      }
      return { ...prev, [group.id]: cur };
    });
    setModalError('');
  };

  const modalUnitPrice = useMemo(() => {
    if (!customizingItem) return 0;
    const { item, additions, linkedGroups } = customizingItem;
    let base = resolveBrandItemPrice(item, selectedBrand, resolveEffectivePrice);
    if (selectedVariation && Number(selectedVariation.price || 0) > 0) {
      base = Number(selectedVariation.price);
    }
    let extras = 0;
    linkedGroups.forEach((g) => {
      const picks = modSelections[g.id] || {};
      (g.options || []).forEach((opt) => {
        const optName = opt?.name || opt?.label || '';
        const qty = Number(picks[optName] || 0);
        if (qty > 0) extras += Number(opt.price || 0) * qty;
      });
    });
    selectedAdditions.forEach((addName) => {
      const found = additions.find((a) => a.name === addName);
      if (found) extras += Number(found.price || 0);
    });
    return base + extras;
  }, [customizingItem, selectedVariation, modSelections, selectedAdditions, selectedBrand]);

  const finalModalUnitPrice = useMemo(() => {
    if (modalPriceOverride === '') return modalUnitPrice;
    const parsed = Number(modalPriceOverride);
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : modalUnitPrice;
  }, [modalPriceOverride, modalUnitPrice]);

  const updateCartItemUnitPrice = (itemKey, nextUnitPrice) => {
    const parsed = Math.max(0, Math.round(Number(nextUnitPrice) || 0));
    setCart((prev) =>
      prev.map((c) =>
        c.key === itemKey
          ? { ...c, baseUnitPrice: Number(c.baseUnitPrice ?? c.unitPrice ?? 0), unitPrice: parsed }
          : c
      )
    );
  };

  const confirmCustomItem = () => {
    if (!customizingItem) return;
    const { item, linkedGroups } = customizingItem;
    setModalError('');

    const parts = [];
    if (selectedVariation?.name) parts.push(`Variation: ${selectedVariation.name}`);
    linkedGroups.forEach((g) => {
      const picks = modSelections[g.id] || {};
      const labels = Object.entries(picks)
        .filter(([, q]) => q > 0)
        .map(([n, q]) => (q > 1 ? `${q}x ${n}` : n));
      if (labels.length > 0) parts.push(`${g.name}: ${labels.join(', ')}`);
    });
    if (selectedAdditions.length > 0) parts.push(`Additions: ${selectedAdditions.join(', ')}`);
    if (itemNote.trim()) parts.push(`Note: ${itemNote.trim()}`);

    setCart((prev) => [
      ...prev,
      {
        key: `${item.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        id: item.id,
        title: selectedVariation?.name ? `${item.name} (${selectedVariation.name})` : item.name,
        baseUnitPrice: modalUnitPrice,
        unitPrice: finalModalUnitPrice,
        quantity: itemQty,
        summary: parts.join(' | '),
        excludeFromTax: Boolean(item.exclude_from_tax),
        cost_price: Number(item.cost_price) || 0,
        cogs_percent: Number(item.cogs_percent) || 0,
        commission_percent: Number(item.commission_percent) || 0,
      },
    ]);
    setCustomizingItem(null);
  };

  const addComboToCart = (combo) => {
    const comboPrice = Number(combo.price || 0);
    const itemsArr = Array.isArray(combo.items) ? combo.items : Array.isArray(combo.free_items) ? combo.free_items : [];
    const itemsSummary = itemsArr.length > 0
      ? `Combo (${itemsArr.length} items)`
      : 'Combo Deal';
    setCart((prev) => [
      ...prev,
      {
        key: `combo_${combo.id}_${Date.now()}`,
        id: null,
        title: combo.name,
        baseUnitPrice: comboPrice,
        unitPrice: comboPrice,
        quantity: 1,
        summary: itemsSummary,
      },
    ]);
  };

  const subtotal = useMemo(
    () => cart.reduce((s, item) => s + Number(item.unitPrice || 0) * Number(item.quantity || 1), 0),
    [cart]
  );

  const promoEval = useMemo(() => {
    if (!appliedDiscount) return { valid: true, discountAmount: 0, deliveryDiscount: 0 };
    return evaluatePromotionDiscount({
      promo: appliedDiscount,
      subtotal,
      deliveryFee: diningMode === 'Delivery' ? Number(deliveryFee || 0) : 0,
      grandTotalBeforePromo: subtotal + (diningMode === 'Delivery' ? Number(deliveryFee || 0) : 0),
      diningOption: diningMode,
      paymentMethod: paymentTender,
      items: cart,
    });
  }, [appliedDiscount, subtotal, deliveryFee, diningMode, paymentTender, cart]);

  const promoDiscountAmount = promoEval.valid ? promoEval.discountAmount : 0;
  const manualDiscountAmount = useMemo(
    () => computeManualOrderDiscount(subtotal, manualDiscountType, manualDiscountValue),
    [subtotal, manualDiscountType, manualDiscountValue]
  );
  const discountAmount = Math.min(subtotal, promoDiscountAmount + manualDiscountAmount);

  const taxableSubtotal = useMemo(
    () =>
      cart.reduce(
        (s, item) => s + (item.excludeFromTax ? 0 : Number(item.unitPrice || 0) * Number(item.quantity || 1)),
        0
      ),
    [cart]
  );

  const rawDeliveryFee = diningMode === 'Delivery' ? Number(deliveryFee || 0) : 0;
  const appliedDeliveryFee = Math.max(0, rawDeliveryFee - (promoEval.valid ? promoEval.deliveryDiscount : 0));

  const availableTenders = useMemo(() => {
    const splitTender = PAYMENT_TENDERS.find((t) => t.id === 'Split Payment');
    if (!Array.isArray(tendersConfig) || tendersConfig.length === 0) {
      return String(salesChannel || '').toLowerCase() === 'microsite'
        ? PAYMENT_TENDERS.filter((t) => t.id !== 'Paid to App')
        : PAYMENT_TENDERS;
    }
    const enabledSet = new Set(
      tendersConfig
        .filter((t) => t.pos_enabled !== false)
        .map((t) => String(t.code || t.id || t.name || t.label || '').toLowerCase().trim())
        .filter(Boolean)
    );
    const filtered = PAYMENT_TENDERS.filter(
      (t) =>
        enabledSet.has(t.id.toLowerCase()) ||
        enabledSet.has(t.label.toLowerCase()) ||
        (t.aliases || []).some((a) => enabledSet.has(a.toLowerCase()))
    );
    const customTenders = tendersConfig
      .filter((t) => t.pos_enabled !== false && (t.is_custom || t.name))
      .filter((t) => {
        const key = String(t.code || t.name || '').toLowerCase().trim();
        return !PAYMENT_TENDERS.some(
          (std) =>
            std.id.toLowerCase() === key ||
            std.label.toLowerCase() === key ||
            (std.aliases || []).some((a) => a.toLowerCase() === key)
        );
      })
      .map((t) => ({
        id: String(t.name || t.code).trim(),
        label: String(t.name || t.code).trim(),
        aliases: [String(t.code || t.name).trim()],
        icon: CreditCard,
      }));
    const base = [...(filtered.length === 0 ? PAYMENT_TENDERS : filtered), ...customTenders];
    const withSplit = base.some((t) => t.id === 'Split Payment') ? base : [...base, splitTender];
    return String(salesChannel || '').toLowerCase() === 'microsite'
      ? withSplit.filter((t) => t.id !== 'Paid to App')
      : withSplit;
  }, [tendersConfig, salesChannel]);

  const chargesComputation = useMemo(
    () =>
      computeOrderCharges({
        subtotal,
        taxableSubtotal,
        discountAmount,
        diningOption: diningMode,
        paymentMethod: paymentTender,
        charges: activeCharges,
      }),
    [subtotal, taxableSubtotal, discountAmount, diningMode, paymentTender, activeCharges]
  );

  const grandTotal = Math.max(
    0,
    subtotal - discountAmount + appliedDeliveryFee + Number(packagingFee || 0) + chargesComputation.totalChargesAndTax
  );

  const guestSplitEntered = useMemo(
    () => splitGuests.reduce((sum, g) => sum + Number(g.amount || 0), 0),
    [splitGuests]
  );
  const tenderSplitEntered = useMemo(
    () => Number(splitCash || 0) + Number(splitMpesa || 0) + Number(splitCard || 0),
    [splitCash, splitMpesa, splitCard]
  );

  // Item assignment is optional: when a diner's items are tagged, their share
  // is derived from those items (shared dishes split evenly) and scaled to the
  // grand total so discounts/taxes are apportioned too.
  const guestItemShares = useMemo(() => {
    const count = splitGuests.length;
    if (count === 0 || cart.length === 0) return null;
    const anyAssigned = Object.values(guestItemMap).some((v) => v != null);
    if (!anyAssigned) return null;

    const totals = new Array(count).fill(0);
    let sharedTotal = 0;
    cart.forEach((line) => {
      const lineTotal = Number(line.unitPrice || 0) * Number(line.quantity || 1);
      const owner = guestItemMap[cartLineKey(line)];
      if (owner != null && totals[owner] != null) totals[owner] += lineTotal;
      else sharedTotal += lineTotal;
    });
    if (sharedTotal > 0) {
      const each = sharedTotal / count;
      for (let i = 0; i < count; i += 1) totals[i] += each;
    }

    const raw = totals.reduce((s, v) => s + v, 0);
    const scale = raw > 0 ? grandTotal / raw : 0;
    const scaled = totals.map((v) => Math.round(v * scale));
    const drift = Math.round(grandTotal) - scaled.reduce((s, v) => s + v, 0);
    if (scaled.length > 0 && drift !== 0) scaled[scaled.length - 1] += drift;
    return scaled;
  }, [cart, guestItemMap, splitGuests.length, grandTotal]);

  const updateGuest = (index, patch) => {
    setSplitGuests((prev) => prev.map((g, i) => (i === index ? { ...g, ...patch } : g)));
  };

  const addGuest = () => {
    setSplitGuests((prev) => [...prev, makeGuestRow(prev.length)]);
  };

  const removeGuest = (index) => {
    if (splitGuests.length <= 2) return;
    setSplitGuests((prev) => prev.filter((_, i) => i !== index));
    // Re-index item assignments so they stay pointed at the right person.
    setGuestItemMap((map) => {
      const updated = {};
      Object.entries(map).forEach(([key, owner]) => {
        if (owner === index) return;
        updated[key] = owner > index ? owner - 1 : owner;
      });
      return updated;
    });
  };

  const splitGuestsEqually = () => {
    const shares = splitTotalEqually(grandTotal, splitGuests.length);
    setSplitGuests((prev) => prev.map((g, i) => ({ ...g, amount: String(shares[i] ?? 0) })));
  };

  const applyGuestItemShares = () => {
    if (!guestItemShares) return;
    setSplitGuests((prev) =>
      prev.map((g, i) => ({ ...g, amount: String(guestItemShares[i] ?? g.amount) }))
    );
  };

  const handleApplyPromo = async () => {
    setPromoError('');
    const code = promoCode.trim().toUpperCase();
    if (!code) return;
    const { data, error } = await supabase
      .from('pos_discounts')
      .select('*')
      .eq('restaurant_id', restaurantId)
      .ilike('code', code)
      .eq('is_active', true)
      .maybeSingle();

    if (error || !data) {
      setPromoError('Promo code not found or inactive.');
      setAppliedDiscount(null);
      return;
    }
    const evalRes = evaluatePromotionDiscount({
      promo: data,
      subtotal,
      deliveryFee: diningMode === 'Delivery' ? Number(deliveryFee || 0) : 0,
      grandTotalBeforePromo: subtotal + (diningMode === 'Delivery' ? Number(deliveryFee || 0) : 0),
      diningOption: diningMode,
      paymentMethod: paymentTender,
      items: cart,
    });
    if (!evalRes.valid) {
      setPromoError(evalRes.reason || 'Promotion requirements not met.');
      setAppliedDiscount(null);
      return;
    }
    setAppliedDiscount(data);
  };

  const autoPrintSplitOrOrder = (receipt, guestReceipts = []) => {
    const perGuest = Array.isArray(guestReceipts) ? guestReceipts.filter(Boolean) : [];
    const job = perGuest.length > 0
      ? autoPrintGuestReceipts(perGuest).then(async (printed) => {
        if (getAutoPrintPrefs().autoKot) {
          await printKitchenSlips(receipt).catch(() => false);
        }
        return printed;
      })
      : autoPrintOrder(receipt);
    job.catch((err) => console.warn('Auto print failed:', err));
  };

  const handleSubmitOrder = async ({ saveAsOpen = false }) => {
    // Synchronous guard prevents rapid double/multi-taps from firing parallel inserts
    if (submittingRef.current) return;
    if (cart.length === 0) {
      setErrorMsg('Add at least one item to the order first.');
      return;
    }
    if (!saveAsOpen && paymentTender === 'Store Credit' && !selectedGuest?.id) {
      setErrorMsg('Select a registered customer first to pay using Store Credit.');
      return;
    }
    if (!saveAsOpen && paymentTender === 'Store Credit' && selectedGuest?.id) {
      const bal = Number(selectedGuest.store_credit_balance || 0);
      if (!allowNegativeStoreCredit && bal < grandTotal) {
        setErrorMsg(`Insufficient store credit (Balance: ${CS} ${bal.toLocaleString()}).`);
        return;
      }
    }

    if (!saveAsOpen && paymentTender === 'Split Payment') {
      if (splitMode === 'guests') {
        if (splitGuests.length < 2) {
          setErrorMsg('A split between guests needs at least two guests.');
          return;
        }
        if (splitGuests.some((g) => Number(g.amount || 0) <= 0)) {
          setErrorMsg('Enter an amount for every guest, or remove the unused guest row.');
          return;
        }
        if (Math.abs(guestSplitEntered - grandTotal) > 0.5) {
          setErrorMsg(
            `Guest shares must add up to ${CS} ${grandTotal.toLocaleString()} (entered ${CS} ${guestSplitEntered.toLocaleString()}).`
          );
          return;
        }
        const missingRef = splitGuests.find(
          (g) => isPaybillMethod(g.method) && String(g.reference || '').trim().length < 4
        );
        if (missingRef) {
          setErrorMsg(
            `Enter the I&M Paybill reference for ${missingRef.name || 'the guest paying by Paybill'} (at least 4 characters).`
          );
          return;
        }
      } else {
        if (tenderSplitEntered <= 0) {
          setErrorMsg('Enter how much was paid in cash, I&M Paybill and card for this split payment.');
          return;
        }
        if (Math.abs(tenderSplitEntered - grandTotal) > 0.5) {
          setErrorMsg(
            `Split amounts must add up to ${CS} ${grandTotal.toLocaleString()} (entered ${CS} ${tenderSplitEntered.toLocaleString()}).`
          );
          return;
        }
        if (Number(splitMpesa || 0) > 0 && String(splitImRef || '').trim().length < 4) {
          setErrorMsg('Enter the I&M Paybill reference for the Paybill amount (at least 4 characters).');
          return;
        }
      }
    }

    submittingRef.current = true;
    setErrorMsg('');
    setSubmitting(true);
    try {
      setTenantContext(restaurantId);
      const diningVal = diningMode === 'Pickup' ? 'Takeaway' : diningMode;
      const isSettledNow = !saveAsOpen && paymentTender !== 'Paid to App';
      const isGuestSplit = paymentTender === 'Split Payment' && splitMode === 'guests';
      // Keep the amounts even when the cashier writes a note: the shift
      // reconciliation reads them back to split the sale per tender.
      const resolvedSplitText = buildSplitNote({
        mode: splitMode,
        guests: splitGuests,
        cash: splitCash,
        paybill: splitMpesa,
        paybillRef: splitImRef,
        card: splitCard,
        notes: splitBreakdown,
      });

      const noteParts = [
        orderInstructions.trim(),
        diningMode === 'Dine In' && tableNumber.trim() ? `Table: ${tableNumber.trim()}` : '',
        diningMode === 'Delivery' && deliveryAddress.trim() ? `Delivery Address: ${deliveryAddress.trim()}` : '',
        customerPhone.trim() ? `Phone: ${customerPhone.trim()}` : '',
        appliedDiscount ? `Promo: ${appliedDiscount.code} (-${CS} ${promoDiscountAmount.toLocaleString()})` : '',
        manualDiscountAmount > 0
          ? `Discount: ${manualDiscountType === 'percent' ? `${manualDiscountValue}% ` : ''}(-${CS} ${manualDiscountAmount.toLocaleString()})${manualDiscountReason.trim() ? ` [${manualDiscountReason.trim()}]` : ''}`
          : '',
        paymentReference.trim() ? `Payment Ref: ${paymentReference.trim()}` : '',
        paymentTender === 'Split Payment' && resolvedSplitText ? `Split: ${resolvedSplitText}` : '',
      ].filter(Boolean);

      if (initialOrder?.id) {
        // Settle or update an existing Open order
        const updatePatch = {
          customer_name: customerName.trim() || 'Guest Customer',
          dining_option: diningVal,
          order_channel: salesChannel,
          sales_channel: salesChannel,
          payment_method: saveAsOpen ? 'Cash' : paymentTender,
          payment_status: saveAsOpen ? 'Pending' : isSettledNow ? 'Paid' : 'Pending',
          status: saveAsOpen ? 'Open' : 'Completed',
          total_amount: grandTotal,
          discount: discountAmount,
          packaging_fee: Number(packagingFee || 0),
          discount_type: manualDiscountType,
          discount_value: manualDiscountValue ? Number(manualDiscountValue) : 0,
          staff_id: staffId,
          mpesa_receipt_number: paymentReference.trim() || initialOrder.mpesa_receipt_number || initialOrder.mpesa_receipt || null,
          notes: noteParts.join(' | ') || initialOrder.notes || null,
        };
        if (isBrowserOffline()) {
          queuePosOfflineAction(restaurantId, { kind: 'update', orderId: initialOrder.id, payload: updatePatch });
          setPendingSyncCount(getPosOfflineQueue(restaurantId).length);
        } else {
          const { error: updErr } = await safeUpdateOrder(initialOrder.id, updatePatch);
          if (updErr) {
            if (isLikelyNetworkError(updErr)) {
              queuePosOfflineAction(restaurantId, { kind: 'update', orderId: initialOrder.id, payload: updatePatch });
              setPendingSyncCount(getPosOfflineQueue(restaurantId).length);
            } else {
              throw updErr;
            }
          }
        }

        const receiptSnap = {
          id: initialOrder.id,
          ticket_number: initialOrder.ticket_number || 'UPDATED',
          customer_name: customerName.trim() || 'Guest Customer',
          dining_option: diningVal,
          table_number: diningMode === 'Dine In' ? tableNumber.trim() : '',
          delivery_address: diningMode === 'Delivery' ? deliveryAddress.trim() : '',
          cashier_name: staffName,
          brand: selectedBrand !== 'All' ? selectedBrand : restaurantName.toUpperCase(),
          payment_method: saveAsOpen ? 'Open' : paymentTender,
          payment_status: saveAsOpen ? 'Pending' : isSettledNow ? 'Paid' : 'Pending',
          splitDetails: paymentTender === 'Split Payment' ? resolvedSplitText : '',
          discount: discountAmount,
          total_amount: grandTotal,
          created_at: initialOrder.created_at || new Date().toISOString(),
          currencySymbol: CS,
          items: cart.map((c) => ({
            item_name: c.title,
            quantity: c.quantity,
            price: c.unitPrice,
            instructions: c.summary || '',
          })),
        };

        const guestReceipts = isGuestSplit
          ? buildGuestReceipts({
            baseReceipt: receiptSnap,
            guests: splitGuests,
            orderTotal: grandTotal,
            cart,
            assignments: guestItemMap,
          })
          : [];

        setPlacedOrder({
          id: initialOrder.id,
          ticketNumber: initialOrder.ticket_number || 'UPDATED',
          total: grandTotal,
          status: saveAsOpen ? 'Open' : 'Completed',
          receipt: receiptSnap,
          receipts: guestReceipts,
        });
        if (!saveAsOpen) {
          autoPrintSplitOrOrder(receiptSnap, guestReceipts);
        }
        if (onOrderPlaced) onOrderPlaced();
        return;
      }

      if (!draftIdempotencyKeyRef.current) {
        draftIdempotencyKeyRef.current = makeUuid();
      }
      const customCreatedAt = buildOrderCreatedAtForDate(orderDate);
      const payload = {
        restaurant_id: restaurantId,
        customer_name: customerName.trim() || 'Guest Customer',
        dining_option: diningVal,
        table_number: diningMode === 'Dine In' && tableNumber.trim() ? tableNumber.trim() : null,
        payment_method: saveAsOpen ? 'Cash' : paymentTender,
        payment_status: saveAsOpen ? 'Pending' : isSettledNow ? 'Paid' : 'Pending',
        status: saveAsOpen ? 'Open' : 'Processing',
        total_amount: grandTotal,
        discount: discountAmount,
        cashier_name: staffName,
        brand: selectedBrand !== 'All' ? selectedBrand.toUpperCase() : restaurantName.toUpperCase(),
        order_channel: salesChannel,
        sales_channel: salesChannel,
        branch_id: activeBranch?.id || null,
        delivery_fee: appliedDeliveryFee,
        packaging_fee: Number(packagingFee || 0),
        discount_type: manualDiscountType,
        discount_value: manualDiscountValue ? Number(manualDiscountValue) : 0,
        staff_id: staffId,
        tax_amount: chargesComputation.taxTotal,
        charges_amount: chargesComputation.otherChargesTotal,
        charges_breakdown: chargesComputation.lines,
        mpesa_receipt_number: paymentReference.trim() || null,
        notes: noteParts.join(' | ') || null,
        guest_id: selectedGuest?.id || null,
        idempotency_key: draftIdempotencyKeyRef.current,
        items: cart.map((item) => ({
          item_name: item.title,
          quantity: item.quantity,
          price: item.unitPrice,
          instructions: item.summary || null,
        })),
        ...(customCreatedAt ? { created_at: customCreatedAt } : {}),
      };

      // Build line items before inserting so an offline order can be queued intact.
      const lineDiscountMap = new Map(
        (promoEval.valid ? promoEval.lineDiscounts || [] : []).map((d) => [String(d.id), Number(d.amount) || 0])
      );
      const orderBrand = selectedBrand !== 'All' ? selectedBrand : String(restaurantName || '').toUpperCase();
      const channelCommission = resolveChannelCommissionWithFallback(
        channelCommissions,
        tendersConfig?.channel_commissions,
        salesChannel,
        orderBrand
      );
      const buildItems = (oid) => {
        const items = attachLineCosting(cart.map((item) => ({
          ...(oid ? { order_id: oid } : {}),
          item_name: item.title,
          quantity: item.quantity,
          price: item.unitPrice,
          instructions: item.summary || null,
          status: saveAsOpen ? 'Open' : 'Pending',
          cost_price: Number(item.cost_price) || 0,
          cogs_percent: Number(item.cogs_percent) || 0,
          commission_percent: channelCommission,
          discount_amount: lineDiscountMap.get(String(item.id)) || 0,
        })), { baseCogsPercent, commissionPercent: channelCommission });
        if (appliedDeliveryFee > 0) {
          items.push({
            ...(oid ? { order_id: oid } : {}),
            item_name: 'Delivery Fee',
            quantity: 1,
            price: appliedDeliveryFee,
            instructions: 'Dispatch Delivery Charge',
            status: 'Pending',
          });
        }
        return items;
      };

      let orderData = createdOrderRef.current;
      let deduplicated = Boolean(orderData?.id);
      let offlineQueued = false;

      const queueOrderOffline = () => {
        const localTicket = `OFF-${Date.now().toString().slice(-5)}`;
        const queuedPayload = { ...payload };
        delete queuedPayload.items;
        queuePosOfflineAction(restaurantId, {
          kind: 'create',
          localTicket,
          payload: queuedPayload,
          items: buildItems(null),
        });
        offlineQueued = true;
        setPendingSyncCount(getPosOfflineQueue(restaurantId).length);
        return {
          id: `offline_${Date.now()}`,
          ticket_number: localTicket,
          created_at: customCreatedAt || new Date().toISOString(),
          offline: true,
        };
      };

      if (!orderData?.id) {
        if (isBrowserOffline()) {
          orderData = queueOrderOffline();
          deduplicated = false;
        } else {
          try {
            const insertRes = await safeInsertOrder(payload);
            if (insertRes.error) {
              if (isLikelyNetworkError(insertRes.error)) {
                orderData = queueOrderOffline();
                deduplicated = false;
              } else {
                throw insertRes.error;
              }
            } else {
              orderData = insertRes.data;
              deduplicated = Boolean(insertRes.deduplicated);
              if (orderData?.id) {
                createdOrderRef.current = orderData;
              }
            }
          } catch (err) {
            if (isLikelyNetworkError(err)) {
              orderData = queueOrderOffline();
              deduplicated = false;
            } else {
              throw err;
            }
          }
        }
      }

      if (!offlineQueued && chargesComputation.lines.length > 0 && orderData?.id) {
        recordOrderChargeLines({
          restaurantId,
          orderId: orderData.id,
          lines: chargesComputation.lines,
          grandTotal,
          source: salesChannel || 'Web POS',
          createdAt: orderData.created_at || customCreatedAt || null,
        });
      }

      const itemsPayload = buildItems(orderData?.id);

      let shouldInsertItems = !offlineQueued;
      if (!offlineQueued && deduplicated && orderData?.id) {
        const { data: existingItems } = await supabase
          .from('pos_order_items')
          .select('id')
          .eq('order_id', orderData.id)
          .limit(1);
        if (existingItems && existingItems.length > 0) {
          shouldInsertItems = false;
        }
      }
      if (shouldInsertItems) {
        try {
          const { error: itemsErr } = await insertOrderItems(supabase, itemsPayload);
          if (itemsErr) {
            if (isLikelyNetworkError(itemsErr) && orderData?.id && !offlineQueued) {
              // Header saved but items failed due to dropped connection: queue the
              // item rows for this order so nothing is lost.
              queuePosOfflineAction(restaurantId, {
                kind: 'create',
                payload: { ...payload, idempotency_key: payload.idempotency_key },
                items: itemsPayload,
              });
              offlineQueued = true;
              orderData = { ...orderData, offline: true };
              setPendingSyncCount(getPosOfflineQueue(restaurantId).length);
            } else {
              throw itemsErr;
            }
          }
        } catch (itemsErr) {
          if (isLikelyNetworkError(itemsErr) && orderData?.id) {
            queuePosOfflineAction(restaurantId, {
              kind: 'create',
              payload: { ...payload, idempotency_key: payload.idempotency_key },
              items: itemsPayload,
            });
            offlineQueued = true;
            orderData = { ...orderData, offline: true };
            setPendingSyncCount(getPosOfflineQueue(restaurantId).length);
          } else {
            throw itemsErr;
          }
        }
      }

      // Best-effort Store Credit debit, Voucher redemption & Loyalty Points award
      if (!offlineQueued && !saveAsOpen && orderData?.id) {
        if (paymentTender === 'Store Credit' && selectedGuest?.id) {
          try {
            const nextBal = Number(selectedGuest.store_credit_balance || 0) - grandTotal;
            await supabase.from('guest_store_credit_ledger').insert([
              {
                restaurant_id: restaurantId,
                guest_id: selectedGuest.id,
                branch_id: activeBranch?.id || null,
                entry_type: 'debit',
                amount: grandTotal,
                balance_after: nextBal,
                remark: `Order #${orderData.ticket_number || orderData.id}`,
                order_id: orderData.id,
                staff_name: staffName,
              },
            ]);
            await supabase.from('guests').update({ store_credit_balance: nextBal }).eq('id', selectedGuest.id);
          } catch (_) { }
        }
        if (paymentTender === 'Voucher' && paymentReference.trim()) {
          try {
            await supabase
              .from('vouchers')
              .update({ is_redeemed: true, remaining_amount: 0, redeemed_order_id: orderData.id })
              .eq('restaurant_id', restaurantId)
              .ilike('code', paymentReference.trim());
          } catch (_) { }
        }
        if (selectedGuest?.id) {
          awardLoyaltyPointsForOrder({
            restaurantId,
            guestId: selectedGuest.id,
            orderId: orderData.id,
            orderTotal: grandTotal,
            diningOption: diningMode,
            paymentMethod: paymentTender,
          });
        }
      }

      // Optional STK push if enabled and M-Pesa requested
      if (
        !offlineQueued &&
        !saveAsOpen &&
        sendStk &&
        paymentTender.toLowerCase().includes('mpesa') &&
        customerPhone.trim() &&
        import.meta.env.VITE_MPESA_ENABLED !== 'false'
      ) {
        try {
          await initiateStkPush({
            orderId: orderData.id,
            phone: customerPhone.trim(),
            ticketNumber: orderData.ticket_number,
          });
        } catch (stkErr) {
          console.warn('WebPOS STK push note:', stkErr);
        }
      }

      const receiptSnapshot = {
        id: orderData.id,
        ticketNumber: orderData.ticket_number,
        customerName: customerName.trim() || 'Walk-in Guest',
        customerPhone: customerPhone.trim() || '',
        diningOption: diningMode,
        tableNumber: diningMode === 'Dine In' ? tableNumber.trim() : '',
        deliveryAddress: diningMode === 'Delivery' ? deliveryAddress.trim() : '',
        deliveryFee: diningMode === 'Delivery' ? appliedDeliveryFee : 0,
        discount: discountAmount,
        splitDetails: paymentTender === 'Split Payment' ? resolvedSplitText : '',
        totalAmount: grandTotal,
        paymentMethod: saveAsOpen
          ? 'Pay Later (Open)'
          : paymentTender === 'Split Payment' && resolvedSplitText
            ? `Split (${resolvedSplitText})`
            : paymentTender,
        paymentStatus: saveAsOpen ? 'pending' : 'paid',
        cashier: staffName || 'POS Cashier',
        notes: [
          diningMode === 'Dine In' && tableNumber.trim() ? `Table ${tableNumber.trim()}` : '',
          orderInstructions.trim(),
        ]
          .filter(Boolean)
          .join(' · '),
        items: cart.map((c) => ({
          name: c.title || c.name || 'Item',
          quantity: Number(c.quantity || 1),
          price: Number(c.unitPrice ?? c.price ?? 0),
          note: c.summary || c.note || '',
          brand: c.brand || '',
        })),
        createdAt: orderData.created_at || new Date().toISOString(),
        branch: activeBranch?.name || 'Main Branch',
        currencySymbol: CS,
      };

      const guestReceipts = isGuestSplit
        ? buildGuestReceipts({
          baseReceipt: receiptSnapshot,
          guests: splitGuests,
          orderTotal: grandTotal,
          cart,
          assignments: guestItemMap,
        })
        : [];

      setPlacedOrder({
        id: orderData.id,
        ticketNumber: orderData.ticket_number,
        total: grandTotal,
        status: offlineQueued ? 'Queued Offline' : saveAsOpen ? 'Open' : 'Processing',
        offline: offlineQueued,
        receipt: receiptSnapshot,
        receipts: guestReceipts,
      });
      if (!saveAsOpen) {
        // The receipt should leave the printer without the cashier tapping anything.
        autoPrintSplitOrOrder(receiptSnapshot, guestReceipts);
      }
      draftIdempotencyKeyRef.current = null;
      createdOrderRef.current = null;
      setCart([]);
      setCustomerName('');
      setCustomerPhone('');
      setDeliveryAddress('');
      setOrderInstructions('');
      setManualDiscountValue('');
      setManualDiscountReason('');
      setAppliedDiscount(null);
      setDeliveryFee('');
      setPackagingFee('');
      setPaymentReference('');
      setSelectedGuest(null);
      setTableNumber('');
      setStep('menu');
      if (onOrderPlaced) onOrderPlaced();
    } catch (err) {
      console.error('WebPOS submit error:', err);
      setErrorMsg(err.message || 'Could not save order.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (placedOrder) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 max-w-xl mx-auto my-8 text-center shadow-sm">
        <div className="w-16 h-16 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center mx-auto mb-4">
          <CheckCircle2 className="w-8 h-8" />
        </div>
        <h3 className="text-xl font-black text-slate-900">
          {placedOrder.status === 'Queued Offline'
            ? 'Order Saved Offline'
            : placedOrder.status === 'Open' ? 'Order Saved as Open Tab' : 'Order Placed Successfully'}
        </h3>
        <p className="text-sm text-slate-500 mt-1">
          Ticket <span className="font-mono font-bold text-slate-900">#{placedOrder.ticketNumber}</span> · {CS}{' '}
          {Number(placedOrder.total).toLocaleString()}
        </p>
        {placedOrder.offline && (
          <p className="text-xs font-bold text-amber-700 mt-2">
            Saved on this device — it will sync to the dashboard automatically when internet returns.
          </p>
        )}

        {placedOrder.receipt && (
          <div className="flex flex-wrap items-center justify-center gap-2 mt-5 p-3 rounded-xl bg-slate-50 border border-slate-200">
            {Array.isArray(placedOrder.receipts) && placedOrder.receipts.length > 0 ? (
              <button
                type="button"
                onClick={() => printGuestReceipts(placedOrder.receipts)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print {placedOrder.receipts.length} Guest Receipts
              </button>
            ) : (
              <button
                type="button"
                onClick={() => printCashierSlips(placedOrder.receipt)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Customer Receipt
              </button>
            )}
            <button
              type="button"
              onClick={() => printKitchenSlips(placedOrder.receipt)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Kitchen KOT
            </button>
            <button
              type="button"
              onClick={() => printAllOrderSlips(placedOrder.receipt)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
            >
              Print Both
            </button>
          </div>
        )}

        <div className="flex items-center justify-center gap-3 mt-5">
          <button
            type="button"
            onClick={() => {
              setPlacedOrder(null);
              setStep('build');
              setMobilePane('catalog');
              setOrderInstructions('');
              setPaymentReference('');
              setSplitCash('');
              setSplitMpesa('');
              setSplitCard('');
              setSplitImRef('');
              setSplitBreakdown('');
              setSplitMode('guests');
              setSplitGuests([makeGuestRow(0), makeGuestRow(1)]);
              setGuestItemMap({});
              setShowGuestItems(false);
              setAppliedDiscount(null);
              setPromoCode('');
              setManualDiscountValue('');
              setManualDiscountReason('');
            }}
            className="px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-sm font-bold cursor-pointer"
          >
            + Create Another Order
          </button>
          {onBackToOrders && (
            <button
              type="button"
              onClick={onBackToOrders}
              className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-bold cursor-pointer"
            >
              Back to Live Orders
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
      {(offlineMode || pendingSyncCount > 0) && (
        <div className={`px-5 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs font-bold ${offlineMode ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-emerald-50 border-emerald-200 text-emerald-900'}`}>
          <span className="flex items-center gap-2">
            <WifiOff size={14} className="shrink-0" />
            {offlineMode
              ? `Offline mode — sales are saved on this device and sync automatically when internet returns.${pendingSyncCount > 0 ? ` ${pendingSyncCount} order(s) waiting to sync.` : ''}`
              : `${pendingSyncCount} offline order(s) waiting to sync.`}
          </span>
          <button
            type="button"
            disabled={offlineMode || syncingOffline}
            onClick={syncOfflineNow}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-current/20 text-[11px] font-black disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw size={12} className={syncingOffline ? 'animate-spin' : ''} />
            {syncingOffline ? 'Syncing…' : 'Sync now'}
          </button>
        </div>
      )}
      {/* Top Bar */}
      <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {onBackToOrders && (
            <button
              type="button"
              onClick={onBackToOrders}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Orders
            </button>
          )}
          <div>
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              {initialOrder ? `Settle Open Order #${initialOrder.ticket_number || initialOrder.id?.slice(0, 6)}` : 'Web POS — Create Order'}
              {activeBranch?.name && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                  {activeBranch.name}
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-500">
              {restaurantName} · {step === 'build' ? 'Catalog & Cart' : 'Settle & Payment'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {openOrders.length > 0 && onSelectOpenOrder && (
            <button
              type="button"
              onClick={() => setShowOpenTabsBar((v) => !v)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${showOpenTabsBar
                ? 'bg-amber-500 text-slate-950 border-amber-500'
                : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                }`}
            >
              <span>Open Tabs ({openOrders.length})</span>
            </button>
          )}
          <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Order Channel</label>
          <select
            value={salesChannel}
            onChange={(e) => handleSelectChannel(e.target.value)}
            className="bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-400/25"
          >
            {SALES_CHANNELS.map((ch) => (
              <option key={ch} value={ch}>
                {ch}
              </option>
            ))}
          </select>
        </div>
      </div>

      {showOpenTabsBar && openOrders.length > 0 && onSelectOpenOrder && (
        <div className="px-5 py-3 bg-amber-50/80 border-b border-amber-200 flex items-center gap-2 overflow-x-auto">
          <span className="text-[11px] font-black uppercase tracking-wider text-amber-800 shrink-0">
            Resume Open Tab:
          </span>
          {openOrders.map((tabOrd) => {
            const label =
              tabOrd.table_number ||
              tabOrd.customer_name ||
              `#${tabOrd.ticket_number || String(tabOrd.id || '').slice(0, 6)}`;
            return (
              <button
                key={tabOrd.id}
                type="button"
                onClick={() => {
                  setShowOpenTabsBar(false);
                  onSelectOpenOrder(tabOrd);
                }}
                className="shrink-0 px-3 py-1.5 rounded-lg bg-white border border-amber-200 hover:border-amber-400 text-xs font-bold text-slate-800 flex items-center gap-2 cursor-pointer"
              >
                <span className="font-mono text-amber-700">#{tabOrd.ticket_number || tabOrd.id?.slice(0, 5)}</span>
                <span>{label}</span>
                <span className="text-amber-700">{CS} {Number(tabOrd.total_amount || 0).toLocaleString()}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 min-h-[640px]">
        {/* Left: Categories Rail (horizontal scrollable pills on mobile/tablet, vertical rail on desktop lg+) */}
        {step === 'build' && mobilePane === 'catalog' && (
          <aside className="lg:col-span-2 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/50 p-2.5 sm:p-3 flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-y-auto lg:max-h-[680px]">
            <p className="hidden lg:block px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-slate-400">
              Categories
            </p>
            {categoryTabs.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`shrink-0 lg:w-full text-left px-3 py-1.5 sm:py-2 rounded-xl text-xs font-bold transition ${selectedCategory === cat
                  ? 'bg-amber-400 text-black shadow-sm'
                  : 'bg-white lg:bg-transparent border border-slate-200 lg:border-0 text-slate-700 hover:bg-slate-200/70'
                  }`}
              >
                {cat}
              </button>
            ))}
          </aside>
        )}

        {/* Center: Menu & Customer Bar OR Settle Panel */}
        <section className={`${step === 'build' ? 'lg:col-span-6' : 'lg:col-span-7'} p-3 sm:p-4 lg:border-r border-slate-200 lg:max-h-[680px] lg:overflow-y-auto ${step === 'build' && mobilePane === 'cart' ? 'hidden lg:block' : 'block'}`}>
          {step === 'build' ? (
            <>
              {brandTabs.length > 1 && (
                <div className="flex items-center gap-1.5 flex-wrap mb-3" data-testid="webpos-brand-tabs">
                  {brandTabs.map((brand) => (
                    <button
                      key={brand.id}
                      type="button"
                      onClick={() => {
                        setSelectedBrand(brand.id);
                        setSelectedCategory('All');
                      }}
                      className={`px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${selectedBrand === brand.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                    >
                      {brand.name} <span className="opacity-70 text-[10px] ml-0.5">({brand.count})</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Search + Customer Picker */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search dishes, drinks, combos..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-400/25"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCustomerMode(customerMode === 'lookup' ? 'guest' : 'lookup')}
                    className="flex-1 flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800"
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <User className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      <span className="truncate">{customerName || 'Guest Customer'}</span>
                    </span>
                    <span className="text-[10px] text-amber-700 uppercase">Change</span>
                  </button>
                </div>
              </div>

              {customerMode === 'lookup' && (
                <div className="mb-4 p-3 rounded-xl border border-amber-200 bg-amber-50/40 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => {
                        setCustomerName(e.target.value);
                        setSelectedGuest(null);
                      }}
                      placeholder="Customer Name"
                      className="bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-900"
                    />
                    <input
                      type="text"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="Phone (e.g. 0712345678)"
                      className="bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <input
                    type="text"
                    value={guestSearch}
                    onChange={(e) => setGuestSearch(e.target.value)}
                    placeholder="Search saved guests by name or phone..."
                    className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-900"
                  />
                  {filteredGuests.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                      {filteredGuests.map((g) => {
                        const label = `${g.first_name || ''} ${g.last_name || ''}`.trim() || g.phone;
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => {
                              setSelectedGuest(g);
                              setCustomerName(label);
                              setCustomerPhone(g.phone || '');
                              if (g.delivery_address) setDeliveryAddress(g.delivery_address);
                              setCustomerMode('guest');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-amber-400 text-[11px] font-semibold text-slate-700"
                          >
                            {label} {g.phone ? `· ${g.phone}` : ''}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Delivery & packaging charges while building the order */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {diningMode === 'Delivery' && (
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Delivery Address (optional)</label>
                    <input
                      type="text"
                      value={deliveryAddress}
                      onChange={(e) => setDeliveryAddress(e.target.value)}
                      placeholder="Street, estate, landmark..."
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Delivery Fee ({CS})</label>
                  <input
                    type="number"
                    min="0"
                    disabled={diningMode !== 'Delivery'}
                    value={diningMode === 'Delivery' ? deliveryFee : 0}
                    onChange={(e) => setDeliveryFee(Math.max(0, Number(e.target.value || 0)))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 disabled:opacity-60"
                  />
                  {diningMode === 'Delivery' && (
                    <div className="mt-1.5 space-y-1">
                      <button
                        type="button"
                        disabled={glovoQuoteBusy}
                        onClick={handleCalculateGlovoFee}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        title="Price this delivery from the address via Glovo On-Demand (fee + VAT + ManiPOS margin)"
                      >
                        <Bike size={12} /> <Calculator size={12} /> {glovoQuoteBusy ? 'Calculating…' : 'Calculate with Glovo'}
                      </button>
                      {glovoBreakdown && (
                        <p className="text-[10px] font-bold text-emerald-700">
                          Glovo {CS} {Number(glovoBreakdown.glovoFee || 0).toLocaleString()} + VAT ({glovoBreakdown.vatPercent ?? 16}%) {CS} {Number(glovoBreakdown.vatAmount || 0).toLocaleString()} + ManiPOS {CS} {Number(glovoBreakdown.markup ?? 50).toLocaleString()}
                        </p>
                      )}
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Packaging Fee ({CS})</label>
                  <input
                    type="number"
                    min="0"
                    value={packagingFee}
                    onChange={(e) => setPackagingFee(Math.max(0, Number(e.target.value || 0)))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              {/* Promo */}
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Promo / Discount Code</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value)}
                    placeholder="Enter code..."
                    className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 uppercase"
                  />
                  <button
                    type="button"
                    onClick={handleApplyPromo}
                    className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800"
                  >
                    Apply
                  </button>
                </div>
                {promoError && <p className="text-xs text-rose-600 mt-1">{promoError}</p>}
                {appliedDiscount && (
                  <p className="text-xs text-amber-700 font-bold mt-1">
                    Applied {appliedDiscount.code}: -{CS} {promoDiscountAmount.toLocaleString()}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDiscountModalOpen(true)}
                  className="w-full py-2 rounded-xl border border-amber-300 bg-amber-50 text-amber-800 text-xs font-bold hover:bg-amber-100 flex items-center justify-center gap-1.5"
                >
                  <Tag className="w-3.5 h-3.5" />
                  Discount
                </button>
                <button
                  type="button"
                  onClick={() => setChargesModalOpen(true)}
                  className="w-full py-2 rounded-xl border border-sky-300 bg-sky-50 text-sky-800 text-xs font-bold hover:bg-sky-100 flex items-center justify-center gap-1.5"
                >
                  <Truck className="w-3.5 h-3.5" />
                  Delivery & Pack
                </button>
              </div>

              {/* Manual Order Discount (% Percentage or KES Amount) */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5" data-testid="webpos-manual-discount">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-bold uppercase text-slate-600 flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-amber-700" />
                    Order Discount
                  </label>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setManualDiscountType('percent');
                        setManualDiscountValue('');
                      }}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer transition ${manualDiscountType === 'percent'
                        ? 'bg-amber-400 text-black'
                        : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                      % Percentage
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setManualDiscountType('amount');
                        setManualDiscountValue('');
                      }}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer transition ${manualDiscountType === 'amount'
                        ? 'bg-amber-400 text-black'
                        : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                      {CS} Amount
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(manualDiscountType === 'percent' ? [5, 10, 15, 20, 50] : [100, 200, 500, 1000]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setManualDiscountValue(String(preset))}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition ${Number(manualDiscountValue) === preset
                        ? 'bg-amber-400 text-black border-amber-400'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50'
                        }`}
                    >
                      {manualDiscountType === 'percent' ? `${preset}%` : `${CS} ${preset}`}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="relative">
                    <input
                      type="number"
                      min="0"
                      max={manualDiscountType === 'percent' ? '100' : String(subtotal)}
                      value={manualDiscountValue}
                      onChange={(e) => setManualDiscountValue(e.target.value)}
                      placeholder={manualDiscountType === 'percent' ? 'Discount % (0–100)' : `Discount amount (${CS})`}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 pr-12"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-black text-slate-400">
                      {manualDiscountType === 'percent' ? '%' : CS}
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={manualDiscountReason}
                      onChange={(e) => setManualDiscountReason(e.target.value)}
                      placeholder="Reason (optional, e.g. VIP)"
                      className="flex-1 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                    />
                    {(manualDiscountValue || manualDiscountReason) && (
                      <button
                        type="button"
                        onClick={() => {
                          setManualDiscountValue('');
                          setManualDiscountReason('');
                        }}
                        className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-rose-50 text-rose-600 text-xs font-bold cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {manualDiscountAmount > 0 && (
                  <p className="text-xs text-amber-700 font-bold">
                    Discount applied: -{CS} {manualDiscountAmount.toLocaleString()}
                    {manualDiscountType === 'percent' ? ` (${manualDiscountValue}%)` : ''}
                  </p>
                )}
              </div>


              {loading ? (
                <div className="py-16 flex items-center justify-center text-slate-400 text-sm gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Loading catalog...
                </div>
              ) : (
                <div className="space-y-5">
                  {filteredCombos.length > 0 && (
                    <div>
                      <h4 className="text-xs font-black uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">
                        <Gift className="w-3.5 h-3.5 text-amber-500" /> Combos
                      </h4>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                        {filteredCombos.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => addComboToCart(c)}
                            className="text-left p-3 rounded-xl border border-amber-200 bg-amber-50/40 hover:border-amber-400 transition"
                          >
                            <p className="text-xs font-bold text-slate-900 truncate">{c.name}</p>
                            <p className="text-[11px] font-black text-amber-700 mt-1">
                              {CS} {Number(c.price || 0).toLocaleString()}
                            </p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {filteredItems.map((item) => {
                      const effPrice = resolveBrandItemPrice(item, selectedBrand, resolveEffectivePrice);
                      const hasSpecial = effPrice !== Number(item.price || 0);
                      const itemLinkedMods = getLinkedModifierGroupsForItem(item, modifierGroups);
                      const hasCustoms =
                        (item.variations?.length || 0) > 0 ||
                        (item.additions?.length || 0) > 0 ||
                        itemLinkedMods.length > 0;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => openCustomize(item)}
                          className="text-left rounded-xl border border-slate-200 hover:border-amber-400 hover:shadow-sm bg-white p-2.5 flex flex-col justify-between transition group"
                        >
                          <div>
                            {item.image_url ? (
                              <img
                                src={item.image_url}
                                alt={item.name}
                                className="w-full h-24 object-cover rounded-lg mb-2 bg-slate-100"
                              />
                            ) : (
                              <div className="w-full h-16 rounded-lg mb-2 bg-slate-100 flex items-center justify-center text-slate-400 text-[11px] font-bold">
                                {(item.category || 'ITEM').slice(0, 14)}
                              </div>
                            )}
                            <p className="text-xs font-bold text-slate-900 line-clamp-2 group-hover:text-slate-900">
                              {item.name}
                            </p>
                          </div>
                          <div className="mt-2 flex items-center justify-between gap-1">
                            <div>
                              <span className="text-xs font-black text-amber-700">
                                {CS} {effPrice.toLocaleString()}
                              </span>
                              {hasSpecial && (
                                <span className="ml-1 text-[10px] line-through text-slate-400">
                                  {Number(item.price).toLocaleString()}
                                </span>
                              )}
                            </div>
                            {hasCustoms && (
                              <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                Options
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                    {filteredItems.length === 0 && filteredCombos.length === 0 && (
                      <div className="col-span-full py-12 text-center text-slate-400 text-xs">
                        No catalog items match "{search || selectedCategory}".
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            /* SETTLE STEP */
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-slate-900">1. Order Channel & Fulfillment</h3>
                {!initialOrder && (
                  <button
                    type="button"
                    onClick={() => setStep('build')}
                    className="text-xs font-bold text-amber-700 hover:underline"
                  >
                    Edit Items
                  </button>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1.5">Order Channel</label>
                <div className="flex flex-wrap gap-1.5">
                  {SALES_CHANNELS.map((ch) => {
                    const active = salesChannel === ch;
                    return (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => handleSelectChannel(ch)}
                        className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${active
                          ? 'bg-amber-400 text-black border-amber-400 shadow-xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                      >
                        {ch}
                      </button>
                    );
                  })}
                </div>
                {['Glovo', 'Ubereats', 'Bolt Food', 'Whatsapp'].includes(salesChannel) && cart.some((c) => !c.isExisting) && (
                  <div className="mt-2.5 p-2.5 rounded-xl bg-amber-50/70 border border-amber-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] font-bold text-amber-900">
                      {salesChannel} Price Markup
                      <span className="block font-normal text-amber-700">Apply % to all items or tap +Markup on individual items in Cart</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[15, 20, 30, 50].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => {
                            setBulkMarkupPct(String(pct));
                            setCart((prev) => applyBulkMarkupToCartItems(prev, pct));
                          }}
                          className="px-2 py-1 rounded-lg bg-white hover:bg-amber-100 border border-amber-300 text-[11px] font-bold text-amber-900 cursor-pointer"
                        >
                          +{pct}%
                        </button>
                      ))}
                      <input
                        type="number"
                        min="0"
                        value={bulkMarkupPct}
                        onChange={(e) => setBulkMarkupPct(e.target.value)}
                        placeholder="% "
                        className="w-14 bg-white border border-amber-300 rounded-lg px-2 py-1 text-xs font-bold text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setCart((prev) => applyBulkMarkupToCartItems(prev, Number(bulkMarkupPct) || 0))}
                        className="px-2.5 py-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-bold cursor-pointer"
                      >
                        Apply %
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setBulkMarkupPct('');
                          setCart((prev) => applyBulkMarkupToCartItems(prev, 0));
                        }}
                        className="px-2 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-600 cursor-pointer"
                      >
                        Reset Base
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1.5">Fulfillment Type</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'Dine In', icon: UtensilsCrossed },
                    { id: 'Pickup', icon: Store },
                    { id: 'Delivery', icon: Truck },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    const active = diningMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setDiningMode(opt.id)}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition ${active
                          ? 'bg-amber-400 text-black border-amber-400'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        {opt.id}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Customer Name</label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Phone</label>
                  <input
                    type="text"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="07..."
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              {diningMode === 'Dine In' && (
                <div className="space-y-2">
                  <label className="block text-[11px] font-bold uppercase text-slate-500">Table Number / Name</label>
                  {floorTables.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {floorTables.map((tbl) => {
                        const tLabel = String(tbl.table_number || tbl.name || '').trim();
                        if (!tLabel) return null;
                        const active = tableNumber.trim().toLowerCase() === tLabel.toLowerCase();
                        return (
                          <button
                            key={tbl.id || tLabel}
                            type="button"
                            onClick={() => setTableNumber(tLabel)}
                            className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition ${active
                              ? 'bg-amber-400 text-black border-amber-400'
                              : tbl.status === 'occupied'
                                ? 'bg-amber-50 text-amber-800 border-amber-200 hover:border-amber-400'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-amber-400'
                              }`}
                          >
                            {tLabel}
                            {tbl.seats ? ` (${tbl.seats})` : ''}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <input
                    type="text"
                    value={tableNumber}
                    onChange={(e) => setTableNumber(e.target.value)}
                    placeholder="e.g. T4 or Terrace 2"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              )}

              {/* Separated Payment Methods */}
              <div>
                <h3 className="text-sm font-black text-slate-900 mb-2">2. Select Payment Method</h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {availableTenders.map((tender) => {
                    const Icon = tender.icon;
                    const active = paymentTender === tender.id;
                    return (
                      <button
                        key={tender.id}
                        type="button"
                        onClick={() => setPaymentTender(tender.id)}
                        className={`p-2.5 rounded-xl border text-left text-xs font-bold flex items-center gap-2 transition cursor-pointer ${active
                          ? 'bg-amber-50 border-amber-400 text-slate-950 ring-1 ring-amber-400'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{tender.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {(paymentTender === 'Mpesa Paybill' ||
                paymentTender === 'Card' ||
                paymentTender === 'Paid to App') && (
                  <div className="space-y-2">
                    <label className="block text-[11px] font-bold uppercase text-slate-500">
                      Transaction / Receipt Reference (optional)
                    </label>
                    <input
                      type="text"
                      value={paymentReference}
                      onChange={(e) => setPaymentReference(e.target.value)}
                      placeholder="e.g. UCD8K92LM0"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 font-mono uppercase"
                    />
                    {paymentTender === 'Mpesa Paybill' &&
                      import.meta.env.VITE_MPESA_ENABLED !== 'false' && (
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                          <input
                            type="checkbox"
                            checked={sendStk}
                            onChange={(e) => setSendStk(e.target.checked)}
                            className="rounded border-slate-300 text-amber-700"
                          />
                          Send M-Pesa STK Push to customer phone on Place Order
                        </label>
                      )}
                  </div>
                )}

              {paymentTender === 'Split Payment' && (
                <div className="space-y-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setSplitMode('guests')}
                      className={`px-2.5 py-2 rounded-xl border text-left transition cursor-pointer ${splitMode === 'guests'
                        ? 'bg-amber-50 border-amber-400 text-slate-950 ring-1 ring-amber-400'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                    >
                      <span className="block text-[11px] font-black">Between Guests</span>
                      <span className="block text-[10px] font-semibold text-slate-500">One receipt per person</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSplitMode('tender')}
                      className={`px-2.5 py-2 rounded-xl border text-left transition cursor-pointer ${splitMode === 'tender'
                        ? 'bg-amber-50 border-amber-400 text-slate-950 ring-1 ring-amber-400'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                    >
                      <span className="block text-[11px] font-black">By Payment Method</span>
                      <span className="block text-[10px] font-semibold text-slate-500">Cash/card + I&amp;M Paybill</span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <label className="block text-[11px] font-bold uppercase text-slate-500">
                      {splitMode === 'guests' ? `Guests (${splitGuests.length}) — ${CS}` : `Split Breakdown (${CS})`}
                    </label>
                    {(() => {
                      const entered = splitMode === 'guests' ? guestSplitEntered : tenderSplitEntered;
                      const diff = Math.round((grandTotal - entered) * 100) / 100;
                      if (entered <= 0) return null;
                      return (
                        <span
                          className={`text-[11px] font-bold ${Math.abs(diff) <= 0.5 ? 'text-emerald-700' : diff > 0 ? 'text-amber-700' : 'text-rose-600'
                            }`}
                        >
                          {Math.abs(diff) <= 0.5
                            ? 'Matched exact total'
                            : diff > 0
                              ? `Remaining: ${CS} ${diff.toLocaleString()}`
                              : `Over by: ${CS} ${Math.abs(diff).toLocaleString()}`}
                        </span>
                      );
                    })()}
                  </div>

                  {splitMode === 'guests' ? (
                    <div className="space-y-2">
                      {splitGuests.map((guest, index) => (
                        <div key={index} className="p-2 rounded-lg bg-white border border-slate-200 space-y-1.5">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={guest.name}
                              onChange={(e) => updateGuest(index, { name: e.target.value })}
                              placeholder={`Guest ${index + 1}`}
                              className="w-24 shrink-0 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-[11px] font-bold text-slate-900"
                            />
                            <input
                              type="number"
                              min="0"
                              value={guest.amount}
                              onChange={(e) => updateGuest(index, { amount: e.target.value })}
                              placeholder="0"
                              className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-black text-slate-900"
                            />
                            <select
                              value={guest.method}
                              onChange={(e) => updateGuest(index, {
                                method: e.target.value,
                                reference: isPaybillMethod(e.target.value) ? guest.reference : '',
                              })}
                              className="w-28 shrink-0 bg-slate-50 border border-slate-200 rounded-lg px-1.5 py-1.5 text-[11px] font-bold text-slate-900"
                            >
                              {GUEST_SPLIT_METHODS.map((m) => (
                                <option key={m.id} value={m.id}>{m.label}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => removeGuest(index)}
                              disabled={splitGuests.length <= 2}
                              title="Remove guest"
                              className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-30 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          {isPaybillMethod(guest.method) && (
                            <input
                              type="text"
                              value={guest.reference}
                              onChange={(e) => updateGuest(index, { reference: e.target.value })}
                              placeholder="I&M Paybill reference (e.g. ABC123)"
                              className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-[11px] font-mono uppercase text-slate-900"
                            />
                          )}
                        </div>
                      ))}

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={splitGuestsEqually}
                          className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[11px] font-bold text-amber-800 cursor-pointer"
                        >
                          Split equally
                        </button>
                        <button
                          type="button"
                          onClick={addGuest}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer"
                        >
                          + Add guest
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowGuestItems((v) => !v)}
                          className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${showGuestItems
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                        >
                          {showGuestItems ? 'Hide items' : 'Assign items'}
                        </button>
                        {guestItemShares && (
                          <button
                            type="button"
                            onClick={applyGuestItemShares}
                            className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-bold text-emerald-800 cursor-pointer"
                          >
                            Use item totals
                          </button>
                        )}
                      </div>

                      {showGuestItems && (
                        <div className="space-y-1.5 p-2 rounded-lg bg-white border border-slate-200 max-h-60 overflow-auto">
                          <p className="text-[10px] font-bold uppercase text-slate-500">
                            Tap who had each item · untagged = shared
                          </p>
                          {cart.length === 0 ? (
                            <p className="text-[11px] text-slate-500">Add items to the cart first.</p>
                          ) : (
                            cart.map((line) => {
                              const key = cartLineKey(line);
                              const owner = guestItemMap[key];
                              const chipClass = (active) => `px-1.5 py-0.5 rounded-md border text-[10px] font-bold cursor-pointer ${active
                                ? 'border-slate-900 bg-slate-900 text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                                }`;
                              return (
                                <div key={key} className="flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="text-[11px] font-bold text-slate-800 truncate">
                                      {line.title} ×{Number(line.quantity || 1)}
                                    </p>
                                    <p className="text-[10px] text-slate-500">
                                      {CS} {(Number(line.unitPrice || 0) * Number(line.quantity || 1)).toLocaleString()}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => setGuestItemMap((prev) => ({ ...prev, [key]: null }))}
                                      className={chipClass(owner == null)}
                                    >
                                      Shared
                                    </button>
                                    {splitGuests.map((g, gi) => (
                                      <button
                                        type="button"
                                        key={gi}
                                        onClick={() => setGuestItemMap((prev) => ({ ...prev, [key]: gi }))}
                                        className={chipClass(owner === gi)}
                                      >
                                        G{gi + 1}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}

                      <input
                        type="text"
                        value={splitBreakdown}
                        onChange={(e) => setSplitBreakdown(e.target.value)}
                        placeholder="Optional notes (e.g. who had what)"
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                      />
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <span className="block text-[10px] font-bold text-slate-500 mb-1">Cash</span>
                          <input
                            type="number"
                            min="0"
                            value={splitCash}
                            onChange={(e) => setSplitCash(e.target.value)}
                            placeholder="0"
                            className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-900"
                          />
                        </div>
                        <div>
                          <span className="block text-[10px] font-bold text-slate-500 mb-1">I&amp;M Paybill</span>
                          <input
                            type="number"
                            min="0"
                            value={splitMpesa}
                            onChange={(e) => setSplitMpesa(e.target.value)}
                            placeholder="0"
                            className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-900"
                          />
                        </div>
                        <div>
                          <span className="block text-[10px] font-bold text-slate-500 mb-1">Card</span>
                          <input
                            type="number"
                            min="0"
                            value={splitCard}
                            onChange={(e) => setSplitCard(e.target.value)}
                            placeholder="0"
                            className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-900"
                          />
                        </div>
                      </div>
                      {Number(splitMpesa || 0) > 0 && (
                        <input
                          type="text"
                          value={splitImRef}
                          onChange={(e) => setSplitImRef(e.target.value)}
                          placeholder="I&M Paybill reference (e.g. ABC123)"
                          className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono uppercase text-slate-900"
                        />
                      )}
                      <input
                        type="text"
                        value={splitBreakdown}
                        onChange={(e) => setSplitBreakdown(e.target.value)}
                        placeholder="Optional notes"
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right: Cart & Actions */}
        <aside className={`${step === 'build' ? 'lg:col-span-4' : 'lg:col-span-5'} p-3.5 sm:p-4 bg-slate-50/40 flex-col justify-between ${step === 'build' && mobilePane === 'catalog' ? 'hidden lg:flex' : 'flex'}`}>
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {step === 'build' && (
                  <button
                    type="button"
                    onClick={() => setMobilePane('catalog')}
                    className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer"
                  >
                    <ArrowLeft className="w-3 h-3" /> Menu
                  </button>
                )}
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                  <ShoppingBag className="w-4 h-4 text-amber-700" />
                  Order Cart ({cart.reduce((s, c) => s + Number(c.quantity || 1), 0)})
                </h3>
              </div>
              {cart.length > 0 && !initialOrder && (
                <button
                  type="button"
                  onClick={() => {
                    setCart([]);
                    setStep('build');
                  }}
                  className="text-xs font-bold text-rose-600 hover:underline flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Clear
                </button>
              )}
            </div>

            <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
              {cart.length === 0 ? (
                <div className="py-14 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl bg-white">
                  Click menu items on the left to build the order.
                </div>
              ) : (
                cart.map((item) => {
                  const baseUnit = Number(item.baseUnitPrice ?? item.unitPrice ?? 0);
                  const unitDiff = Number(item.unitPrice || 0) - baseUnit;
                  const isEditingPrice = editingMarkupKey === item.key;
                  return (
                    <div key={item.key} className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-slate-900 truncate">{item.title}</p>
                          {item.summary && (
                            <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{item.summary}</p>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            <span className="text-[11px] font-bold text-amber-700">
                              {CS} {(item.unitPrice * item.quantity).toLocaleString()}
                            </span>
                            {item.quantity > 1 && (
                              <span className="text-[10px] text-slate-400">
                                ({item.quantity} × {CS} {Number(item.unitPrice || 0).toLocaleString()})
                              </span>
                            )}
                            {unitDiff !== 0 && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800">
                                Base {baseUnit.toLocaleString()} ({unitDiff > 0 ? `+${unitDiff.toLocaleString()}` : unitDiff.toLocaleString()})
                              </span>
                            )}
                            {!item.isExisting && (
                              <button
                                type="button"
                                onClick={() => setEditingMarkupKey(isEditingPrice ? null : item.key)}
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded border cursor-pointer transition ${isEditingPrice
                                  ? 'bg-amber-700 text-white border-amber-700'
                                  : 'bg-slate-50 hover:bg-amber-50 text-slate-600 hover:text-amber-800 border-slate-200'
                                  }`}
                              >
                                {isEditingPrice ? 'Done' : '+ Markup'}
                              </button>
                            )}
                          </div>
                        </div>
                        {!item.isExisting && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setCart((prev) =>
                                  prev
                                    .map((c) => (c.key === item.key ? { ...c, quantity: c.quantity - 1 } : c))
                                    .filter((c) => c.quantity > 0)
                                )
                              }
                              className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="w-5 text-center text-xs font-black text-slate-900">{item.quantity}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setCart((prev) =>
                                  prev.map((c) => (c.key === item.key ? { ...c, quantity: c.quantity + 1 } : c))
                                )
                              }
                              className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>

                      {isEditingPrice && !item.isExisting && (
                        <div className="pt-2 border-t border-slate-100 space-y-2 bg-amber-50/40 -mx-2.5 -mb-2.5 p-2.5 rounded-b-xl">
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
                                Unit Price ({CS})
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="10"
                                value={item.unitPrice}
                                onChange={(e) => updateCartItemUnitPrice(item.key, e.target.value)}
                                className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-900"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold uppercase text-slate-500 mb-0.5">
                                + Markup ({CS})
                              </label>
                              <input
                                type="number"
                                step="10"
                                value={unitDiff}
                                onChange={(e) =>
                                  updateCartItemUnitPrice(item.key, applyFlatMarkupToPrice(baseUnit, e.target.value))
                                }
                                className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-900"
                              />
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            {[15, 20, 30, 50].map((pct) => (
                              <button
                                key={pct}
                                type="button"
                                onClick={() => updateCartItemUnitPrice(item.key, applyPercentMarkupToPrice(baseUnit, pct))}
                                className="px-2 py-0.5 rounded bg-white hover:bg-amber-100 border border-slate-200 text-[10px] font-bold text-slate-700 cursor-pointer"
                              >
                                +{pct}%
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => updateCartItemUnitPrice(item.key, baseUnit)}
                              className="px-2 py-0.5 rounded bg-white hover:bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600 cursor-pointer"
                            >
                              Reset ({CS} {baseUnit.toLocaleString()})
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {!initialOrder && (() => {
              const todayStr = getLocalDateString();
              const yesterdayStr = getRelativeLocalDateString(-1);
              const isPastMidnightHours = new Date().getHours() < 6;
              const isBackdated = orderDate !== todayStr;
              return (
                <div className={`p-2.5 rounded-xl border space-y-1.5 ${isBackdated ? 'bg-amber-50/70 border-amber-300' : 'bg-white border-slate-200'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-bold uppercase text-slate-600">
                      Order Date
                    </label>
                    {isBackdated ? (
                      <span className="text-[10px] font-bold text-amber-800">
                        Backdated · {orderDate} (23:59)
                      </span>
                    ) : isPastMidnightHours ? (
                      <span className="text-[10px] font-bold text-amber-700">
                        Past midnight · switch to Yesterday if needed
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setOrderDate(todayStr)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition ${orderDate === todayStr
                        ? 'bg-amber-400 text-black border-amber-400'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrderDate(yesterdayStr)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer transition ${orderDate === yesterdayStr
                        ? 'bg-amber-700 text-white border-amber-700'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-amber-50'
                        }`}
                    >
                      Yesterday
                    </button>
                    <input
                      type="date"
                      aria-label="Order Date"
                      max={todayStr}
                      value={orderDate}
                      onChange={(e) => setOrderDate(e.target.value || todayStr)}
                      className="flex-1 min-w-[125px] bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-[11px] font-bold text-slate-800"
                    />
                  </div>
                </div>
              );
            })()}

            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                Order Instructions
              </label>
              <textarea
                rows={2}
                value={orderInstructions}
                onChange={(e) => setOrderInstructions(e.target.value)}
                placeholder="Kitchen notes, cutlery, allergies..."
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-400/25"
              />
            </div>

            {/* Quick Inline Discount */}
            <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-black uppercase text-amber-900">Quick Discount</span>
                <div className="inline-flex rounded-lg border border-amber-300 bg-white p-0.5">
                  <button
                    type="button"
                    onClick={() => setManualDiscountType('amount')}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-black cursor-pointer transition ${
                      manualDiscountType === 'amount' ? 'bg-amber-400 text-black' : 'text-slate-600'
                    }`}
                  >
                    {CS}
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualDiscountType('percent')}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-black cursor-pointer transition ${
                      manualDiscountType === 'percent' ? 'bg-amber-400 text-black' : 'text-slate-600'
                    }`}
                  >
                    %
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min="0"
                  max={manualDiscountType === 'percent' ? '100' : String(subtotal)}
                  step="any"
                  value={manualDiscountValue}
                  onChange={(e) => setManualDiscountValue(e.target.value)}
                  placeholder={manualDiscountType === 'percent' ? 'Discount % (e.g. 20)' : 'Discount amount (e.g. 1290)'}
                  className="flex-1 bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                />
                {(manualDiscountValue || manualDiscountReason) && (
                  <button
                    type="button"
                    onClick={() => { setManualDiscountValue(''); setManualDiscountReason(''); }}
                    className="px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-500 hover:text-rose-600 text-xs font-bold cursor-pointer"
                    title="Clear discount"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1">
                {(manualDiscountType === 'percent' ? [10, 15, 20, 50] : [100, 200, 500, 1000]).map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setManualDiscountValue(String(preset))}
                    className={`px-2 py-0.5 rounded-md border text-[10px] font-bold cursor-pointer transition ${
                      Number(manualDiscountValue) === preset
                        ? 'bg-amber-400 text-black border-amber-500'
                        : 'bg-white text-slate-700 border-amber-200 hover:border-amber-400'
                    }`}
                  >
                    {manualDiscountType === 'percent' ? `${preset}%` : `${CS} ${preset}`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="pt-4 mt-4 border-t border-slate-200 space-y-3">
            <button
              type="button"
              onClick={() => setChargesModalOpen(true)}
              className="w-full py-2 rounded-xl border border-sky-300 bg-sky-50 text-sky-800 text-xs font-bold hover:bg-sky-100 flex items-center justify-center gap-1.5"
            >
              <Truck className="w-3.5 h-3.5" />
              Edit Delivery, Packaging & Discount
            </button>
            <div className="space-y-1 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-bold">{CS} {subtotal.toLocaleString()}</span>
              </div>
              {discountAmount > 0 && (
                <div className="flex justify-between text-amber-700">
                  <span>Discount</span>
                  <span className="font-bold">-{CS} {discountAmount.toLocaleString()}</span>
                </div>
              )}
              {appliedDeliveryFee > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Delivery Fee</span>
                  <span className="font-bold">{CS} {appliedDeliveryFee.toLocaleString()}</span>
                </div>
              )}
              {Number(packagingFee || 0) > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Packaging Fee</span>
                  <span className="font-bold">{CS} {Number(packagingFee || 0).toLocaleString()}</span>
                </div>
              )}
              {chargesComputation.lines.map((chg, idx) => (
                <div key={chg.charge_id || idx} className="flex justify-between text-slate-600">
                  <span>
                    {chg.title}
                    {chg.is_percentage_charge ? ` (${chg.charge_percent}%)` : ''}
                  </span>
                  <span className="font-bold">{CS} {Number(chg.amount || 0).toLocaleString()}</span>
                </div>
              ))}
              <div className="flex justify-between text-base font-black text-slate-900 pt-1.5 border-t border-slate-200">
                <span>Total</span>
                <span>{CS} {grandTotal.toLocaleString()}</span>
              </div>
            </div>

            {errorMsg && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                {errorMsg}
              </div>
            )}

            {step === 'build' ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={submitting || cart.length === 0}
                  onClick={() => handleSubmitOrder({ saveAsOpen: true })}
                  className="py-2.5 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-slate-800 disabled:opacity-50"
                >
                  Save Order (Open)
                </button>
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={() => { setStep('settle'); setMobilePane('cart'); }}
                  className="py-2.5 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-bold disabled:opacity-50"
                >
                  Continue to Settle →
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={submitting || cart.length === 0}
                  onClick={() => handleSubmitOrder({ saveAsOpen: false })}
                  className="w-full py-3 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-sm font-black flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {initialOrder ? `Settle Tab · ${CS} ${grandTotal.toLocaleString()}` : `Place Order · ${CS} ${grandTotal.toLocaleString()}`}
                </button>
                <button
                  type="button"
                  disabled={submitting || cart.length === 0}
                  onClick={() => handleSubmitOrder({ saveAsOpen: true })}
                  className="w-full py-2 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 disabled:opacity-50"
                >
                  Keep Open (Pay Later)
                </button>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* MOBILE / TABLET STICKY CART TRIGGER BAR (< lg) */}
      {step === 'build' && mobilePane === 'catalog' && (
        <div className="lg:hidden sticky bottom-0 inset-x-0 px-3.5 py-2.5 bg-white border-t border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-slate-500">
              {cart.reduce((s, c) => s + Number(c.quantity || 1), 0)} item(s) in cart
            </p>
            <p className="text-sm font-black text-slate-900 truncate">{CS} {grandTotal.toLocaleString()}</p>
          </div>
          <button
            type="button"
            onClick={() => setMobilePane('cart')}
            className="px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black flex items-center gap-1.5 shadow-sm cursor-pointer shrink-0"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>{cart.length > 0 ? 'View Cart & Pay →' : 'Open Cart'}</span>
          </button>
        </div>
      )}

      {/* Item Customization Modal */}
      {customizingItem && (
        <div className="fixed inset-0 z-[120] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h4 className="text-base font-black text-slate-900">{customizingItem.item.name}</h4>
                <p className="text-xs text-slate-500">Customize variations, modifiers & additions</p>
              </div>
              <button
                type="button"
                onClick={() => setCustomizingItem(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 flex-1">
              {customizingItem.variations.length > 0 && (
                <div>
                  <p className="text-xs font-black uppercase tracking-wider text-slate-600 mb-2">
                    Select Size / Variation
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {customizingItem.variations.map((v) => {
                      const active = selectedVariation?.name === v.name;
                      return (
                        <button
                          key={v.name}
                          type="button"
                          onClick={() => setSelectedVariation(v)}
                          className={`p-2.5 rounded-xl border text-left text-xs font-bold ${active
                            ? 'border-amber-400 bg-amber-50 text-slate-950'
                            : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                        >
                          <div>{v.name}</div>
                          <div className="text-[11px] text-amber-700">{CS} {Number(v.price || 0).toLocaleString()}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {customizingItem.linkedGroups.map((g) => {
                const picks = modSelections[g.id] || {};
                const availableOpts = (g.options || []).filter(
                  (opt) => opt && opt.is_available !== false && String(opt.name || opt.label || '').trim() !== ''
                );
                return (
                  <div key={g.id} data-mod-group-id={g.id} className="space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-black uppercase tracking-wider text-slate-700">{g.name}</p>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                        {`Optional · Max ${g.max_selected || 1}`}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {availableOpts.map((opt) => {
                        const optName = opt.name || opt.label || '';
                        const qty = Number(picks[optName] || 0);
                        return (
                          <div
                            key={optName}
                            onClick={() => {
                              if (!g.allow_multiple) {
                                toggleModOption(g, optName);
                              } else if (qty === 0) {
                                toggleModOption(g, optName, 1);
                              }
                            }}
                            className={`p-2.5 rounded-xl border flex items-center justify-between text-xs cursor-pointer ${qty > 0
                              ? 'border-amber-400 bg-amber-50/50'
                              : 'border-slate-200 hover:bg-slate-50'
                              }`}
                          >
                            <div>
                              <span className="font-bold text-slate-900">{optName}</span>
                              {Number(opt.price || 0) > 0 && (
                                <span className="ml-2 text-amber-700 font-semibold">
                                  +{CS} {Number(opt.price).toLocaleString()}
                                </span>
                              )}
                            </div>
                            {g.allow_multiple ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleModOption(g, optName, -1);
                                  }}
                                  className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="w-4 text-center font-black">{qty}</span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleModOption(g, optName, 1);
                                  }}
                                  className="w-6 h-6 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <input type="checkbox" readOnly checked={qty > 0} className="rounded text-amber-700" />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {customizingItem.additions.length > 0 && (
                <div>
                  <p className="text-xs font-black uppercase tracking-wider text-slate-600 mb-2">
                    Additions / Extras
                  </p>
                  <div className="space-y-1.5">
                    {customizingItem.additions.map((add) => {
                      const checked = selectedAdditions.includes(add.name);
                      return (
                        <label
                          key={add.name}
                          className={`p-2.5 rounded-xl border flex items-center justify-between text-xs cursor-pointer ${checked ? 'border-amber-400 bg-amber-50/50' : 'border-slate-200'
                            }`}
                        >
                          <span className="font-bold text-slate-900">
                            {add.name}{' '}
                            {Number(add.price || 0) > 0 && (
                              <span className="text-amber-700">+{CS} {Number(add.price).toLocaleString()}</span>
                            )}
                          </span>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedAdditions((prev) =>
                                checked ? prev.filter((x) => x !== add.name) : [...prev, add.name]
                              )
                            }
                            className="rounded text-amber-700"
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="p-3 rounded-xl bg-amber-50/50 border border-amber-200 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-bold uppercase text-amber-900">
                    Price Override / Platform Markup (Optional)
                  </label>
                  <span className="text-[11px] font-semibold text-slate-500">
                    Base: {CS} {modalUnitPrice.toLocaleString()}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={modalPriceOverride}
                    onChange={(e) => setModalPriceOverride(e.target.value)}
                    placeholder={`Charge ${CS} (e.g. ${modalUnitPrice})`}
                    className="flex-1 min-w-[140px] bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-900"
                  />
                  {[20, 30, 50].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setModalPriceOverride(String(applyPercentMarkupToPrice(modalUnitPrice, pct)))}
                      className="px-2 py-1.5 rounded-lg bg-white hover:bg-amber-100 border border-amber-200 text-[11px] font-bold text-amber-900 cursor-pointer"
                    >
                      +{pct}%
                    </button>
                  ))}
                  {modalPriceOverride !== '' && (
                    <button
                      type="button"
                      onClick={() => setModalPriceOverride('')}
                      className="px-2 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-600 cursor-pointer"
                    >
                      Base
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Special Note</label>
                <input
                  type="text"
                  value={itemNote}
                  onChange={(e) => setItemNote(e.target.value)}
                  placeholder="No onions, extra spicy..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900"
                />
              </div>
            </div>

            {modalError && (
              <div className="px-5 pt-2.5 bg-slate-50 border-t border-rose-200">
                <p className="text-xs font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl p-2.5">
                  {modalError}
                </p>
              </div>
            )}

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setItemQty((q) => Math.max(1, q - 1))}
                  className="w-8 h-8 rounded-lg border border-slate-200 bg-white flex items-center justify-center font-bold"
                >
                  -
                </button>
                <span className="w-6 text-center text-sm font-black">{itemQty}</span>
                <button
                  type="button"
                  onClick={() => setItemQty((q) => q + 1)}
                  className="w-8 h-8 rounded-lg border border-slate-200 bg-white flex items-center justify-center font-bold"
                >
                  +
                </button>
              </div>
              <button
                type="button"
                onClick={confirmCustomItem}
                className="flex-1 py-2.5 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black"
              >
                Add to Order · {CS} {(finalModalUnitPrice * itemQty).toLocaleString()}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Discount modal */}
      {discountModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                <Tag className="w-4 h-4 text-amber-700" /> Order Discount
              </h3>
              <button
                type="button"
                onClick={() => setDiscountModalOpen(false)}
                className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:bg-slate-50"
              >
                <X size={15} />
              </button>
            </div>

            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => { setManualDiscountType('percent'); setManualDiscountValue(''); }}
                className={`px-3 py-1.5 rounded-md text-xs font-bold ${manualDiscountType === 'percent' ? 'bg-amber-400 text-black' : 'text-slate-600'}`}
              >
                % Percentage
              </button>
              <button
                type="button"
                onClick={() => { setManualDiscountType('amount'); setManualDiscountValue(''); }}
                className={`px-3 py-1.5 rounded-md text-xs font-bold ${manualDiscountType === 'amount' ? 'bg-amber-400 text-black' : 'text-slate-600'}`}
              >
                {CS} Amount
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(manualDiscountType === 'percent' ? [5, 10, 15, 20, 50] : [100, 200, 500, 1000]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setManualDiscountValue(String(preset))}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${Number(manualDiscountValue) === preset ? 'bg-amber-400 text-black border-amber-400' : 'bg-white text-slate-700 border-slate-200'}`}
                >
                  {manualDiscountType === 'percent' ? `${preset}%` : `${CS} ${preset}`}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min="0"
                max={manualDiscountType === 'percent' ? '100' : String(subtotal)}
                value={manualDiscountValue}
                onChange={(e) => setManualDiscountValue(e.target.value)}
                placeholder={manualDiscountType === 'percent' ? 'Discount %' : `Amount (${CS})`}
                className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm font-bold text-slate-900"
              />
              <input
                type="text"
                value={manualDiscountReason}
                onChange={(e) => setManualDiscountReason(e.target.value)}
                placeholder="Reason (optional)"
                className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900"
              />
            </div>

            {manualDiscountAmount > 0 && (
              <p className="text-xs font-bold text-amber-700">
                Discount: -{CS} {manualDiscountAmount.toLocaleString()}
                {manualDiscountType === 'percent' ? ` (${manualDiscountValue}%)` : ''}
              </p>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => { setManualDiscountValue(''); setManualDiscountReason(''); }}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-50"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => setDiscountModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-black"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delivery & packaging modal */}
      {chargesModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-sky-700" /> Delivery & Packaging
              </h3>
              <button
                type="button"
                onClick={() => setChargesModalOpen(false)}
                className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:bg-slate-50"
              >
                <X size={15} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Delivery Fee ({CS})</label>
                <input
                  type="number"
                  min="0"
                  disabled={diningMode !== 'Delivery'}
                  placeholder="0"
                  value={diningMode === 'Delivery' ? (deliveryFee === 0 ? '' : deliveryFee) : ''}
                  onFocus={() => { if (Number(deliveryFee) === 0) setDeliveryFee(''); }}
                  onChange={(e) => setDeliveryFee(e.target.value === '' ? '' : Math.max(0, Number(e.target.value)))}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 disabled:opacity-60"
                />
                {diningMode === 'Delivery' && (
                  <div className="mt-1.5 space-y-1">
                    <button
                      type="button"
                      disabled={glovoQuoteBusy}
                      onClick={handleCalculateGlovoFee}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Bike size={12} /> <Calculator size={12} /> {glovoQuoteBusy ? 'Calculating…' : 'Calculate with Glovo'}
                    </button>
                    {glovoBreakdown && (
                      <p className="text-[10px] font-bold text-emerald-700">
                        Glovo {CS} {Number(glovoBreakdown.glovoFee || 0).toLocaleString()} + VAT ({glovoBreakdown.vatPercent ?? 16}%) {CS} {Number(glovoBreakdown.vatAmount || 0).toLocaleString()} + ManiPOS {CS} {Number(glovoBreakdown.markup ?? 50).toLocaleString()}
                      </p>
                    )}
                  </div>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">Packaging Fee ({CS})</label>
                <input
                  type="number"
                  min="0"
                  placeholder="0"
                  value={packagingFee === 0 ? '' : packagingFee}
                  onFocus={() => { if (Number(packagingFee) === 0) setPackagingFee(''); }}
                  onChange={(e) => setPackagingFee(e.target.value === '' ? '' : Math.max(0, Number(e.target.value)))}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900"
                />
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => { setDeliveryFee(''); setPackagingFee(''); }}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-50"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => setChargesModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-white text-xs font-black"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
