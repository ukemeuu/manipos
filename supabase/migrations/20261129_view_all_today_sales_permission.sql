-- Add view_all_today_sales permission so admins can grant a user access to
-- active sales across every staff account for the current day only.
insert into public.permissions (key, label, group_name, sort_order)
values ('view_all_today_sales', 'View active sales across all accounts (Today only)', 'Insights', 15)
on conflict (key) do update
  set label = excluded.label,
      group_name = excluded.group_name,
      sort_order = excluded.sort_order;

insert into public.role_permissions (role, permission_key)
values
  ('admin', 'view_all_today_sales'),
  ('manager', 'view_all_today_sales')
on conflict do nothing;
