-- the_cut Money: M-Pesa transactions parsed from the daily Finance Payload e-mail.
-- Written only by the scheduled task through money_ingest() (service role); read by the owner
-- in the app through row-level security.

create table public.money_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  is_owner boolean not null default true,       -- the account the scheduled task writes for
  updated_at timestamptz not null default now()
);

create table public.money_rules (
  id serial primary key,
  priority integer not null,                    -- lower runs first
  pattern text not null,                        -- case-insensitive regex on "counterparty | account"
  category text not null,
  routing boolean not null default false,       -- a routing wallet (ZIIDI): never counted
  note text
);

create table public.money_tx (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  code text not null,                           -- M-Pesa transaction code
  occurred_at timestamptz not null,
  direction text not null check (direction in ('out', 'in')),
  kind text not null,                           -- sent | paid | received | loan
  amount numeric(12,2) not null,
  fee numeric(10,2) not null default 0,
  counterparty text not null,
  account text,
  category text not null,
  routing boolean not null default false,
  balance numeric(12,2),
  created_at timestamptz not null default now(),
  unique (user_id, code)
);
create index money_tx_user_time on public.money_tx (user_id, occurred_at desc);

create table public.money_budget (
  user_id uuid not null references auth.users(id) on delete cascade,
  month date not null,                          -- first day of the month
  budget numeric(12,2),                         -- sheet "Budget"
  planned_spend numeric(12,2),                  -- sheet "Planned spend": the spending limit
  savings numeric(12,2),
  categories jsonb,                             -- [{category, planned}]
  fetched_at timestamptz not null default now(),
  primary key (user_id, month)
);

create table public.money_investments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  as_of date not null,                          -- statement date
  value_kes numeric(14,2),
  value_usd numeric(14,2),
  usd_kes numeric(10,4),
  holdings jsonb,
  source text not null default 'ndovu-statement',
  created_at timestamptz not null default now(),
  unique (user_id, as_of, source)
);

create table public.money_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  ran_at timestamptz not null default now(),
  payload_subject text,
  parsed integer, inserted integer, skipped integer,
  first_tx timestamptz, last_tx timestamptz,
  note text
);

alter table public.money_settings enable row level security;
alter table public.money_rules enable row level security;
alter table public.money_tx enable row level security;
alter table public.money_budget enable row level security;
alter table public.money_investments enable row level security;
alter table public.money_runs enable row level security;

create policy money_settings_read on public.money_settings for select to authenticated using (user_id = (select auth.uid()));
create policy money_rules_read on public.money_rules for select to authenticated using (true);
create policy money_tx_read on public.money_tx for select to authenticated using (user_id = (select auth.uid()));
create policy money_budget_read on public.money_budget for select to authenticated using (user_id = (select auth.uid()));
create policy money_investments_read on public.money_investments for select to authenticated using (user_id = (select auth.uid()));
create policy money_runs_read on public.money_runs for select to authenticated using (user_id = (select auth.uid()));

-- Categories from the build plan, in order. "account <digits>" (Tech / Hosting) runs last, after
-- KPLC, KCB and the rest, which also carry account numbers.
insert into public.money_rules (priority, pattern, category, routing, note) values
  (1,  '^ZIIDI\y',                                'ZIIDI', true, 'Routing wallet: always stripped'),
  (10, 'TINGG.*Glovo|M-PESA CARD.*Glovo|Glovo',   'Food', false, null),
  (11, 'TOTALENERGIES (RUARAKA|SURVEY)',          'Fuel', false, 'Fuel stations; other TotalEnergies = food court'),
  (12, 'TOTALENERGIES',                           'Food', false, 'Food court'),
  (13, 'PARKNGO',                                 'Food', false, null),
  (20, 'KPLC PREPAID|SAFARICOM POSTPAID',         'Utilities', false, null),
  (30, 'NDOVU WEALTH',                            'Investments', false, null),
  (31, 'Lipa na KCB',                             'Investments', false, null),
  (40, 'Equity Paybill|IM BANK',                  'Savings', false, null),
  (50, 'PAYPAL TOPUP',                            'PayPal', false, null),
  (60, 'M-Shwari',                                'M-Shwari', false, null),
  (70, 'TRUEHOST',                                'Tech / Hosting', false, null),
  (90, '\| *[0-9]{5,}$',                          'Tech / Hosting', false, 'Any other paybill with a numeric account');

-- Category for one transaction: first matching rule, else Income / Received for money in,
-- Send money for people, Other for tills and shops.
create or replace function public.money_categorize(p_counterparty text, p_account text, p_kind text, p_direction text)
returns table (category text, routing boolean)
language plpgsql stable set search_path = public as $$
declare r record; subject text := coalesce(p_counterparty, '') || ' | ' || coalesce(p_account, '');
begin
  for r in select * from money_rules order by priority loop
    if subject ~* r.pattern then category := r.category; routing := r.routing; return next; return; end if;
  end loop;
  routing := false;
  if p_direction = 'in' then
    category := case when subject ~* 'BANK|PLC|SACCO' then 'Income' when subject ~* 'PAYPAL' then 'PayPal' else 'Received' end;
  elsif p_kind = 'sent' and p_account is null then category := 'Send money';
  else category := 'Other';
  end if;
  return next;
end $$;

-- Parse a Finance Payload (M-Pesa SMS, one per paragraph, any order) and insert new transactions.
-- Idempotent: the transaction code is unique per user, so an overlapping payload adds only what
-- is new. Returns counts and the codes it could not parse.
create or replace function public.money_ingest(p_payload text, p_subject text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
#variable_conflict use_variable
declare
  v_user uuid;
  msg text; m text[]; amt text; fee numeric; bal numeric; who text; acct text; kind text; dir text;
  ts timestamptz; d text; t text; code text; cat record;
  n_parsed int := 0; n_ins int := 0; n_skip int := 0; t_first timestamptz; t_last timestamptz;
  skipped text[] := '{}';
  num constant text := '([0-9][0-9,]*(?:\.[0-9]+)?)';
  dt constant text := '(\d{1,2}/\d{1,2}/\d{2})';
  tm constant text := '(\d{1,2}:\d{2} [AP]M)';
begin
  select s.user_id into v_user from money_settings s where s.is_owner limit 1;
  if v_user is null then raise exception 'money_settings has no owner'; end if;

  foreach msg in array regexp_split_to_array(regexp_replace(p_payload, '<br\s*/?>', E'\n', 'gi'), E'\n\\s*\n') loop
    msg := btrim(regexp_replace(msg, '\s+', ' ', 'g'));
    continue when msg !~ '^[A-Z0-9]{10} Confirmed';
    code := substring(msg from '^([A-Z0-9]{10})');
    who := null; acct := null; kind := null; dir := 'out'; amt := null;

    m := regexp_match(msg, 'Ksh' || num || ' sent to (.+?) for account (.+?) on ' || dt || ' at ' || tm);
    if m is not null then amt := m[1]; who := m[2]; acct := m[3]; d := m[4]; t := m[5]; kind := 'sent'; end if;
    if amt is null then
      m := regexp_match(msg, 'Ksh' || num || ' sent to (.+?) on ' || dt || ' at ' || tm);
      if m is not null then amt := m[1]; who := m[2]; d := m[3]; t := m[4]; kind := 'sent'; end if;
    end if;
    if amt is null then
      m := regexp_match(msg, 'Ksh' || num || ' paid to (.+?) on ' || dt || ' at ' || tm);
      if m is not null then amt := m[1]; who := m[2]; d := m[3]; t := m[4]; kind := 'paid'; end if;
    end if;
    if amt is null then
      m := regexp_match(msg, 'received Ksh' || num || ' from (.+?) on ' || dt || ' (?:at )?' || tm);
      if m is not null then amt := m[1]; who := m[2]; d := m[3]; t := m[4]; kind := 'received'; dir := 'in'; end if;
    end if;
    if amt is null then
      m := regexp_match(msg, 'M-Shwari loan has been approved on ' || dt || ' ' || tm || ' and Ksh' || num);
      if m is not null then d := m[1]; t := m[2]; amt := m[3]; who := 'M-Shwari loan'; kind := 'loan'; dir := 'in'; end if;
    end if;

    if amt is null then n_skip := n_skip + 1; skipped := skipped || code; continue; end if;
    n_parsed := n_parsed + 1;

    -- Names: drop phone numbers (full or masked), trailing dots, extra spaces.
    who := regexp_replace(who, '\s+', ' ', 'g');
    who := regexp_replace(who, '\s*0[0-9*]{9}$', '');
    who := btrim(regexp_replace(who, '\.$', ''));
    if acct is not null then
      acct := btrim(regexp_replace(acct, '\s+', ' ', 'g'));
      acct := regexp_replace(acct, '\S+@\S+', 'your account', 'g');   -- never store e-mail addresses
    end if;
    fee := coalesce(nullif(replace(substring(msg from 'Transaction cost, Ksh([0-9,]+\.[0-9]{2})'), ',', ''), '')::numeric, 0);
    bal := nullif(replace(substring(msg from 'New M-PESA balance is Ksh([0-9,]+\.[0-9]{2})'), ',', ''), '')::numeric;
    -- The SMS times are Nairobi wall-clock time.
    ts := (to_char(to_timestamp(d || ' ' || t, 'DD/MM/YY HH12:MI AM'), 'YYYY-MM-DD HH24:MI') || ' Africa/Nairobi')::timestamptz;

    select * into cat from money_categorize(who, acct, kind, dir);

    insert into money_tx (user_id, code, occurred_at, direction, kind, amount, fee, counterparty, account, category, routing, balance)
    values (v_user, code, ts, dir, kind, replace(amt, ',', '')::numeric, fee, who, acct, cat.category, cat.routing, bal)
    on conflict on constraint money_tx_user_id_code_key do nothing;
    if found then n_ins := n_ins + 1; end if;
    t_first := least(t_first, ts); t_last := greatest(t_last, ts);
  end loop;

  insert into money_runs (user_id, payload_subject, parsed, inserted, skipped, first_tx, last_tx, note)
  values (v_user, p_subject, n_parsed, n_ins, n_skip, t_first, t_last,
          case when n_skip > 0 then 'Unparsed codes: ' || array_to_string(skipped, ', ') end);

  return jsonb_build_object('parsed', n_parsed, 'inserted', n_ins, 'skipped', n_skip, 'skipped_codes', skipped,
                            'first_tx', t_first, 'last_tx', t_last);
end $$;

-- Re-apply the rules to stored transactions (after a rule change).
create or replace function public.money_recategorize()
returns integer language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update money_tx t set category = c.category, routing = c.routing
  from money_tx t2 cross join lateral money_categorize(t2.counterparty, t2.account, t2.kind, t2.direction) c
  where t2.id = t.id and (t.category, t.routing) is distinct from (c.category, c.routing);
  get diagnostics n = row_count; return n;
end $$;

revoke all on function public.money_ingest(text, text) from public, anon, authenticated;
revoke all on function public.money_recategorize() from public, anon, authenticated;

insert into public.money_settings (user_id) select id from auth.users order by created_at limit 1;   -- the owner (single-user app)
