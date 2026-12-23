-- ============================================================================
-- ManiPOS · Glovo On-Demand (Delivery Hero ODR) dispatch fields (23 Dec 2026)
-- Orders dispatched to a Glovo rider from Live Orders ("Deliver Now") store
-- the courier reference/status here on pos_orders. Each tenant's Glovo outlet
-- (client_vendor_id) is stored on restaurant_settings.
-- ============================================================================

alter table public.pos_orders
  add column if not exists courier_provider text,
  add column if not exists courier_order_id text,
  add column if not exists courier_status text,
  add column if not exists courier_fee numeric(12,2),
  add column if not exists courier_eta text,
  add column if not exists rider_name text,
  add column if not exists rider_phone text,
  add column if not exists tracking_url text,
  add column if not exists courier_dispatched_at timestamptz;

alter table public.restaurant_settings
  add column if not exists glovo_outlet_id text;
