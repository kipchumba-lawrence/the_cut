-- Questions asked in Money → Ask, for the daily cap in the `ask` function.
create table public.money_asks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  question text not null,
  asked_at timestamptz not null default now()
);
create index money_asks_user_time on public.money_asks (user_id, asked_at desc);
alter table public.money_asks enable row level security;
create policy money_asks_own_read on public.money_asks for select to authenticated using (user_id = (select auth.uid()));
create policy money_asks_own_insert on public.money_asks for insert to authenticated with check (user_id = (select auth.uid()));
