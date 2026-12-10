-- Pulso · schema de Supabase
-- Pegalo entero en Supabase → SQL Editor → Run. Se puede correr más de una vez.

create extension if not exists pgcrypto;

-- ─────────────────────────── Tablas ───────────────────────────
create table if not exists public.rooms (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique check (code ~ '^[A-Z]{4}$'),
  created_at timestamptz not null default now()
);

create table if not exists public.questions (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid not null references public.rooms(id) on delete cascade,
  text        text not null check (char_length(btrim(text)) between 1 and 500),
  source      text not null default 'text' check (source in ('text', 'voice')),
  votes       int  not null default 0,
  highlighted boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists questions_room_idx on public.questions (room_id);

create table if not exists public.reactions (
  id         uuid primary key default gen_random_uuid(),
  room_id    uuid not null references public.rooms(id) on delete cascade,
  emoji      text not null check (emoji in ('🔥', '👏', '😂', '🤯')),
  created_at timestamptz not null default now()
);
create index if not exists reactions_room_idx on public.reactions (room_id);

-- ─────────────────────── Permisos (columnas) ───────────────────────
-- Supabase da ALL a anon/authenticated por defecto: lo recortamos.
revoke all on public.rooms, public.questions, public.reactions from anon, authenticated;

grant select on public.rooms, public.questions, public.reactions to anon, authenticated;
grant insert (code)                  on public.rooms     to anon, authenticated;
grant insert (room_id, text, source) on public.questions to anon, authenticated;
grant insert (room_id, emoji)        on public.reactions to anon, authenticated;
-- Update: solo votes y highlighted.
grant update (votes, highlighted)    on public.questions to anon, authenticated;

-- ─────────────────────────── RLS ───────────────────────────
alter table public.rooms     enable row level security;
alter table public.questions enable row level security;
alter table public.reactions enable row level security;

drop policy if exists "rooms_select"     on public.rooms;
drop policy if exists "rooms_insert"     on public.rooms;
drop policy if exists "questions_select" on public.questions;
drop policy if exists "questions_insert" on public.questions;
drop policy if exists "questions_update" on public.questions;
drop policy if exists "reactions_select" on public.reactions;
drop policy if exists "reactions_insert" on public.reactions;

create policy "rooms_select"     on public.rooms     for select to anon, authenticated using (true);
create policy "rooms_insert"     on public.rooms     for insert to anon, authenticated with check (true);
create policy "questions_select" on public.questions for select to anon, authenticated using (true);
create policy "questions_insert" on public.questions for insert to anon, authenticated with check (true);
create policy "questions_update" on public.questions for update to anon, authenticated using (true) with check (true);
create policy "reactions_select" on public.reactions for select to anon, authenticated using (true);
create policy "reactions_insert" on public.reactions for insert to anon, authenticated with check (true);

-- Voto atómico (evita que dos votos simultáneos se pisen).
-- security invoker: corre con los permisos de anon, o sea solo puede tocar votes.
create or replace function public.vote_question(qid uuid)
returns int
language sql
security invoker
set search_path = public
as $$
  update public.questions set votes = votes + 1 where id = qid returning votes;
$$;
grant execute on function public.vote_question(uuid) to anon, authenticated;

-- ─────────────────────────── Realtime ───────────────────────────
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'questions') then
    alter publication supabase_realtime add table public.questions;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'reactions') then
    alter publication supabase_realtime add table public.reactions;
  end if;
end $$;
