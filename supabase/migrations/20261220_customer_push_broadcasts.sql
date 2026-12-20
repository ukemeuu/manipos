-- ============================================================================
-- Customer Web Push (installed ManiEats PWA customers) + Super Admin broadcasts
-- Additive only. Subscriptions are anonymous device endpoints; broadcasts are
-- logged with delivery counts. Sending is done by the `send-customer-push`
-- edge function with VAPID keys from Supabase secrets (never hardcoded).
-- ============================================================================

create table if not exists public.customer_push_subscriptions (
    id uuid primary key default gen_random_uuid(),
    endpoint text not null unique,
    p256dh text not null,
    auth text not null,
    user_agent text,
    tenant_slug text,
    restaurant_id uuid references public.restaurants(id) on delete set null,
    guest_id uuid,
    is_active boolean not null default true,
    created_at timestamptz not null default timezone('utc', now()),
    updated_at timestamptz not null default timezone('utc', now())
);
create index if not exists customer_push_subs_endpoint_idx on public.customer_push_subscriptions(endpoint);
create index if not exists customer_push_subs_tenant_idx on public.customer_push_subscriptions(tenant_slug, is_active);

alter table public.customer_push_subscriptions enable row level security;

drop policy if exists "customer_push_subs_public_insert" on public.customer_push_subscriptions;
create policy "customer_push_subs_public_insert" on public.customer_push_subscriptions
    for insert to anon, authenticated
    with check (true);

drop policy if exists "customer_push_subs_public_update" on public.customer_push_subscriptions;
create policy "customer_push_subs_public_update" on public.customer_push_subscriptions
    for update to anon, authenticated
    using (true)
    with check (true);

-- No public SELECT: subscriptions are only read by the service-role sender.

create table if not exists public.push_broadcasts (
    id uuid primary key default gen_random_uuid(),
    title text not null,
    body text not null,
    url text,
    audience text not null default 'all-customers' check (audience in ('all-customers','tenant-customers')),
    tenant_slug text,
    sent_count integer not null default 0,
    failed_count integer not null default 0,
    expired_count integer not null default 0,
    attempted_count integer not null default 0,
    sent_by text,
    status text not null default 'sent' check (status in ('sent','failed')),
    error text,
    created_at timestamptz not null default timezone('utc', now())
);
create index if not exists push_broadcasts_created_idx on public.push_broadcasts(created_at desc);

alter table public.push_broadcasts enable row level security;
-- No client policies: only the service-role edge function reads/writes rows.
-- Super Admin UI reads history through the send-customer-push edge function (listBroadcasts).

create or replace function public.upsert_customer_push_subscription(
    p_endpoint text,
    p_p256dh text,
    p_auth text,
    p_user_agent text default null,
    p_tenant_slug text default null,
    p_restaurant_id uuid default null,
    p_guest_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
    v_id uuid;
begin
    if coalesce(p_endpoint, '') = '' or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
        raise exception 'invalid_subscription';
    end if;
    insert into public.customer_push_subscriptions
        (endpoint, p256dh, auth, user_agent, tenant_slug, restaurant_id, guest_id, is_active, updated_at)
    values
        (p_endpoint, p_p256dh, p_auth, p_user_agent, p_tenant_slug, p_restaurant_id, p_guest_id, true, timezone('utc', now()))
    on conflict (endpoint) do update set
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        user_agent = coalesce(excluded.user_agent, public.customer_push_subscriptions.user_agent),
        tenant_slug = coalesce(excluded.tenant_slug, public.customer_push_subscriptions.tenant_slug),
        restaurant_id = coalesce(excluded.restaurant_id, public.customer_push_subscriptions.restaurant_id),
        guest_id = coalesce(excluded.guest_id, public.customer_push_subscriptions.guest_id),
        is_active = true,
        updated_at = timezone('utc', now())
    returning id into v_id;
    return v_id;
end;
$$;

grant execute on function public.upsert_customer_push_subscription(text, text, text, text, text, uuid, uuid) to anon, authenticated;
