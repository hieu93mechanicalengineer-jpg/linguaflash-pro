-- Additive only; preserve all existing English and Chinese audio.
create table if not exists public.vietnamese_audio_manifest (
  audio_key text primary key,
  lesson_id text not null,
  content_type text not null,
  source_text text not null,
  locale text not null default 'vi-VN' check (locale = 'vi-VN'),
  generated_speed numeric not null default 1.0,
  provider text not null default 'fish',
  model text not null,
  voice_id text,
  storage_path text not null,
  duration_seconds numeric,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.vietnamese_audio_manifest enable row level security;
revoke all on public.vietnamese_audio_manifest from anon, authenticated;
grant select on public.vietnamese_audio_manifest to anon, authenticated;
grant all on public.vietnamese_audio_manifest to service_role;
do $migration$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'vietnamese_audio_manifest' and policyname = 'Public can read Vietnamese audio manifest') then
    create policy "Public can read Vietnamese audio manifest" on public.vietnamese_audio_manifest for select to anon, authenticated using (true);
  end if;
end $migration$;
create index if not exists vietnamese_audio_manifest_source_idx on public.vietnamese_audio_manifest using hash(source_text);
insert into storage.buckets (id,name,public,allowed_mime_types)
values ('vietnamese-audio','vietnamese-audio',true,array['audio/mpeg'])
on conflict (id) do nothing;
