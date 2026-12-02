-- Parser: "You bought KshN of airtime" (counted under Utilities).
do $do$ begin
  execute replace(pg_get_functiondef('public.money_ingest(text,text)'::regprocedure),
    E'    if amt is null then n_skip := n_skip + 1;',
    E'    if amt is null then\n      m := regexp_match(msg, ''You bought Ksh'' || num || '' of airtime on '' || dt || '' at '' || tm, ''i'');\n      if m is not null then amt := m[1]; d := m[2]; t := m[3]; who := ''Airtime''; kind := ''airtime''; end if;\n    end if;\n\n    if amt is null then n_skip := n_skip + 1;');
end $do$;
revoke all on function public.money_ingest(text, text) from public, anon, authenticated;
update public.money_rules set pattern = 'KPLC PREPAID|SAFARICOM POSTPAID|^Airtime' where pattern = 'KPLC PREPAID|SAFARICOM POSTPAID';
