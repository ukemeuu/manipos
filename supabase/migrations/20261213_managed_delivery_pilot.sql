-- ============================================================================
-- Managed Delivery Pilot (Glovo On-Demand + internal rider pool)
-- Additive only: new tables + nullable columns + SECURITY DEFINER RPCs.
-- Safe to apply before or after the matching app code ships (feature-flagged
-- per tenant via restaurant_settings.managed_delivery_enabled, default false).
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. Riders (platform-level pool, NOT tenant-bound) ---------------------------
create table if not exists public.riders (
    id uuid primary key default gen_random_uuid(),
    full_name text not null,
    phone text not null unique,
    mpesa_number text,
    vehicle_type text not null default 'motorbike',
    plate_number text,
    zone text not null default 'Nairobi',
    pin_hash text not null default '',
    failed_attempts integer not null default 0,
    locked_until timestamptz,
    status text not null default 'active' check (status in ('active','suspended')),
    default_pay_per_drop numeric(10,2) not null default 200,
    last_lat double precision,
    last_lng double precision,
    last_seen_at timestamptz,
    created_at timestamptz not null default timezone('utc', now()),
    updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.rider_sessions (
    id uuid primary key default gen_random_uuid(),
    rider_id uuid not null references public.riders(id) on delete cascade,
    token_hash text not null unique,
    expires_at timestamptz not null,
    created_at timestamptz not null default timezone('utc', now())
);
create index if not exists rider_sessions_token_idx on public.rider_sessions(token_hash);

-- 2. Dispatch audit trail ------------------------------------------------------
create table if not exists public.dispatch_events (
    id uuid primary key default gen_random_uuid(),
    order_id uuid not null references public.pos_orders(id) on delete cascade,
    restaurant_id uuid references public.restaurants(id) on delete cascade,
    rider_id uuid references public.riders(id) on delete set null,
    event text not null,
    actor_type text not null default 'system',
    metadata jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default timezone('utc', now())
);
create index if not exists dispatch_events_order_idx on public.dispatch_events(order_id, created_at);

-- 3. pos_orders delivery lifecycle columns ------------------------------------
alter table public.pos_orders add column if not exists rider_id uuid references public.riders(id) on delete set null;
alter table public.pos_orders add column if not exists rider_name text;
alter table public.pos_orders add column if not exists rider_phone text;
alter table public.pos_orders add column if not exists delivery_status text not null default 'unassigned';
alter table public.pos_orders add column if not exists dispatched_at timestamptz;
alter table public.pos_orders add column if not exists picked_up_at timestamptz;
alter table public.pos_orders add column if not exists delivered_at timestamptz;
alter table public.pos_orders add column if not exists pickup_code text;
alter table public.pos_orders add column if not exists provider_tracking_number text;
alter table public.pos_orders add column if not exists provider_fee numeric(10,2);
alter table public.pos_orders add column if not exists tracking_token_hash text;
alter table public.pos_orders add column if not exists customer_lat double precision;
alter table public.pos_orders add column if not exists customer_lng double precision;

create index if not exists pos_orders_delivery_status_idx
    on public.pos_orders (restaurant_id, delivery_status);
create index if not exists pos_orders_rider_idx
    on public.pos_orders (rider_id, delivery_status);

-- 4. Payout ledger link + tenant pilot flags ----------------------------------
alter table public.delivery_fees add column if not exists rider_id uuid references public.riders(id) on delete set null;

alter table public.restaurant_settings add column if not exists managed_delivery_enabled boolean not null default false;
alter table public.restaurant_settings add column if not exists dispatch_zone text;
alter table public.restaurant_settings add column if not exists glovo_pickup_address_book_id text;

alter table public.branches add column if not exists glovo_pickup_address_book_id text;

-- 5. RLS -----------------------------------------------------------------------
alter table public.riders enable row level security;
alter table public.rider_sessions enable row level security;
alter table public.dispatch_events enable row level security;
-- No direct anon/authenticated policies on riders/sessions: access only via
-- SECURITY DEFINER RPCs below (service role bypasses RLS for ops tooling).

drop policy if exists "dispatch_events_tenant_read" on public.dispatch_events;
create policy "dispatch_events_tenant_read" on public.dispatch_events
    for select to authenticated
    using (restaurant_id = public.current_tenant_id());

drop policy if exists "dispatch_events_tenant_write" on public.dispatch_events;
create policy "dispatch_events_tenant_write" on public.dispatch_events
    for insert to authenticated
    with check (restaurant_id = public.current_tenant_id());

-- 6. Helpers -------------------------------------------------------------------
create or replace function public.sha256_hex(p text)
returns text
language sql immutable
as $$ select encode(digest(coalesce(p, ''), 'sha256'), 'hex') $$;

create or replace function public.rider_from_token(p_token text)
returns public.riders
language plpgsql
security definer
set search_path = public
as $$
declare
    r public.riders;
begin
    if p_token is null or length(p_token) < 16 then return null; end if;
    select rd.* into r
    from public.rider_sessions rs
    join public.riders rd on rd.id = rs.rider_id
    where rs.token_hash = public.sha256_hex(p_token)
      and rs.expires_at > timezone('utc', now())
      and rd.status = 'active';
    return r;
end;
$$;

-- 7. Rider auth ----------------------------------------------------------------
create or replace function public.rider_login(p_phone text, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    r public.riders;
    v_token text;
begin
    select * into r from public.riders where phone = trim(p_phone);
    if not found then return jsonb_build_object('ok', false, 'error', 'invalid_credentials'); end if;
    if r.locked_until is not null and r.locked_until > timezone('utc', now()) then
        return jsonb_build_object('ok', false, 'error', 'locked');
    end if;
    if r.pin_hash <> public.sha256_hex(coalesce(p_pin, '')) then
        update public.riders
        set failed_attempts = failed_attempts + 1,
            locked_until = case when failed_attempts + 1 >= 5 then timezone('utc', now()) + interval '15 minutes' else locked_until end
        where id = r.id;
        return jsonb_build_object('ok', false, 'error', 'invalid_credentials');
    end if;
    v_token := gen_random_uuid()::text || gen_random_uuid()::text;
    insert into public.rider_sessions (rider_id, token_hash, expires_at)
    values (r.id, public.sha256_hex(v_token), timezone('utc', now()) + interval '7 days');
    update public.riders set failed_attempts = 0, locked_until = null, updated_at = timezone('utc', now()) where id = r.id;
    return jsonb_build_object(
        'ok', true, 'token', v_token,
        'rider', jsonb_build_object('id', r.id, 'full_name', r.full_name, 'phone', r.phone, 'zone', r.zone, 'plate_number', r.plate_number, 'default_pay_per_drop', r.default_pay_per_drop)
    );
end;
$$;

-- 8. Assignable riders for staff dispatch board --------------------------------
create or replace function public.list_assignable_riders()
returns table (id uuid, full_name text, phone text, zone text, plate_number text, default_pay_per_drop numeric)
language plpgsql
security definer
set search_path = public
as $$
begin
    if public.current_tenant_id() is null then
        raise exception 'tenant context required';
    end if;
    return query
        select rd.id, rd.full_name, rd.phone, rd.zone, rd.plate_number, rd.default_pay_per_drop
        from public.riders rd
        where rd.status = 'active'
        order by rd.zone, rd.full_name;
end;
$$;

-- 9. Staff assignment (tenant-scoped) ------------------------------------------
create or replace function public.assign_rider_to_order(p_order_id uuid, p_rider_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    o public.pos_orders;
    r public.riders;
    v_code text;
begin
    select * into o from public.pos_orders where id = p_order_id and restaurant_id = public.current_tenant_id();
    if not found then return jsonb_build_object('ok', false, 'error', 'order_not_found'); end if;
    if o.status <> 'Ready' then return jsonb_build_object('ok', false, 'error', 'order_not_ready'); end if;
    select * into r from public.riders where id = p_rider_id and status = 'active';
    if not found then return jsonb_build_object('ok', false, 'error', 'rider_not_found'); end if;
    v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
    update public.pos_orders
    set rider_id = r.id,
        rider_name = r.full_name,
        rider_phone = r.phone,
        delivery_status = 'assigned',
        dispatched_at = coalesce(dispatched_at, timezone('utc', now())),
        pickup_code = v_code
    where id = o.id;
    insert into public.dispatch_events (order_id, restaurant_id, rider_id, event, actor_type, metadata)
    values (o.id, o.restaurant_id, r.id, 'assigned', 'staff', jsonb_build_object('pickup_code', v_code));
    return jsonb_build_object('ok', true, 'pickup_code', v_code, 'rider_name', r.full_name);
end;
$$;

-- 10. Rider job lifecycle --------------------------------------------------------
create or replace function public.rider_available_jobs(p_token text)
returns table (
    order_id uuid, ticket_number text, restaurant_name text, pickup_address text,
    dropoff_address text, customer_name text, customer_phone text,
    total_amount numeric, delivery_fee numeric, ready_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
    v_rider public.riders;
begin
    v_rider := public.rider_from_token(p_token);
    if v_rider is null then raise exception 'invalid_token'; end if;
    return query
        select o.id, o.ticket_number, rst.name, rst.address,
               o.delivery_address, o.customer_name, o.customer_phone,
               o.total_amount, coalesce(o.delivery_fee, 0), o.kitchen_ready_at
        from public.pos_orders o
        join public.restaurants rst on rst.id = o.restaurant_id
        left join public.restaurant_settings rs on rs.restaurant_id = o.restaurant_id
        where o.status = 'Ready'
          and o.delivery_status = 'unassigned'
          and coalesce(o.dining_option, '') ilike 'delivery'
          and (rs.dispatch_zone is null or rs.dispatch_zone = v_rider.zone)
        order by o.kitchen_ready_at asc nulls last
        limit 30;
end;
$$;

create or replace function public.rider_accept_job(p_token text, p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_rider public.riders;
    o public.pos_orders;
begin
    v_rider := public.rider_from_token(p_token);
    if v_rider is null then return jsonb_build_object('ok', false, 'error', 'invalid_token'); end if;
    select * into o from public.pos_orders where id = p_order_id;
    if not found then return jsonb_build_object('ok', false, 'error', 'order_not_found'); end if;
    if o.delivery_status <> 'unassigned' then return jsonb_build_object('ok', false, 'error', 'already_taken'); end if;
    update public.pos_orders
    set rider_id = v_rider.id, rider_name = v_rider.full_name, rider_phone = v_rider.phone,
        delivery_status = 'assigned', dispatched_at = coalesce(dispatched_at, timezone('utc', now()))
    where id = o.id and delivery_status = 'unassigned';
    if not found then return jsonb_build_object('ok', false, 'error', 'already_taken'); end if;
    insert into public.dispatch_events (order_id, restaurant_id, rider_id, event, actor_type)
    values (o.id, o.restaurant_id, v_rider.id, 'assigned', 'rider');
    return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.rider_pickup(p_token text, p_order_id uuid, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_rider public.riders;
    o public.pos_orders;
begin
    v_rider := public.rider_from_token(p_token);
    if v_rider is null then return jsonb_build_object('ok', false, 'error', 'invalid_token'); end if;
    select * into o from public.pos_orders where id = p_order_id and rider_id = v_rider.id;
    if not found then return jsonb_build_object('ok', false, 'error', 'order_not_found'); end if;
    if o.delivery_status <> 'assigned' then return jsonb_build_object('ok', false, 'error', 'invalid_state'); end if;
    if o.pickup_code is not null and o.pickup_code <> trim(coalesce(p_code, '')) then
        return jsonb_build_object('ok', false, 'error', 'wrong_pickup_code');
    end if;
    update public.pos_orders
    set delivery_status = 'picked_up', picked_up_at = timezone('utc', now())
    where id = o.id;
    insert into public.dispatch_events (order_id, restaurant_id, rider_id, event, actor_type)
    values (o.id, o.restaurant_id, v_rider.id, 'picked_up', 'rider');
    return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.rider_deliver(p_token text, p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_rider public.riders;
    o public.pos_orders;
    v_cost numeric;
    v_charged numeric;
begin
    v_rider := public.rider_from_token(p_token);
    if v_rider is null then return jsonb_build_object('ok', false, 'error', 'invalid_token'); end if;
    select * into o from public.pos_orders where id = p_order_id and rider_id = v_rider.id;
    if not found then return jsonb_build_object('ok', false, 'error', 'order_not_found'); end if;
    if o.delivery_status <> 'picked_up' then return jsonb_build_object('ok', false, 'error', 'invalid_state'); end if;
    v_cost := coalesce(o.provider_fee, v_rider.default_pay_per_drop);
    v_charged := coalesce(o.delivery_fee, 0);
    update public.pos_orders
    set delivery_status = 'delivered', delivered_at = timezone('utc', now()), status = 'Completed', completed_at = timezone('utc', now())
    where id = o.id;
    insert into public.dispatch_events (order_id, restaurant_id, rider_id, event, actor_type)
    values (o.id, o.restaurant_id, v_rider.id, 'delivered', 'rider');
    insert into public.delivery_fees (restaurant_id, fee_date, logistics_type, provider, cost_amount, customer_charged, variance_amount, order_ref, payment_status, rider_id, pos_order_id, notes)
    values (o.restaurant_id, timezone('utc', now())::date, 'Outbound', 'Internal Rider (' || v_rider.full_name || ')',
            v_cost, v_charged, v_charged - v_cost, o.ticket_number, 'Pending', v_rider.id, o.id,
            'Auto-created on delivery (managed dispatch pilot)');
    return jsonb_build_object('ok', true, 'payout_cost', v_cost, 'customer_charged', v_charged);
end;
$$;

create or replace function public.rider_my_deliveries(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_rider public.riders;
    v_today_count integer;
    v_today_earnings numeric;
begin
    v_rider := public.rider_from_token(p_token);
    if v_rider is null then return jsonb_build_object('ok', false, 'error', 'invalid_token'); end if;
    select count(*), coalesce(sum(cost_amount), 0) into v_today_count, v_today_earnings
    from public.delivery_fees
    where rider_id = v_rider.id and fee_date = timezone('utc', now())::date;
    return jsonb_build_object(
        'ok', true,
        'rider', jsonb_build_object('id', v_rider.id, 'full_name', v_rider.full_name, 'zone', v_rider.zone, 'plate_number', v_rider.plate_number),
        'today_count', v_today_count, 'today_earnings', v_today_earnings,
        'active_order_id', (select id from public.pos_orders where rider_id = v_rider.id and delivery_status in ('assigned', 'picked_up') order by dispatched_at asc limit 1)
    );
end;
$$;

create or replace function public.rider_update_location(p_token text, p_lat double precision, p_lng double precision)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_rider public.riders;
begin
    v_rider := public.rider_from_token(p_token);
    if v_rider is null then return jsonb_build_object('ok', false, 'error', 'invalid_token'); end if;
    update public.riders set last_lat = p_lat, last_lng = p_lng, last_seen_at = timezone('utc', now()), updated_at = timezone('utc', now())
    where id = v_rider.id;
    return jsonb_build_object('ok', true);
end;
$$;

-- 11. Public customer tracking ---------------------------------------------------
create or replace function public.get_public_order_tracking(p_order_id uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    o public.pos_orders;
    r public.riders;
    rst_name text;
begin
    if p_token is null or length(p_token) < 16 then return jsonb_build_object('ok', false, 'error', 'invalid_token'); end if;
    select * into o from public.pos_orders where id = p_order_id;
    if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
    if o.tracking_token_hash is null or o.tracking_token_hash <> public.sha256_hex(p_token) then
        return jsonb_build_object('ok', false, 'error', 'invalid_token');
    end if;
    select full_name, plate_number, phone, last_lat, last_lng into r from public.riders where id = o.rider_id;
    select name into rst_name from public.restaurants where id = o.restaurant_id;
    return jsonb_build_object(
        'ok', true,
        'ticket_number', o.ticket_number,
        'restaurant_name', rst_name,
        'status', o.status,
        'delivery_status', o.delivery_status,
        'accepted_at', o.accepted_at,
        'kitchen_ready_at', o.kitchen_ready_at,
        'dispatched_at', o.dispatched_at,
        'picked_up_at', o.picked_up_at,
        'delivered_at', o.delivered_at,
        'completed_at', o.completed_at,
        'rider', case when r.id is null then null else jsonb_build_object(
            'first_name', split_part(r.full_name, ' ', 1),
            'plate_number', r.plate_number,
            'phone', r.phone,
            'lat', r.last_lat, 'lng', r.last_lng) end
    );
end;
$$;

-- 12. Grants ---------------------------------------------------------------------
grant execute on function public.rider_login(text, text) to anon, authenticated;
grant execute on function public.rider_available_jobs(text) to anon, authenticated;
grant execute on function public.rider_accept_job(text, uuid) to anon, authenticated;
grant execute on function public.rider_pickup(text, uuid, text) to anon, authenticated;
grant execute on function public.rider_deliver(text, uuid) to anon, authenticated;
grant execute on function public.rider_my_deliveries(text) to anon, authenticated;
grant execute on function public.rider_update_location(text, double precision, double precision) to anon, authenticated;

create or replace function public.rider_active_job(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_rider public.riders;
    o public.pos_orders;
    rst_name text;
    rst_addr text;
begin
    v_rider := public.rider_from_token(p_token);
    if v_rider is null then return jsonb_build_object('ok', false, 'error', 'invalid_token'); end if;
    select * into o from public.pos_orders
    where rider_id = v_rider.id and delivery_status in ('assigned', 'picked_up')
    order by dispatched_at asc limit 1;
    if not found then return jsonb_build_object('ok', true, 'job', null); end if;
    select name, address into rst_name, rst_addr from public.restaurants where id = o.restaurant_id;
    return jsonb_build_object(
        'ok', true,
        'job', jsonb_build_object(
            'order_id', o.id, 'ticket_number', o.ticket_number,
            'restaurant_name', rst_name, 'pickup_address', rst_addr,
            'dropoff_address', o.delivery_address,
            'customer_name', o.customer_name, 'customer_phone', o.customer_phone,
            'delivery_status', o.delivery_status, 'total_amount', o.total_amount,
            'delivery_fee', coalesce(o.delivery_fee, 0)
        )
    );
end;
$$;
grant execute on function public.rider_active_job(text) to anon, authenticated;
grant execute on function public.get_public_order_tracking(uuid, text) to anon, authenticated;
grant execute on function public.list_assignable_riders() to authenticated;
grant execute on function public.assign_rider_to_order(uuid, uuid) to authenticated;
