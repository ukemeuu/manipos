import { supabase } from './supabase';

/**
 * Fire an admin-email notification for a tenant event (usage/oil log, refill,
 * temperature/waste log, expense, stock request, HR application, etc.).
 * Recipients are resolved server-side from restaurants.report_admin_email.
 * Never blocks or fails the user action that triggered it.
 */
export async function notifyTenantAdmin({
  restaurantId,
  eventType,
  title,
  actorName = '',
  actorEmail = '',
  details = [],
}) {
  if (!restaurantId || !title) return;
  try {
    await supabase.functions.invoke('notify-tenant-event', {
      body: {
        restaurant_id: restaurantId,
        event_type: eventType || 'activity',
        title,
        actor_name: actorName || '',
        actor_email: actorEmail || '',
        details: Array.isArray(details) ? details.filter(Boolean) : details,
      },
    });
  } catch (err) {
    console.warn('Admin notification failed:', err?.message || err);
  }
}
