-- ============================================================================
-- Tableside Service Team calls + ongoing-order handover
--
-- 1) Guests can tap their ongoing QR order to call their service team to the
--    table. A request is stored in `service_requests` and pushed to staff in
--    realtime; staff acknowledge ("On my way") and resolve it.
-- 2) The service team member responsible for an ongoing order is stored on
--    `pos_orders.service_staff_id/service_staff_name`. A shift handover moves
--    the order (and any open service calls) to another service team member and
--    records an audit row in `order_handovers`.
-- ============================================================================

alter table public.pos_orders
  add column if not exists service_staff_id uuid references public.staff_access(id) on delete set null,
  add column if not exists service_staff_name text,
  add column if not exists service_assigned_at timestamptz;

create index if not exists pos_orders_service_staff_idx
  on public.pos_orders (restaurant_id, service_staff_id, created_at desc);

-- ----------------------------------------------------------------------------
-- Order handover audit trail
-- ----------------------------------------------------------------------------
create table if not exists public.order_handovers (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  order_id uuid not null references public.pos_orders(id) on delete cascade,
  from_staff_id uuid references public.staff_access(id) on delete set null,
  from_staff_name text,
  to_staff_id uuid references public.staff_access(id) on delete set null,
  to_staff_name text not null,
  note text,
  created_by_staff_id uuid references public.staff_access(id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists order_handovers_order_idx
  on public.order_handovers (order_id, created_at desc);
create index if not exists order_handovers_tenant_idx
  on public.order_handovers (restaurant_id, created_at desc);

alter table public.order_handovers enable row level security;

drop policy if exists "order_handovers_public_read" on public.order_handovers;
create policy "order_handovers_public_read"
  on public.order_handovers for select to anon, authenticated using (true);

grant select on public.order_handovers to anon, authenticated;

-- ----------------------------------------------------------------------------
-- Guest -> service team table call requests
-- ----------------------------------------------------------------------------
create table if not exists public.service_requests (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  order_id uuid not null references public.pos_orders(id) on delete cascade,
  table_number text,
  ticket_number text,
  reason text not null default 'assistance',
  note text,
  customer_name text,
  status text not null default 'pending'
    check (status in ('pending', 'acknowledged', 'resolved', 'cancelled')),
  assigned_staff_id uuid references public.staff_access(id) on delete set null,
  assigned_staff_name text,
  acknowledged_at timestamptz,
  acknowledged_by_name text,
  resolved_at timestamptz,
  resolved_by_name text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists service_requests_tenant_status_idx
  on public.service_requests (restaurant_id, status, created_at desc);
create index if not exists service_requests_order_idx
  on public.service_requests (order_id, created_at desc);

alter table public.service_requests enable row level security;

-- Staff devices & guest order tracking need read access for realtime updates.
-- Inserts and status transitions go through the SECURITY DEFINER RPCs below.
drop policy if exists "service_requests_public_read" on public.service_requests;
create policy "service_requests_public_read"
  on public.service_requests for select to anon, authenticated using (true);

grant select on public.service_requests to anon, authenticated;

do $$
begin
  alter publication supabase_realtime add table public.service_requests;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;

create or replace function public.service_requests_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := timezone('utc', now());
  return new;
end;
$$;

drop trigger if exists trg_service_requests_touch on public.service_requests;
create trigger trg_service_requests_touch
  before update on public.service_requests
  for each row execute function public.service_requests_touch_updated_at();

-- ----------------------------------------------------------------------------
-- Active service team members available for handover
-- ----------------------------------------------------------------------------
create or replace function public.service_team_list(p_restaurant_id uuid)
returns jsonb
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object('id', s.id, 'name', s.name, 'role', s.role)
      order by s.name
    ),
    '[]'::jsonb
  )
  from public.staff_access s
  where s.restaurant_id = p_restaurant_id
    and s.active = true
    and lower(coalesce(s.role, '')) in (
      'admin', 'manager', 'supervisor', 'shift_supervisor',
      'lead_cashier', 'cashier', 'waiter', 'front_desk'
    );
$$;

grant execute on function public.service_team_list(uuid) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- Guest: call the service team for an ongoing order (debounced)
-- ----------------------------------------------------------------------------
create or replace function public.guest_call_service_team(
  p_order_id uuid,
  p_reason text default 'assistance',
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.pos_orders%rowtype;
  v_existing public.service_requests%rowtype;
  v_request public.service_requests%rowtype;
  v_status text;
  v_table text;
  v_reason text := lower(trim(coalesce(p_reason, 'assistance')));
  v_note text := nullif(left(trim(coalesce(p_note, '')), 240), '');
begin
  select * into v_order
  from public.pos_orders
  where id = p_order_id
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'order_not_found');
  end if;

  v_status := lower(trim(coalesce(v_order.status, '')));
  if v_status in (
    'completed', 'settled', 'cancelled', 'canceled', 'voided',
    'void', 'returned', 'refunded', 'declined', 'rejected'
  ) then
    return jsonb_build_object('ok', false, 'error', 'order_closed');
  end if;

  v_table := nullif(trim(coalesce(v_order.table_number, '')), '');
  if v_table is null then
    v_table := nullif(trim((regexp_match(coalesce(v_order.notes, ''), 'Table:\s*([^\n]+)', 'i'))[1]), '');
  end if;

  if v_reason not in ('assistance', 'bill', 'order_help', 'water', 'other') then
    v_reason := 'assistance';
  end if;

  -- If the same order already has an open request, reuse it (guest double-taps).
  select * into v_existing
  from public.service_requests
  where order_id = v_order.id
    and status in ('pending', 'acknowledged')
    and created_at > now() - interval '30 minutes'
  order by created_at desc
  limit 1;

  if found then
    return jsonb_build_object('ok', true, 'existing', true, 'request', to_jsonb(v_existing));
  end if;

  insert into public.service_requests (
    restaurant_id, order_id, table_number, ticket_number,
    reason, note, customer_name,
    assigned_staff_id, assigned_staff_name
  ) values (
    v_order.restaurant_id, v_order.id, v_table, v_order.ticket_number,
    v_reason, v_note, v_order.customer_name,
    v_order.service_staff_id, v_order.service_staff_name
  )
  returning * into v_request;

  return jsonb_build_object('ok', true, 'existing', false, 'request', to_jsonb(v_request));
end;
$$;

grant execute on function public.guest_call_service_team(uuid, text, text) to anon, authenticated;

-- Guest: read the latest service request for their order (polling fallback).
create or replace function public.guest_get_service_request(p_order_id uuid)
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_request public.service_requests%rowtype;
begin
  select * into v_request
  from public.service_requests
  where order_id = p_order_id
  order by created_at desc
  limit 1;

  if not found then
    return null;
  end if;

  return to_jsonb(v_request);
end;
$$;

grant execute on function public.guest_get_service_request(uuid) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- Staff: acknowledge / resolve a service request
-- ----------------------------------------------------------------------------
create or replace function public.staff_acknowledge_service_request(
  p_request_id uuid,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_access%rowtype;
  v_request public.service_requests%rowtype;
begin
  select * into v_actor
  from public.staff_access
  where id = p_actor_id and active = true
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'staff_not_found');
  end if;

  select * into v_request
  from public.service_requests
  where id = p_request_id
    and restaurant_id = v_actor.restaurant_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'request_not_found');
  end if;

  if v_request.status in ('resolved', 'cancelled') then
    return jsonb_build_object('ok', false, 'error', 'request_closed', 'request', to_jsonb(v_request));
  end if;

  update public.service_requests
  set status = case when status = 'pending' then 'acknowledged' else status end,
      assigned_staff_id = case when v_request.status = 'pending' then v_actor.id else coalesce(assigned_staff_id, v_actor.id) end,
      assigned_staff_name = case when v_request.status = 'pending' then v_actor.name else coalesce(assigned_staff_name, v_actor.name) end,
      acknowledged_at = coalesce(acknowledged_at, timezone('utc', now())),
      acknowledged_by_name = coalesce(acknowledged_by_name, v_actor.name)
  where id = v_request.id
  returning * into v_request;

  -- Claim the ongoing order for this service team member if it has no owner yet.
  update public.pos_orders
  set service_staff_id = v_request.assigned_staff_id,
      service_staff_name = v_request.assigned_staff_name,
      service_assigned_at = coalesce(service_assigned_at, timezone('utc', now()))
  where id = v_request.order_id
    and service_staff_id is null;

  return jsonb_build_object('ok', true, 'request', to_jsonb(v_request));
end;
$$;

grant execute on function public.staff_acknowledge_service_request(uuid, uuid) to anon, authenticated;

create or replace function public.staff_resolve_service_request(
  p_request_id uuid,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_access%rowtype;
  v_request public.service_requests%rowtype;
begin
  select * into v_actor
  from public.staff_access
  where id = p_actor_id and active = true
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'staff_not_found');
  end if;

  select * into v_request
  from public.service_requests
  where id = p_request_id
    and restaurant_id = v_actor.restaurant_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'request_not_found');
  end if;

  if v_request.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'request_cancelled', 'request', to_jsonb(v_request));
  end if;

  update public.service_requests
  set status = 'resolved',
      assigned_staff_id = case when v_request.status = 'pending' then v_actor.id else coalesce(assigned_staff_id, v_actor.id) end,
      assigned_staff_name = case when v_request.status = 'pending' then v_actor.name else coalesce(assigned_staff_name, v_actor.name) end,
      acknowledged_at = coalesce(acknowledged_at, timezone('utc', now())),
      acknowledged_by_name = coalesce(acknowledged_by_name, v_actor.name),
      resolved_at = coalesce(resolved_at, timezone('utc', now())),
      resolved_by_name = coalesce(resolved_by_name, v_actor.name)
  where id = v_request.id
  returning * into v_request;

  return jsonb_build_object('ok', true, 'request', to_jsonb(v_request));
end;
$$;

grant execute on function public.staff_resolve_service_request(uuid, uuid) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- Staff: hand over / assign an ongoing order to another service team member
-- ----------------------------------------------------------------------------
create or replace function public.handover_order_service(
  p_order_id uuid,
  p_to_staff_id uuid,
  p_actor_id uuid,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.staff_access%rowtype;
  v_target public.staff_access%rowtype;
  v_order public.pos_orders%rowtype;
  v_handover public.order_handovers%rowtype;
  v_status text;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 240), '');
  v_from_staff_id uuid;
  v_from_staff_name text;
begin
  select * into v_actor
  from public.staff_access
  where id = p_actor_id and active = true
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'staff_not_found');
  end if;

  select * into v_target
  from public.staff_access
  where id = p_to_staff_id
    and restaurant_id = v_actor.restaurant_id
    and active = true
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'target_staff_not_found');
  end if;

  select * into v_order
  from public.pos_orders
  where id = p_order_id
    and restaurant_id = v_actor.restaurant_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'order_not_found');
  end if;

  v_status := lower(trim(coalesce(v_order.status, '')));
  if v_status in (
    'completed', 'settled', 'cancelled', 'canceled', 'voided',
    'void', 'returned', 'refunded', 'declined', 'rejected'
  ) then
    return jsonb_build_object('ok', false, 'error', 'order_closed');
  end if;

  if v_order.service_staff_id is not distinct from v_target.id then
    return jsonb_build_object(
      'ok', true,
      'unchanged', true,
      'order',
      jsonb_build_object(
        'id', v_order.id,
        'service_staff_id', v_order.service_staff_id,
        'service_staff_name', v_order.service_staff_name,
        'service_assigned_at', v_order.service_assigned_at
      )
    );
  end if;

  v_from_staff_id := v_order.service_staff_id;
  v_from_staff_name := v_order.service_staff_name;

  update public.pos_orders
  set service_staff_id = v_target.id,
      service_staff_name = v_target.name,
      service_assigned_at = timezone('utc', now())
  where id = v_order.id
  returning * into v_order;

  insert into public.order_handovers (
    restaurant_id, order_id,
    from_staff_id, from_staff_name,
    to_staff_id, to_staff_name,
    note, created_by_staff_id, created_by_name
  ) values (
    v_actor.restaurant_id, v_order.id,
    v_from_staff_id, v_from_staff_name,
    v_target.id, v_target.name,
    v_note, v_actor.id, v_actor.name
  )
  returning * into v_handover;

  -- Move any open tableside calls for this order to the new service team member.
  update public.service_requests
  set assigned_staff_id = v_target.id,
      assigned_staff_name = v_target.name
  where order_id = v_order.id
    and status in ('pending', 'acknowledged');

  return jsonb_build_object(
    'ok', true,
    'unchanged', false,
    'order',
    jsonb_build_object(
      'id', v_order.id,
      'service_staff_id', v_order.service_staff_id,
      'service_staff_name', v_order.service_staff_name,
      'service_assigned_at', v_order.service_assigned_at
    ),
    'handover', to_jsonb(v_handover)
  );
end;
$$;

grant execute on function public.handover_order_service(uuid, uuid, uuid, text) to anon, authenticated;
