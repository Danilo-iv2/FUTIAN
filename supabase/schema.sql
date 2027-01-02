-- ============================================================================
-- FUTIAN (Federal University of Technology Intelligent Assistant Network)
-- Master Supabase Postgres Schema (User Side, Hub, Ad Center, Admin Console)
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. User Profiles (extends Supabase auth.users)
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  surname text not null,
  first_name text not null,
  middle_name text not null,
  date_of_birth date not null,
  admission_year integer not null check (admission_year >= 2023),
  level integer not null check (level in (100, 200, 300, 400, 500)),
  school_code text not null,
  school_name text not null,
  department_code text not null,
  department_name text not null,
  reg_number text not null unique,
  role text not null default 'student' check (role in ('student', 'contributor', 'advertiser', 'admin')),
  contributor_status text default null check (contributor_status in ('pending', 'approved', 'rejected', 'suspended')),
  plan text not null default 'free' check (plan in ('free', 'premium')),
  plan_expires_at timestamptz default null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 2. Chat Sessions & Messages (AI Chat)
-- ----------------------------------------------------------------------------
create table if not exists public.chat_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.chat_sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_chat_sessions_user on public.chat_sessions(user_id, updated_at desc);
create index if not exists idx_chat_messages_session on public.chat_messages(session_id, created_at asc);

-- ----------------------------------------------------------------------------
-- 3. Library Materials (PDFs, Images <=100KB, Text, Video, Audio)
-- ----------------------------------------------------------------------------
create table if not exists public.library_items (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  material_type text not null check (material_type in ('document', 'image', 'text', 'video', 'audio')),
  audience text not null default 'everyone' check (audience in ('everyone', 'targeted')),
  school_code text default null,
  school_name text default null,
  department_code text default null,
  department_name text default null,
  level integer default null check (level is null or level in (100, 200, 300, 400, 500)),
  file_url text default null,
  file_name text default null,
  file_size_bytes bigint default null,
  text_content text default null,
  uploaded_by uuid references public.profiles(id) on delete set null,
  uploader_name text not null,
  uploader_role text not null check (uploader_role in ('Admin', 'Contributor')),
  status text not null default 'published' check (status in ('pending', 'published', 'removed')),
  created_at timestamptz not null default now()
);

create index if not exists idx_library_audience on public.library_items(status, school_code, department_code, level, created_at desc);

-- ----------------------------------------------------------------------------
-- 4. Campus Updates & Read Tracking
-- ----------------------------------------------------------------------------
create table if not exists public.updates (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text default null,
  image_url text default null, -- Compressed <= 100 KB before upload
  category text not null default 'general' check (category in ('general', 'academic', 'exams', 'memo', 'events')),
  audience text not null default 'everyone' check (audience in ('everyone', 'targeted')),
  school_code text default null,
  department_code text default null,
  level integer default null check (level is null or level in (100, 200, 300, 400, 500)),
  posted_by uuid references public.profiles(id) on delete set null,
  poster_name text not null,
  poster_role text not null check (poster_role in ('Admin', 'Contributor')),
  status text not null default 'published' check (status in ('pending', 'published', 'removed')),
  created_at timestamptz not null default now()
);

create table if not exists public.update_reads (
  user_id uuid not null references public.profiles(id) on delete cascade,
  update_id uuid not null references public.updates(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (user_id, update_id)
);

create index if not exists idx_updates_published on public.updates(status, created_at desc);

-- ----------------------------------------------------------------------------
-- 5. Ads & Ad Center Campaigns (Sidebar Card + Post-Welcome Modal)
-- ----------------------------------------------------------------------------
create table if not exists public.ads (
  id uuid primary key default gen_random_uuid(),
  advertiser_id uuid references public.profiles(id) on delete set null,
  sponsor_name text not null,
  advertiser_email text not null,
  title text not null,
  body text default null,
  image_url text default null, -- Compressed <= 100 KB before upload
  cta_label text default 'Learn more',
  cta_url text default null,
  placement text not null check (placement in ('sidebar', 'welcome-modal')),
  status text not null default 'pending_payment' check (
    status in ('pending_payment', 'pending_review', 'approved', 'rejected', 'expired', 'paused')
  ),
  amount_kobo bigint not null default 0,
  paystack_reference text unique default null,
  starts_at timestamptz default null,
  ends_at timestamptz default null,
  impressions integer not null default 0,
  clicks integer not null default 0,
  reviewed_by uuid references public.profiles(id) on delete set null,
  rejection_reason text default null,
  created_at timestamptz not null default now()
);

create index if not exists idx_ads_active on public.ads(status, placement, starts_at, ends_at);

-- ----------------------------------------------------------------------------
-- 6. Paystack Payments & Subscriptions
-- ----------------------------------------------------------------------------
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  email text not null,
  purpose text not null check (purpose in ('subscription', 'ad_campaign')),
  reference_id uuid default null, -- ad_id or subscription record
  paystack_reference text not null unique,
  amount_kobo bigint not null,
  currency text not null default 'NGN',
  status text not null default 'initialized' check (status in ('initialized', 'success', 'failed', 'refunded')),
  raw_payload jsonb default null,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 7. Password Reset OTPs (sent via Brevo)
-- ----------------------------------------------------------------------------
create table if not exists public.password_reset_codes (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  used boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_reset_codes_email on public.password_reset_codes(email, created_at desc);

-- ----------------------------------------------------------------------------
-- 8. Admin Platform Settings (Premium pricing, feature flags, ad rates)
-- ----------------------------------------------------------------------------
create table if not exists public.platform_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- Row Level Security (RLS) Baseline
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.chat_sessions enable row level security;
alter table public.chat_messages enable row level security;
alter table public.library_items enable row level security;
alter table public.updates enable row level security;
alter table public.update_reads enable row level security;
alter table public.ads enable row level security;
alter table public.payments enable row level security;
alter table public.platform_settings enable row level security;

-- Profiles: users read/update their own profile
create policy "profiles_select_own" on public.profiles for select using (auth.uid() = id);
create policy "profiles_update_own" on public.profiles for update using (auth.uid() = id);

-- Chats: strictly private to the owner
create policy "chat_sessions_own" on public.chat_sessions for all using (auth.uid() = user_id);
create policy "chat_messages_own" on public.chat_messages for all using (auth.uid() = user_id);

-- Library & Updates: anyone can read published items
create policy "library_select_published" on public.library_items for select using (status = 'published');
create policy "updates_select_published" on public.updates for select using (status = 'published');
create policy "update_reads_own" on public.update_reads for all using (auth.uid() = user_id);

-- Ads: anyone can read currently approved active ads
create policy "ads_select_approved" on public.ads for select using (
  status = 'approved'
  and (starts_at is null or starts_at <= now())
  and (ends_at is null or ends_at >= now())
);

-- Payments: users read their own payments
create policy "payments_select_own" on public.payments for select using (auth.uid() = user_id);
