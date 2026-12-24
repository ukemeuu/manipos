-- Bachs payments integration (Pepper Tribe Ltd platform).
-- Setup 1 variant "charge, then transfers": the customer pays the ManiPOS
-- platform; Bachs' processing fee leaves the platform balance; the
-- restaurant's net share is transferred out only after the order completes.
-- Merchant (tenant/trader) fees are collected with one-time KES M-Pesa
-- checkouts; the verified webhook activates plans (no client-side activation).

-- One Bachs connected account per restaurant (Setup 1: payouts capability only).
create table if not exists public.tenant_bachs_accounts (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  bachs_account_id text unique,
  contact_email text,
  display_name text,
  country text not null default 'KE',
  entity_type text not null default 'company',
  setup_type text not null default 'marketplace',
  status text not null default 'not_created',
  payout_destination_status text,
  payout_schedule_status text,
  capabilities jsonb,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Generic payment ledger for every Bachs checkout (orders, plans, setup fees).
create table if not exists public.payment_transactions (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'bachs',
  purpose text not null, -- order | tenant_plan | setup_fee | trader_plan
  restaurant_id uuid references public.restaurants(id) on delete set null,
  trader_id uuid,
  order_id uuid references public.pos_orders(id) on delete set null,
  plan text,
  billing_cycle text,
  reference text unique not null,
  checkout_id text unique,
  charge_id text,
  amount numeric(12,2) not null,
  currency text not null default 'KES',
  amount_paid numeric(12,2),
  fee_amount numeric(12,2),
  fee_currency text,
  payment_method text,
  status text not null default 'created', -- created | pending | paid | failed | expired | underpaid | refunded
  seller_share_amount numeric(12,2),
  seller_share_currency text,
  share_status text not null default 'none', -- none | held | released | refunded
  share_transfer_id text,
  share_released_at timestamptz,
  dispute_status text,
  raw_payment jsonb,
  metadata jsonb,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists payment_transactions_checkout_idx on public.payment_transactions(checkout_id);
create index if not exists payment_transactions_charge_idx on public.payment_transactions(charge_id);
create index if not exists payment_transactions_restaurant_idx on public.payment_transactions(restaurant_id, created_at desc);
create index if not exists payment_transactions_order_idx on public.payment_transactions(order_id);
create index if not exists payment_transactions_status_idx on public.payment_transactions(status, purpose);

-- Webhook idempotency: Bachs delivers at-least-once, dedupe on event id.
create table if not exists public.bachs_webhook_events (
  event_id text primary key,
  event_type text,
  account_id text,
  payload jsonb,
  processed_at timestamptz not null default now()
);

alter table public.pos_orders
  add column if not exists payment_provider text,
  add column if not exists payment_reference text,
  add column if not exists amount_paid numeric(12,2);

alter table public.restaurant_settings
  add column if not exists bachs_payments_enabled boolean not null default false;

-- Align displayed plan prices with the public pricing (LandingPage).
update public.saas_plans set monthly_kes = 7500,  annual_kes = 75000  where id = 'starter';
update public.saas_plans set monthly_kes = 12500, annual_kes = 125000 where id = 'growth';
update public.saas_plans set monthly_kes = 25000, annual_kes = 250000 where id = 'enterprise';

-- Plan activation is now webhook-driven only. The old RPC was granted to
-- anon/authenticated and let any tenant self-activate a paid tier for free
-- (WalletBillingView). Restrict it to the service role (Edge Functions).
revoke execute on function public.activate_tenant_subscription(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.activate_tenant_subscription(uuid, text, text, text)
  to service_role;

-- Service-role only tables (Edge Functions read/write; no client access).
alter table public.tenant_bachs_accounts enable row level security;
alter table public.payment_transactions enable row level security;
alter table public.bachs_webhook_events enable row level security;
