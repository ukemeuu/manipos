-- ============================================================================
-- Delivery-only (zero-commission microsite) self-onboarding awaits Superadmin
-- approval: plan='delivery_only' signups are created as status='pending'
-- (subscription_status='pending_review') instead of auto-trial. Superadmin
-- approves via SuperAdminDashboard (status -> approved). (23 Dec 2026)
-- ============================================================================

create or replace function public.create_new_restaurant_tenant(
    p_name text,
    p_slug text,
    p_email text,
    p_password text,
    p_manager_name text default 'Store Owner',
    p_locations text default '1 Location',
    p_brands text default 'Single Brand (1)',
    p_phone text default null,
    p_business_type text default 'restaurant',
    p_plan text default 'growth',
    p_cuisine text default null,
    p_trial_days int default 14
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
    v_slug text := lower(regexp_replace(coalesce(p_slug, ''), '[^a-zA-Z0-9-]', '', 'g'));
    v_plan text := lower(coalesce(nullif(trim(p_plan), ''), 'growth'));
    v_id uuid;
begin
    if length(v_slug) < 2 then
        return jsonb_build_object('success', false, 'error', 'Choose a storefront code with at least 2 characters.');
    end if;
    if p_password is null or length(p_password) < 4 then
        return jsonb_build_object('success', false, 'error', 'Password must be at least 4 characters.');
    end if;
    if exists (select 1 from public.restaurants where lower(slug) = v_slug) then
        return jsonb_build_object('success', false, 'error', 'That storefront code is already taken. Choose another.');
    end if;
    if exists (select 1 from public.staff_access where lower(email) = lower(p_email)) then
        return jsonb_build_object('success', false, 'error', 'An account with this email already exists. Please sign in.');
    end if;

    insert into public.restaurants (
        name, slug, status, is_active, business_type, plan, cuisine,
        trial_ends_at, subscription_status, billing_cycle
    )
    values (
        p_name,
        v_slug,
        case when v_plan = 'delivery_only' then 'pending' else 'trial' end,
        true,
        coalesce(p_business_type, 'restaurant'),
        v_plan,
        p_cuisine,
        timezone('utc', now()) + make_interval(days => greatest(1, coalesce(p_trial_days, 14))),
        case when v_plan = 'delivery_only' then 'pending_review' else 'trialing' end,
        'monthly'
    )
    returning id into v_id;

    insert into public.staff_access (restaurant_id, name, email, role, pin_hash, active)
    values (v_id, p_manager_name, lower(p_email), 'admin', crypt(p_password, gen_salt('bf')), true);

    update public.restaurant_settings
    set phone = p_phone,
        plan = v_plan
    where restaurant_id = v_id;
    if not found then
        insert into public.restaurant_settings (restaurant_id, phone, locations_count, brands_count, currency, timezone, plan)
        values (v_id, p_phone, p_locations, p_brands, 'KES', 'Africa/Nairobi', v_plan);
    end if;

    return jsonb_build_object(
        'success', true,
        'restaurant_id', v_id,
        'restaurant_slug', v_slug,
        'restaurant_name', p_name,
        'manager_name', p_manager_name,
        'plan', v_plan,
        'status', case when v_plan = 'delivery_only' then 'pending' else 'trial' end
    );
end;
$$;;

grant execute on function public.create_new_restaurant_tenant(text, text, text, text, text, text, text, text, text, text, text, integer) to anon, authenticated;
