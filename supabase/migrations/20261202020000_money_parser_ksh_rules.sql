-- Parser: amounts written "KSH" as well as "Ksh" (Paystack and some tills), and more payee rules.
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

    m := regexp_match(msg, 'Ksh' || num || ' sent to (.+?) for account (.+?) on ' || dt || ' at ' || tm, 'i');
    if m is not null then amt := m[1]; who := m[2]; acct := m[3]; d := m[4]; t := m[5]; kind := 'sent'; end if;
    if amt is null then
      m := regexp_match(msg, 'Ksh' || num || ' sent to (.+?) on ' || dt || ' at ' || tm, 'i');
      if m is not null then amt := m[1]; who := m[2]; d := m[3]; t := m[4]; kind := 'sent'; end if;
    end if;
    if amt is null then
      m := regexp_match(msg, 'Ksh' || num || ' paid to (.+?) on ' || dt || ' at ' || tm, 'i');
      if m is not null then amt := m[1]; who := m[2]; d := m[3]; t := m[4]; kind := 'paid'; end if;
    end if;
    if amt is null then
      m := regexp_match(msg, 'received Ksh' || num || ' from (.+?) on ' || dt || ' (?:at )?' || tm, 'i');
      if m is not null then amt := m[1]; who := m[2]; d := m[3]; t := m[4]; kind := 'received'; dir := 'in'; end if;
    end if;
    if amt is null then
      m := regexp_match(msg, 'M-Shwari loan has been approved on ' || dt || ' ' || tm || ' and Ksh' || num, 'i');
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
    fee := coalesce(nullif(replace((regexp_match(msg, 'Transaction cost, Ksh([0-9,]+\.[0-9]{2})', 'i'))[1], ',', ''), '')::numeric, 0);
    bal := nullif(replace((regexp_match(msg, 'New M-PESA balance is Ksh([0-9,]+\.[0-9]{2})', 'i'))[1], ',', ''), '')::numeric;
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

revoke all on function public.money_ingest(text, text) from public, anon, authenticated;

-- More payees seen in November 2026. PARKNGO and the mall parking tills are parking, not food.
update public.money_rules set category = 'Transport & parking', note = 'Parking (was Food in the plan)' where pattern = 'PARKNGO';
insert into public.money_rules (priority, pattern, category, routing, note) values
  (11, 'SHELL |SERVICE STATION|RUBIS|ASTROL|OLA ENERGY|^TOTAL ', 'Fuel', false, 'Fuel stations'),
  (14, 'BURGER|SAMOSA|BUTCHERY|RESTAURANT|CAFE|JAVA|KFC|PIZZA|CHICKEN|HOTEL|EATERY|KITCHEN', 'Food', false, null),
  (15, 'CARREFOUR|NAIVAS|QUICKMART|QUICK MART|CHANDARANA|MAJID|CHINA SQUARE|SUPERMARKET|MINI ?MART', 'Shopping', false, 'Supermarkets and stores'),
  (16, 'LIQUOR|WINES|SPIRITS|BAR & ', 'Drinks', false, null),
  (17, 'PARKING|Unicity Mall|\| *KBL[0-9]', 'Transport & parking', false, 'Mall and city parking'),
  (18, 'UBER|BOLT|LITTLE CAB', 'Transport & parking', false, null),
  (71, 'ORACLE|GOOGLE|APPLE\.COM|NETFLIX|SPOTIFY|OPENAI|ANTHROPIC|GITHUB|VERCEL|HOSTINGER', 'Tech / Hosting', false, 'Card and online subscriptions'),
  (72, 'PAYSTACK', 'Business', false, 'Payments for his own businesses');
select public.money_recategorize();
