-- Rule fixes applied during the November backfill.
update public.money_rules set category = 'Paybills', note = 'Unknown paybill/account payments' where priority = 90;
insert into public.money_rules (priority, pattern, category, routing, note) values
  (9,  'NAIVAS|CARREFOUR|QUICK ?MART', 'Shopping', false, 'Supermarkets, also those at fuel stations'),
  (41, 'DTB Account|KCB Paybill|Co-operative Bank|Coop Bank|Family Bank|NCBA|Stanbic|Absa Bank|I&M Bank', 'Savings', false, 'Transfers to/from own bank accounts'),
  (42, 'PROPERTIES|RENT', 'Rent & housing', false, 'Rent and property managers');
select public.money_recategorize();
