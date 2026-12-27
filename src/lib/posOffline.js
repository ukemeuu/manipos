import { supabase } from './supabase';

/**
 * Offline support for the restaurant POS.
 *  - POS catalog cache (menu, categories, modifiers, combos, tables, charges)
 *  - Durable offline order queue (create + settle/update) synced when online
 *  - Helpers used by WebPosView and connectivityService.
 */

const CATALOG_PREFIX = 'manipos_pos_catalog_v1_';
const QUEUE_PREFIX = 'manipos_pos_offline_queue_v1_';
let syncing = false;

export function isBrowserOffline() {
  try {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  } catch (_) {
    return false;
  }
}

function catalogKey(restaurantId) {
  return `${CATALOG_PREFIX}${restaurantId || 'shared'}`;
}

function queueKey(restaurantId) {
  return `${QUEUE_PREFIX}${restaurantId || 'shared'}`;
}

export function readPosCatalogCache(restaurantId) {
  try {
    const raw = localStorage.getItem(catalogKey(restaurantId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

export function writePosCatalogCache(restaurantId, data) {
  try {
    localStorage.setItem(catalogKey(restaurantId), JSON.stringify({
      savedAt: new Date().toISOString(),
      categories: data.categories || [],
      menuItems: data.menuItems || [],
      modifierGroups: data.modifierGroups || [],
      combos: data.combos || [],
      guests: data.guests || [],
      activeCharges: data.activeCharges || [],
      floorTables: data.floorTables || [],
      channelCommissions: data.channelCommissions || [],
    }));
  } catch (err) {
    console.warn('[POS offline] Could not cache catalog:', err?.message || err);
  }
}

export function getPosOfflineQueue(restaurantId) {
  try {
    const raw = localStorage.getItem(queueKey(restaurantId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

export function queuePosOfflineAction(restaurantId, action) {
  const queue = getPosOfflineQueue(restaurantId);
  const entry = {
    id: action.id || `offq_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    kind: action.kind === 'update' ? 'update' : 'create',
    orderId: action.orderId || null,
    localTicket: action.localTicket || null,
    payload: action.payload || {},
    items: Array.isArray(action.items) ? action.items : [],
    queued_at: new Date().toISOString(),
  };
  const next = [entry, ...queue];
  try {
    localStorage.setItem(queueKey(restaurantId), JSON.stringify(next));
  } catch (err) {
    console.error('[POS offline] Queue storage failed:', err);
  }
  try {
    window.dispatchEvent(new CustomEvent('manipos:pos-offline-queue', { detail: { restaurantId, count: next.length } }));
  } catch (_) {}
  return entry;
}

export function removePosOfflineAction(restaurantId, entryId) {
  const queue = getPosOfflineQueue(restaurantId).filter((entry) => entry.id !== entryId);
  try {
    localStorage.setItem(queueKey(restaurantId), JSON.stringify(queue));
  } catch (_) {}
  try {
    window.dispatchEvent(new CustomEvent('manipos:pos-offline-queue', { detail: { restaurantId, count: queue.length } }));
  } catch (_) {}
  return queue;
}

export function isLikelyNetworkError(err) {
  if (isBrowserOffline()) return true;
  const msg = String(err?.message || err || '').toLowerCase();
  const code = String(err?.code || '').toUpperCase();
  return (
    code === 'NETWORK_ERROR' ||
    code === 'FETCH_ERROR' ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('fetch failed') ||
    msg.includes('network connection') ||
    msg.includes('offline')
  );
}

function cleanOrderHeader(payload) {
  const header = { ...payload };
  // Local-only/transient keys
  delete header.items;
  delete header.localTicket;
  delete header.offline;
  delete header.__offline;
  return header;
}

function mapOfflineItem(item, orderId) {
  const row = {
    order_id: orderId,
    item_name: item.item_name || item.name || 'Item',
    quantity: Number(item.quantity ?? 1),
    price: Number(item.price ?? 0),
    instructions: item.instructions || null,
    status: item.status || 'Pending',
  };
  const optional = ['cost_price', 'cogs_percent', 'commission_percent', 'discount_amount', 'cogs_amount', 'commission_amount', 'menu_item_id'];
  for (const key of optional) {
    if (item[key] !== undefined && item[key] !== null) {
      row[key] = key === 'menu_item_id' ? item[key] : Number(item[key]) || 0;
    }
  }
  return row;
}

async function syncCreateEntry(entry, restaurantId) {
  const header = cleanOrderHeader(entry.payload);
  if (!header.restaurant_id) header.restaurant_id = restaurantId;
  if (!header.idempotency_key) header.idempotency_key = `offline-${entry.id}`;

  let serverOrderId = null;
  const { data: inserted, error: insertErr } = await supabase
    .from('pos_orders')
    .insert([header])
    .select('id')
    .single();

  if (insertErr) {
    if (insertErr.code === '23505' && header.idempotency_key) {
      const { data: existing } = await supabase
        .from('pos_orders')
        .select('id')
        .eq('idempotency_key', header.idempotency_key)
        .maybeSingle();
      if (existing?.id) serverOrderId = existing.id;
      else throw insertErr;
    } else {
      throw insertErr;
    }
  } else {
    serverOrderId = inserted?.id || null;
  }

  if (serverOrderId && Array.isArray(entry.items) && entry.items.length > 0) {
    const { data: existingItems } = await supabase
      .from('pos_order_items')
      .select('id')
      .eq('order_id', serverOrderId)
      .limit(1);
    if (!existingItems || existingItems.length === 0) {
      const rows = entry.items.map((it) => mapOfflineItem(it, serverOrderId));
      const { error: itemsErr } = await supabase.from('pos_order_items').insert(rows);
      if (itemsErr) throw itemsErr;
    }
  }
  return serverOrderId;
}

async function syncUpdateEntry(entry) {
  if (!entry.orderId) throw new Error('Missing order id for offline update');
  const patch = cleanOrderHeader(entry.payload);
  const { error } = await supabase.from('pos_orders').update(patch).eq('id', entry.orderId);
  if (error) throw error;
  return entry.orderId;
}

export async function syncPosOfflineQueue(restaurantId) {
  if (syncing) return { synced: 0, failed: 0, skipped: true };
  const queue = getPosOfflineQueue(restaurantId);
  if (!queue.length) return { synced: 0, failed: 0 };
  if (isBrowserOffline()) return { synced: 0, failed: 0, offline: true };

  syncing = true;
  let synced = 0;
  let failed = 0;
  // Process oldest first (queue stored newest-first).
  const ordered = [...queue].reverse();
  try {
    for (const entry of ordered) {
      try {
        if (entry.kind === 'update') await syncUpdateEntry(entry);
        else await syncCreateEntry(entry, restaurantId);
        removePosOfflineAction(restaurantId, entry.id);
        synced += 1;
      } catch (err) {
        if (isLikelyNetworkError(err)) {
          // Connection dropped mid-sync — keep remaining items queued.
          break;
        }
        console.error('[POS offline] Sync failed for entry', entry.id, err);
        failed += 1;
      }
    }
  } finally {
    syncing = false;
  }
  try {
    window.dispatchEvent(new CustomEvent('manipos:pos-offline-synced', { detail: { restaurantId, synced, failed } }));
  } catch (_) {}
  return { synced, failed };
}

// Retry sync automatically whenever the browser regains connectivity.
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    try {
      // Sync every tenant queue present on this device.
      const keys = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && k.startsWith(QUEUE_PREFIX)) keys.push(k);
      }
      keys.forEach((k) => {
        const rid = k.slice(QUEUE_PREFIX.length);
        if (rid && rid !== 'shared') syncPosOfflineQueue(rid);
      });
    } catch (_) {}
  });
}
