-- Additive private per-site Excel underwriting workbooks.
-- Strict owner-only RLS: no anon access, no public reads, no admin override.
-- Master templates in public.uw_excel_templates remain untouched.
begin;

create table if not exists public.uw_excel_deals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  site_name text not null check (length(btrim(site_name)) between 1 and 160),
  xlsx_base64 text not null,
  byte_count integer not null check (byte_count between 4 and 1048576),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    length(xlsx_base64) = 4 * ((byte_count + 2) / 3)
    and octet_length(decode(xlsx_base64, 'base64')) = byte_count
    and substring(decode(xlsx_base64, 'base64') from 1 for 4) = decode('504b0304', 'hex')
  )
);

create index if not exists uw_excel_deals_owner_updated_idx
  on public.uw_excel_deals (owner_id, updated_at desc);

alter table public.uw_excel_deals enable row level security;
alter table public.uw_excel_deals force row level security;

revoke all on public.uw_excel_deals from public, anon, authenticated;
grant select, insert, update, delete on public.uw_excel_deals to authenticated;

drop policy if exists uw_excel_deals_owner_select on public.uw_excel_deals;
create policy uw_excel_deals_owner_select
  on public.uw_excel_deals
  for select
  to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists uw_excel_deals_owner_insert on public.uw_excel_deals;
create policy uw_excel_deals_owner_insert
  on public.uw_excel_deals
  for insert
  to authenticated
  with check (owner_id = (select auth.uid()));

drop policy if exists uw_excel_deals_owner_update on public.uw_excel_deals;
create policy uw_excel_deals_owner_update
  on public.uw_excel_deals
  for update
  to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists uw_excel_deals_owner_delete on public.uw_excel_deals;
create policy uw_excel_deals_owner_delete
  on public.uw_excel_deals
  for delete
  to authenticated
  using (owner_id = (select auth.uid()));

commit;
