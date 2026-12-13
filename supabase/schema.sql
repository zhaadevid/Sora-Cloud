-- Sora Cloud - Supabase schema for Google-only authentication.
-- Run this in Supabase SQL Editor after enabling the Google provider.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  prayer_city text,
  prayer_reminders boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.user_preferences enable row level security;

drop policy if exists "preferences_select_own" on public.user_preferences;
create policy "preferences_select_own" on public.user_preferences
  for select using (auth.uid() = user_id);

drop policy if exists "preferences_insert_own" on public.user_preferences;
create policy "preferences_insert_own" on public.user_preferences
  for insert with check (auth.uid() = user_id);

drop policy if exists "preferences_update_own" on public.user_preferences;
create policy "preferences_update_own" on public.user_preferences
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists preferences_set_updated_at on public.user_preferences;
create trigger preferences_set_updated_at
  before update on public.user_preferences
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture')
  )
  on conflict (id) do nothing;

  insert into public.user_preferences (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create table if not exists public.wa_connections (
  user_id uuid primary key references auth.users (id) on delete cascade,
  phone_number text,
  status text not null default 'disconnected',
  mode text not null default 'baileys',
  updated_at timestamptz not null default now()
);

alter table public.wa_connections enable row level security;

drop policy if exists "wa_connections_select_own" on public.wa_connections;
create policy "wa_connections_select_own" on public.wa_connections
  for select using (auth.uid() = user_id);

drop policy if exists "wa_connections_insert_own" on public.wa_connections;
create policy "wa_connections_insert_own" on public.wa_connections
  for insert with check (auth.uid() = user_id);

drop policy if exists "wa_connections_update_own" on public.wa_connections;
create policy "wa_connections_update_own" on public.wa_connections
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop trigger if exists wa_connections_set_updated_at on public.wa_connections;
create trigger wa_connections_set_updated_at
  before update on public.wa_connections
  for each row execute function public.set_updated_at();

create table if not exists public.bot_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  bot_name text not null default 'Clint XD',
  owner_name text not null default 'Zhaa',
  owner_number text,
  prefix text not null default '.v',
  max_commands integer not null default 103,
  bot_mode text not null default 'public',
  auto_reply boolean not null default true,
  tagline text not null default 'Clint XD Platform Jadibot Terbaik.',
  updated_at timestamptz not null default now()
);

alter table public.bot_settings enable row level security;

drop policy if exists "bot_settings_select_own" on public.bot_settings;
create policy "bot_settings_select_own" on public.bot_settings
  for select using (auth.uid() = user_id);

drop policy if exists "bot_settings_insert_own" on public.bot_settings;
create policy "bot_settings_insert_own" on public.bot_settings
  for insert with check (auth.uid() = user_id);

drop policy if exists "bot_settings_update_own" on public.bot_settings;
create policy "bot_settings_update_own" on public.bot_settings
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop trigger if exists bot_settings_set_updated_at on public.bot_settings;
create trigger bot_settings_set_updated_at
  before update on public.bot_settings
  for each row execute function public.set_updated_at();

create table if not exists public.premium_orders (
  order_id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  user_email text,
  plan_id text not null default 'plan',
  amount integer not null,
  total_amount integer not null,
  amount_uniq integer not null default 0,
  admin_fee integer not null default 0,
  qris_method text,
  transaction_id text unique,
  qr_url text,
  qris_image text,
  payment_url text,
  status text not null default 'pending',
  expired_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.premium_orders enable row level security;

drop policy if exists "premium_orders_select_own" on public.premium_orders;
create policy "premium_orders_select_own" on public.premium_orders
  for select using (auth.uid() = user_id);

drop trigger if exists premium_orders_set_updated_at on public.premium_orders;
create trigger premium_orders_set_updated_at
  before update on public.premium_orders
  for each row execute function public.set_updated_at();

create table if not exists public.user_subscriptions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  user_email text,
  plan text not null default 'free',
  order_id text references public.premium_orders (order_id) on delete set null,
  started_at timestamptz,
  expires_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.user_subscriptions enable row level security;

drop policy if exists "user_subscriptions_select_own" on public.user_subscriptions;
create policy "user_subscriptions_select_own" on public.user_subscriptions
  for select using (auth.uid() = user_id);

drop trigger if exists user_subscriptions_set_updated_at on public.user_subscriptions;
create trigger user_subscriptions_set_updated_at
  before update on public.user_subscriptions
  for each row execute function public.set_updated_at();
