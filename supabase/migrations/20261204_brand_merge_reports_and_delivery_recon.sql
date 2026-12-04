-- ============================================================================
-- ManiPOS · Brand Merge, Scheduled Report Preferences & Delivery Reconciliation
-- (04 Dec 2026)
-- ============================================================================

-- 1. Merge duplicate "Pot of Jollof Kitchen" brand into "POT OF JOLLOF"
update public.pos_orders
set brand = 'POT OF JOLLOF'
where lower(trim(coalesce(brand, ''))) = 'pot of jollof kitchen';

-- 2. Extend report_subscribers with schedule send time & additional report toggles
alter table public.report_subscribers
  add column if not exists report_send_time text not null default '22:00',
  add column if not exists expenses_report boolean not null default false,
  add column if not exists delivery_fee_report boolean not null default false;

-- 3. Extend delivery_fees for physical rider receipts & POS delivery order reconciliation
alter table public.delivery_fees
  add column if not exists receipt_url text,
  add column if not exists pos_order_id uuid references public.pos_orders(id) on delete set null,
  add column if not exists variance_amount numeric(12,2) default 0;

create index if not exists delivery_fees_pos_order_idx
  on public.delivery_fees (pos_order_id);
