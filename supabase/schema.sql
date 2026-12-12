create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  body text not null default '',
  body_html text,
  is_pinned boolean not null default false,
  images_locked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.notes
  add column if not exists body_html text,
  add column if not exists is_pinned boolean not null default false,
  add column if not exists images_locked boolean not null default false;

create table if not exists public.note_images (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references public.notes(id) on delete cascade,
  storage_path text not null unique,
  position_x double precision not null default 62,
  position_y double precision not null default 20,
  width_percent double precision not null default 27,
  rotation_degrees double precision not null default 0,
  created_at timestamptz not null default now()
);

alter table public.note_images
  add column if not exists position_x double precision not null default 62,
  add column if not exists position_y double precision not null default 20,
  add column if not exists width_percent double precision not null default 27,
  add column if not exists rotation_degrees double precision not null default 0;

create table if not exists public.note_strokes (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references public.notes(id) on delete cascade,
  points jsonb not null,
  color text not null default '#376b52',
  stroke_width double precision not null default 3,
  is_visible boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.note_strokes
  add column if not exists is_visible boolean not null default true,
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.note_edit_history (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references public.notes(id) on delete cascade,
  session_id uuid,
  summary text,
  created_at timestamptz not null default now()
);

alter table public.note_edit_history
  add column if not exists session_id uuid,
  add column if not exists summary text;

create index if not exists note_edit_history_note_created_at_idx
  on public.note_edit_history (note_id, created_at desc);
create unique index if not exists note_edit_history_session_note_idx
  on public.note_edit_history (session_id, note_id)
  where session_id is not null;

alter table public.notes enable row level security;
alter table public.note_images enable row level security;
alter table public.note_strokes enable row level security;
alter table public.note_edit_history enable row level security;

drop policy if exists "Signed-in users can read shared notes" on public.notes;
drop policy if exists "Anyone with the app link can read notes" on public.notes;
create policy "Anyone with the app link can read notes"
  on public.notes for select to anon, authenticated using (true);

drop policy if exists "Signed-in users can create shared notes" on public.notes;
drop policy if exists "Anyone with the app link can create notes" on public.notes;
create policy "Anyone with the app link can create notes"
  on public.notes for insert to anon, authenticated with check (true);

drop policy if exists "Signed-in users can edit shared notes" on public.notes;
drop policy if exists "Anyone with the app link can edit notes" on public.notes;
create policy "Anyone with the app link can edit notes"
  on public.notes for update to anon, authenticated using (true) with check (true);

drop policy if exists "Signed-in users can delete shared notes" on public.notes;
drop policy if exists "Anyone with the app link can delete notes" on public.notes;
create policy "Anyone with the app link can delete notes"
  on public.notes for delete to anon, authenticated using (true);

drop policy if exists "Anyone with the app link can read note image records" on public.note_images;
create policy "Anyone with the app link can read note image records"
  on public.note_images for select to anon, authenticated using (true);

drop policy if exists "Anyone with the app link can create note image records" on public.note_images;
create policy "Anyone with the app link can create note image records"
  on public.note_images for insert to anon, authenticated with check (true);

drop policy if exists "Anyone with the app link can update note image positions" on public.note_images;
create policy "Anyone with the app link can update note image positions"
  on public.note_images for update to anon, authenticated using (true) with check (true);

drop policy if exists "Anyone with the app link can delete note image records" on public.note_images;
create policy "Anyone with the app link can delete note image records"
  on public.note_images for delete to anon, authenticated using (true);

drop policy if exists "Anyone with the app link can read note strokes" on public.note_strokes;
create policy "Anyone with the app link can read note strokes"
  on public.note_strokes for select to anon, authenticated using (true);

drop policy if exists "Anyone with the app link can create note strokes" on public.note_strokes;
create policy "Anyone with the app link can create note strokes"
  on public.note_strokes for insert to anon, authenticated with check (true);

drop policy if exists "Anyone with the app link can update note strokes" on public.note_strokes;
create policy "Anyone with the app link can update note strokes"
  on public.note_strokes for update to anon, authenticated using (true) with check (true);

drop policy if exists "Anyone with the app link can delete note strokes" on public.note_strokes;
create policy "Anyone with the app link can delete note strokes"
  on public.note_strokes for delete to anon, authenticated using (true);

drop policy if exists "Anyone with the app link can read note edit history" on public.note_edit_history;
create policy "Anyone with the app link can read note edit history"
  on public.note_edit_history for select to anon, authenticated using (summary is not null);

create or replace function public.set_note_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists notes_capture_edit_history on public.notes;
drop function if exists public.capture_note_edit_history();

create or replace function public.log_note_edit_session(p_session_id uuid, p_entries jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  entry jsonb;
  entry_note_id uuid;
  entry_summary text;
begin
  if p_session_id is null or jsonb_typeof(p_entries) is distinct from 'array' then
    raise exception 'A session id and an array of edit summaries are required';
  end if;
  if jsonb_array_length(p_entries) > 50 then
    raise exception 'An edit session cannot contain more than 50 changed notes';
  end if;

  for entry in
    select value from jsonb_array_elements(p_entries) as item(value)
  loop
    if coalesce(entry ->> 'note_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      continue;
    end if;
    entry_note_id := (entry ->> 'note_id')::uuid;
    entry_summary := left(btrim(coalesce(entry ->> 'summary', '')), 400);
    if entry_summary = '' then
      continue;
    end if;

    insert into public.note_edit_history (session_id, note_id, summary)
    select p_session_id, entry_note_id, entry_summary
    where exists (select 1 from public.notes where id = entry_note_id)
    on conflict (session_id, note_id) where session_id is not null do nothing;

    delete from public.note_edit_history
    where note_id = entry_note_id
      and summary is not null
      and id in (
        select id
        from public.note_edit_history
        where note_id = entry_note_id
          and summary is not null
        order by created_at desc, id desc
        offset 30
      );
  end loop;
end;
$$;
revoke all on function public.log_note_edit_session(uuid, jsonb) from public;
grant execute on function public.log_note_edit_session(uuid, jsonb) to anon, authenticated;

drop trigger if exists notes_set_updated_at on public.notes;
create trigger notes_set_updated_at
  before update on public.notes
  for each row execute function public.set_note_updated_at();

grant select, insert, update, delete on public.notes to anon, authenticated;
grant select, insert, update, delete on public.note_images to anon, authenticated;
grant select, insert, update, delete on public.note_strokes to anon, authenticated;
grant select on public.note_edit_history to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'note-images',
  'note-images',
  true,
  8388608,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Anyone with the app link can read note images" on storage.objects;
create policy "Anyone with the app link can read note images"
  on storage.objects for select to anon, authenticated using (bucket_id = 'note-images');

drop policy if exists "Anyone with the app link can upload note images" on storage.objects;
create policy "Anyone with the app link can upload note images"
  on storage.objects for insert to anon, authenticated with check (bucket_id = 'note-images');

drop policy if exists "Anyone with the app link can delete note images" on storage.objects;
create policy "Anyone with the app link can delete note images"
  on storage.objects for delete to anon, authenticated using (bucket_id = 'note-images');

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'notes'
  ) then
    alter publication supabase_realtime add table public.notes;
  end if;
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'note_images'
  ) then
    alter publication supabase_realtime add table public.note_images;
  end if;
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'note_strokes'
  ) then
    alter publication supabase_realtime add table public.note_strokes;
                                                                                                                                                                                                                                                                end if;
end;
$$;