-- Paystack payments for ManiPOS microsites (local-currency settlement).
-- Model: guest pays the ManiPOS Paystack main account; the restaurant's net
-- share (amount - Paystack fee, 0% platform fee) is held in the ledger and
-- transferred to the restaurant's bank/M-Pesa Transfer Recipient after the
-- order completes. Same ledger as Bachs (provider column distinguishes).

-- One payout recipient per restaurant (KE: M-Pesa phone or bank account).
create table if not exists public.tenant_paystack_accounts (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  recipient_code text unique,
  recipient_type text, -- mobile_money | nuban
  account_name text,
  account_number text,
  bank_code text,
  bank_name text,
  currency text not null default 'KES',
  country text not null default 'KE',
  status text not null default 'not_created', -- not_created | created | synced
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Generic webhook dedupe (Paystack has no event id; synthesised per handler).
create table if not exists public.paystack_webhook_events (
  event_key text primary key,
  event_type text,
  reference text,
  payload jsonb,
  processed_at timestamptz not null default now()
);

alter table public.restaurant_settings
  add column if not exists paystack_payments_enabled boolean not null default false;

alter table public.payment_transactions
  add column if not exists paystack_reference text,
  add column if not exists paystack_checkout_url text,
  add column if not exists paystack_transfer_code text,
  add column if not exists paystack_transfer_reference text;

create index if not exists payment_transactions_paystack_ref_idx
  on public.payment_transactions(paystack_reference);
create index if not exists payment_transactions_provider_purpose_idx
  on public.payment_transactions(provider, purpose, status);

-- Service-role only (Edge Functions); no client access.
alter table public.tenant_paystack_accounts enable row level security;
alter table public.paystack_webhook_events enable row level security;
