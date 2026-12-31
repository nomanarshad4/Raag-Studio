-- SoundSpace Supabase Schema (PostgreSQL + Storage)
-- Run this in your Supabase SQL Editor: https://supabase.com/dashboard/project/_/sql

-- 1. Google-authenticated users
create table if not exists public.users (
  google_sub text primary key,
  email text not null,
  name text not null default '',
  avatar_url text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Per-user SoundSpace DSA state (library, liked songs, playlists, queues, history)
create table if not exists public.user_states (
  user_id text primary key references public.users(google_sub) on delete cascade,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists idx_user_states_updated_at on public.user_states(updated_at desc);

-- 3. Public storage bucket for user-uploaded audio & cover art
insert into storage.buckets (id, name, public)
values ('soundspace-audio', 'soundspace-audio', true)
on conflict (id) do nothing;
