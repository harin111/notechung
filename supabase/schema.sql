create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  body text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.notes enable row level security;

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

create or replace function public.set_note_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists notes_set_updated_at on public.notes;
create trigger notes_set_updated_at
  before update on public.notes
  for each row execute function public.set_note_updated_at();

grant select, insert, update, delete on public.notes to anon, authenticated;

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
end;
$$;