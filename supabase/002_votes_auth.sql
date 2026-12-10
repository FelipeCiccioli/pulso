-- Pulso · votos con Supabase Auth anónimo
-- Correr después de schema.sql. Requiere "Allow anonymous sign-ins" activado.
-- Cada celu recibe un usuario anónimo (rol authenticated) y la base garantiza
-- 1 voto por persona por pregunta con la clave primaria (question_id, user_id).

create table if not exists public.votes (
  question_id uuid not null references public.questions(id) on delete cascade,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (question_id, user_id)
);

alter table public.votes enable row level security;
revoke all on public.votes from anon, authenticated;
grant select on public.votes to authenticated;
grant insert (question_id) on public.votes to authenticated;

drop policy if exists "votes_select_own" on public.votes;
drop policy if exists "votes_insert_own" on public.votes;
create policy "votes_select_own" on public.votes for select to authenticated using (user_id = auth.uid());
create policy "votes_insert_own" on public.votes for insert to authenticated with check (user_id = auth.uid());

-- El contador questions.votes lo mantiene la base, no el cliente.
create or replace function public.count_vote()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.questions set votes = votes + 1 where id = new.question_id;
  return new;
end $$;

drop trigger if exists votes_count on public.votes;
create trigger votes_count after insert on public.votes
  for each row execute function public.count_vote();

-- Nadie puede tocar votes a mano: solo se puede destacar.
revoke update on public.questions from anon, authenticated;
grant update (highlighted) on public.questions to anon, authenticated;

-- vote_question ahora inserta en votes (RLS + clave única) y devuelve el total.
create or replace function public.vote_question(qid uuid)
returns int
language plpgsql
security invoker
set search_path = public
as $$
declare total int;
begin
  insert into public.votes (question_id) values (qid);
  select votes into total from public.questions where id = qid;
  return total;
exception when unique_violation then
  raise exception 'already_voted' using errcode = 'P0001';
end $$;

revoke execute on function public.vote_question(uuid) from public, anon;
grant execute on function public.vote_question(uuid) to authenticated;
