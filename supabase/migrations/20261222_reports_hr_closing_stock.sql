-- ============================================================================
-- ManiPOS · Scheduled reports (daily/weekly/monthly), HR request polish,
-- daily closing stock with grantable rights, and per-tenant report admin email
-- (22 Dec 2026)
-- ============================================================================

-- 1. Report frequencies per subscriber ---------------------------------------
alter table public.report_subscribers
  add column if not exists daily_report boolean not null default true,
  add column if not exists weekly_report boolean not null default true,
  add column if not exists monthly_report boolean not null default true;

-- 2. Per-tenant fallback admin recipient for branded report emails ----------
alter table public.restaurants
  add column if not exists report_admin_email text;

update public.restaurants
set report_admin_email = 'potofjollofke@gmail.com'
where lower(coalesce(name, '')) like '%pot of jollof%'
  and coalesce(report_admin_email, '') = '';

-- Seed Pot of Jollof's admin as a report subscriber (all frequencies/sections)
insert into public.report_subscribers (
  restaurant_id, email, sales_report, commission_report, inventory_report,
  expenses_report, delivery_fee_report, daily_report, weekly_report, monthly_report, is_active
)
select id, 'potofjollofke@gmail.com', true, true, true, true, true, true, true, true, true
from public.restaurants
where lower(coalesce(name, '')) like '%pot of jollof%'
on conflict (restaurant_id, lower(email)) do nothing;

-- 3. HR: consistent review timestamps ----------------------------------------
alter table public.salary_advances add column if not exists reviewed_at timestamptz;
alter table public.loan_requests   add column if not exists reviewed_at timestamptz;
alter table public.overtime_records add column if not exists reviewed_at timestamptz;

-- 4. Closing-stock right on staff accounts -----------------------------------
alter table public.staff_access
  add column if not exists can_close_stock boolean not null default false;

-- 5. Daily closing-stock submissions -----------------------------------------
-- One submitted closing stock per tenant per business day. Submission updates
-- inventory_items remaining quantities; lines capture system vs counted qty.
create table if not exists public.closing_stock_submissions (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  business_date date not null,
  submitted_by uuid,
  submitted_by_name text,
  status text not null default 'submitted',
  lines jsonb not null default '[]'::jsonb,
  closing_stock_value numeric(14,2) not null default 0,
  variance_value numeric(14,2) not null default 0,
  notes text,
  email_sent_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists closing_stock_one_per_day_idx
  on public.closing_stock_submissions (restaurant_id, business_date)
  where status = 'submitted';

create index if not exists closing_stock_tenant_date_idx
  on public.closing_stock_submissions (restaurant_id, business_date desc);

alter table public.closing_stock_submissions enable row level security;

drop policy if exists "tenant read closing stock" on public.closing_stock_submissions;
create policy "tenant read closing stock"
  on public.closing_stock_submissions for select to anon, authenticated
  using (restaurant_id = public.current_tenant_id());

drop policy if exists "tenant insert closing stock" on public.closing_stock_submissions;
create policy "tenant insert closing stock"
  on public.closing_stock_submissions for insert to anon, authenticated
  with check (restaurant_id = public.current_tenant_id());

drop policy if exists "tenant update closing stock" on public.closing_stock_submissions;
create policy "tenant update closing stock"
  on public.closing_stock_submissions for update to anon, authenticated
  using (restaurant_id = public.current_tenant_id())
  with check (restaurant_id = public.current_tenant_id());
