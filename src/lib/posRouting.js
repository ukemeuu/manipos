/**
 * Centralized Interface B (ManiPos shell) routing & RBAC helper.
 * Legacy Interface A (PosTerminal.jsx) is abolished for restaurant operations:
 * all admins and floor/cashier staff operate inside the ManiPos shell with role-scoped modules.
 */

export function isAdminAccount(staffUser) {
  return String(staffUser?.role || '').toLowerCase().trim() === 'admin';
}

/**
 * Employee self-service accounts (pojmanagement.com-style staff logins):
 * they land ONLY in the HR staff portal — never the POS terminal and never
 * the full ManiPOS admin dashboard. Admins/managers/operational roles
 * (cashier, chef, accountant, receiver…) keep their operational surfaces.
 */
const STAFF_PORTAL_ROLES = new Set(['staff', 'employee', 'hr', 'human_resources']);
export function isStaffPortalAccount(staffUser) {
  if (!staffUser || isAdminAccount(staffUser)) return false;
  const role = String(staffUser.role || '').toLowerCase().trim();
  if (STAFF_PORTAL_ROLES.has(role)) return true;
  const jobTitle = String(staffUser.job_title || staffUser.jobTitle || '').toLowerCase();
  return /\bhuman resources\b|\bhr officer\b|\bhr manager\b|\bhr executive\b/.test(jobTitle) && role !== 'manager';
}

const DASHBOARD_TABS = new Set(['reports', 'analytics', 'fpa-expenses', 'onboarding']);
const CUSTOMER_TABS = new Set([
  'customers',
  'guest-crm',
  'customer-retention',
  'retention-crm',
  'store-credit',
  'promotions',
  'vouchers',
  'loyalty',
  'offers',
  'feedback',
]);
const MENU_TABS = new Set(['menu']);
const STOREFRONT_TABS = new Set(['storefront', 'microsite', 'storefront-editor']);
const WALLET_TABS = new Set(['wallet', 'subscriptions', 'paystack']);
const INVENTORY_TABS = new Set([
  'inventory',
  'receiving',
  'store-ops',
  'waste',
  'inv-receiving',
  'inv-requisitions',
  'inv-waste',
]);
const ACCOUNT_TABS = new Set(['account', 'staff-portal']);
const HR_TABS = new Set(['hr', 'hr-admin']);
const SETTINGS_TABS = new Set([
  'settings',
  'order-settings',
  'payment-settings',
  'delivery-areas',
  'table-management',
  'integrations',
  'omnichannel',
  'api-webhooks',
  'locations',
  'team-roles',
  'staff',
  'qr-vault',
  'poj-sync',
  'suppliers',
  'linkhub',
  'audit',
]);

/**
 * Builds an in-app URL while keeping the routing params that decide which
 * restaurant workspace this browser tab belongs to. Losing ?tenant= on
 * pos.manipos.com is what makes the app treat the tab as signed out.
 */
export function buildAppUrl(page, extra = {}, currentHref = null) {
  const href = currentHref ?? (typeof window !== 'undefined' ? window.location.href : '');
  try {
    // A real href keeps the current tenant/host params; without one we still
    // honour the requested params on a neutral relative URL.
    const url = new URL(href || 'https://pos.manipos.com/');
    url.searchParams.set('page', page);
    Object.entries(extra).forEach(([key, value]) => {
      if (value == null || value === '') url.searchParams.delete(key);
      else url.searchParams.set(key, String(value));
    });
    return `${url.pathname}${url.search}${href ? url.hash : ''}`;
  } catch (_) {
    const params = new URLSearchParams({ page });
    Object.entries(extra).forEach(([key, value]) => {
      if (value != null && value !== '') params.set(key, String(value));
    });
    return `/?${params.toString()}`;
  }
}

export function resolveModuleForManiPosTab(tabParam = '') {
  const tab = String(tabParam || '').toLowerCase().trim();
  if (!tab || tab === 'orders' || tab === 'pos') return 'orders';
  if (DASHBOARD_TABS.has(tab)) return 'dashboard';
  if (CUSTOMER_TABS.has(tab)) return 'customers';
  if (MENU_TABS.has(tab)) return 'menu';
  if (STOREFRONT_TABS.has(tab)) return 'storefront';
  if (WALLET_TABS.has(tab)) return 'wallet';
  if (INVENTORY_TABS.has(tab)) return 'inventory';
  if (HR_TABS.has(tab)) return 'hr';
  if (ACCOUNT_TABS.has(tab)) return 'account';
  if (SETTINGS_TABS.has(tab)) return 'settings';
  return 'orders';
}

const ORDER_PROCESSOR_ROLES = new Set([
  'manager',
  'supervisor',
  'shift_supervisor',
  'lead_cashier',
  'cashier',
  'waiter',
  'front_desk',
  'chef',
  'kds',
]);

/**
 * Who may receive new-order notifications (alarm overlay + push): only
 * accounts granted order-processing rights — front-of-house/kitchen
 * operational roles, admins, or anyone explicitly granted `view_orders`.
 * HR/staff-portal accounts (staff/employee/hr, accountants, stock clerks…)
 * never receive order alerts.
 */
export function canProcessOrders(staffUser, permissions = []) {
  if (!staffUser) return false;
  if (isAdminAccount(staffUser)) return true;
  const role = String(staffUser.role || '').toLowerCase().trim();
  if (ORDER_PROCESSOR_ROLES.has(role)) return true;
  const perms = Array.isArray(permissions) && permissions.length ? permissions : staffUser.permissions;
  return Array.isArray(perms) && perms.includes('view_orders');
}

/**
 * Front-of-house roles that can be assigned orders and receive guest
 * "call service team" table alerts. Kitchen roles (chef/kds) and back-office
 * roles (HR, accountant, receiver) are excluded.
 */
const SERVICE_CALL_ROLES = new Set([
  'admin',
  'manager',
  'supervisor',
  'shift_supervisor',
  'lead_cashier',
  'cashier',
  'waiter',
  'front_desk',
]);

export function canReceiveServiceCalls(staffUser) {
  if (!staffUser) return false;
  return SERVICE_CALL_ROLES.has(String(staffUser.role || '').toLowerCase().trim());
}

const MENU_ENABLED_STAFF_ROLES = new Set([
  'cashier',
  'waiter',
  'manager',
  'supervisor',
  'shift_supervisor',
  'lead_cashier',
  'front_desk',
  'chef',
]);

export function canAccessMenuModule({ staffUser, permissions = [] } = {}) {
  if (isAdminAccount(staffUser)) return true;
  if (Array.isArray(permissions) && permissions.includes('manage_menu')) return true;
  const role = String(staffUser?.role || '').toLowerCase().trim();
  return MENU_ENABLED_STAFF_ROLES.has(role);
}

export function isDeliveryOnlyPlan(plan) {
  return ['delivery_only', 'delivery'].includes(String(plan || '').toLowerCase().trim());
}

export function isFeedbackOnlyPlan(plan) {
  return ['feedback_only', 'feedback'].includes(String(plan || '').toLowerCase().trim());
}

export function resolveManiPosEntryState({ staffUser, requestedRoute = '', tabParam = '', permissions = [], plan = '' }) {
  const isAdmin = isAdminAccount(staffUser);
  const route = String(requestedRoute || '').toLowerCase().trim();
  const tab = String(tabParam || '').toLowerCase().trim();

  // Employee self-service accounts land ONLY in the HR staff portal.
  if (isStaffPortalAccount(staffUser)) {
    return { isAdmin: false, activeModule: 'hr', activeTab: 'staff-portal', initialWebPos: false, staffPortalOnly: true };
  }

  // Feedback-only tenants land straight on the Feedback dashboard — no POS,
  // no orders, no admin infra beyond feedback/storefront/settings/account.
  if (isAdmin && isFeedbackOnlyPlan(plan)) {
    const allowed = new Set(['customers', 'storefront', 'settings', 'account']);
    const moduleForTab = tab ? resolveModuleForManiPosTab(tab) : 'customers';
    if (tab && allowed.has(moduleForTab)) {
      return { isAdmin: true, activeModule: moduleForTab, activeTab: tab, initialWebPos: false, feedbackOnly: true };
    }
    return { isAdmin: true, activeModule: 'customers', activeTab: 'feedback', initialWebPos: false, feedbackOnly: true };
  }

  // Delivery-only (zero-commission microsite) tenants have no POS: they land
  // on the orders dashboard and only order-processing modules are reachable.
  // Upgrading the plan later plugs them into the full POS modules.
  if (isAdmin && isDeliveryOnlyPlan(plan)) {
    const allowed = new Set(['orders', 'dashboard', 'customers', 'menu', 'storefront', 'settings', 'account', 'hr', 'feedback']);
    const moduleForTab = tab ? resolveModuleForManiPosTab(tab) : 'orders';
    if (tab && allowed.has(moduleForTab)) {
      return { isAdmin: true, activeModule: moduleForTab, activeTab: tab, initialWebPos: false, deliveryOnly: true };
    }
    return { isAdmin: true, activeModule: 'orders', activeTab: 'orders', initialWebPos: false, deliveryOnly: true };
  }

  // Floor & cashier roles (or explicit ?page=pos / ?page=terminal) enter
  // straight into the ManiPos Web POS order-taking register, while permitting
  // deep-link access to the operational Menu builder when ?tab=menu is open.
  if (!isAdmin) {
    if (tab === 'menu' && canAccessMenuModule({ staffUser, permissions })) {
      return {
        isAdmin: false,
        activeModule: 'menu',
        activeTab: 'menu',
        initialWebPos: false,
      };
    }
    return {
      isAdmin: false,
      activeModule: 'orders',
      activeTab: 'orders',
      initialWebPos: true,
    };
  }

  if ((route === 'terminal' || route === 'pos') && (!tab || tab === 'orders' || tab === 'pos')) {
    return { isAdmin: true, activeModule: 'orders', activeTab: 'orders', initialWebPos: true };
  }

  if (tab && tab !== 'orders' && tab !== 'pos') {
    const activeModule = resolveModuleForManiPosTab(tab);
    return { isAdmin: true, activeModule, activeTab: tab, initialWebPos: false };
  }

  if (route === 'onboarding') {
    return { isAdmin: true, activeModule: 'dashboard', activeTab: 'onboarding', initialWebPos: false };
  }

  return { isAdmin: true, activeModule: 'orders', activeTab: 'orders', initialWebPos: false };
}

export function getVisibleManiPosRailIds({ staffUser, permissions = [] }) {
  const isAdmin = isAdminAccount(staffUser);
  if (isAdmin) {
    return ['orders', 'dashboard', 'customers', 'menu', 'feedback', 'storefront', 'settings', 'wallet', 'inventory', 'expenses', 'hr', 'account'];
  }

  const has = (perm) => Array.isArray(permissions) && permissions.includes(perm);
  const ids = ['orders'];
  if (has('view_my_dashboard')) ids.push('my-dashboard');
  if (has('view_analytics') || has('view_dashboard')) ids.push('dashboard');
  if (has('manage_offers') || has('manage_guests')) ids.push('customers');
  if (canAccessMenuModule({ staffUser, permissions })) ids.push('menu');
  if (has('manage_feedback')) ids.push('feedback');
  if (has('manage_settings')) ids.push('storefront');
  if (has('manage_settings') || has('manage_staff')) ids.push('settings');
  if (has('manage_inventory') || has('manage_suppliers')) ids.push('inventory');
  if (has('upload_receipts') || has('manage_expenses')) ids.push('expenses');
  if (has('manage_staff') || ['manager', 'admin'].includes(String(staffUser?.role || '').toLowerCase())) ids.push('hr');
  return ids;
}
