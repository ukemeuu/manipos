-- ============================================================================
-- ManiPOS · Per-tenant HR policies (leave defaults, doctor's-note rule,
-- loan tenure eligibility) + staff hire_date for tenure checks (23 Dec 2026)
-- ============================================================================

-- Hire date per staff account (tenure = months since hire_date).
alter table public.staff_access
  add column if not exists hire_date date;

update public.staff_access
set hire_date = (created_at at time zone 'Africa/Nairobi')::date
where hire_date is null and created_at is not null;

-- Per-tenant HR policy (one row per restaurant).
create table if not exists public.hr_policies (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  annual_leave_days integer not null default 21,
  sick_leave_days integer not null default 15,
  require_doctor_note boolean not null default true,
  sick_note_threshold_days integer not null default 2,
  loan_enabled boolean not null default true,
  loan_min_tenure_months integer not null default 12,
  advance_min_tenure_months integer not null default 0,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by text
);

alter table public.hr_policies enable row level security;

drop policy if exists "tenant read hr policies" on public.hr_policies;
create policy "tenant read hr policies"
  on public.hr_policies for select to anon, authenticated
  using (restaurant_id = public.current_tenant_id());

drop policy if exists "tenant upsert hr policies" on public.hr_policies;
create policy "tenant upsert hr policies"
  on public.hr_policies for insert to anon, authenticated
  with check (restaurant_id = public.current_tenant_id());

drop policy if exists "tenant update hr policies" on public.hr_policies;
create policy "tenant update hr policies"
  on public.hr_policies for update to anon, authenticated
  using (restaurant_id = public.current_tenant_id())
  with check (restaurant_id = public.current_tenant_id());

-- Seed the defaults (21 annual / 15 sick / doctor note over 2 days / loans
-- after 12 months) for every existing tenant; each tenant can edit its row.
insert into public.hr_policies (restaurant_id)
select id from public.restaurants
on conflict (restaurant_id) do nothing;
