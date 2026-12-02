-- Exercises the real PostgreSQL transaction and role boundary.
set role authenticated;
set request.jwt.claim.sub='22222222-2222-4222-8222-222222222222';
update public.businesses set notes='Owner profile update preserved' where id='11111111-1111-4111-8111-111111111111';
do $$ begin
  begin
    update public.businesses set tier='Sentinel',billing_status='active' where id='11111111-1111-4111-8111-111111111111';
    raise exception 'Unauthorized billing update unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.apply_business_billing_event('forged','checkout.session.completed',1000,null,null,null,'{}');
    raise exception 'Unauthorized billing RPC unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.stripe_webhook_events;
    raise exception 'Unauthorized event ledger read unexpectedly allowed';
  exception when insufficient_privilege then null; end;
  begin
    perform public.reserve_business_checkout('22222222-2222-4222-8222-222222222222','{}');
    raise exception 'Unauthorized checkout RPC unexpectedly allowed';
  exception when insufficient_privilege then null; end;
end $$;
set request.jwt.claim.sub='33333333-3333-4333-8333-333333333333';
do $$ begin
  begin
    insert into public.businesses(id,auth_id,business_name,tier,billing_status)
    values('44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333','Forged','Sentinel','active');
    raise exception 'Unauthorized billing insert unexpectedly allowed';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role service_role;
do $$
declare
  bid uuid:='11111111-1111-4111-8111-111111111111';
  uid uuid:='22222222-2222-4222-8222-222222222222';
  req jsonb:='{"tier":"Enforcer","interval":"monthly","addons":["boost"],"prices":["price_boost","price_fixture"]}';
  r jsonb; a text; a2 text; x text; payload jsonb; b public.businesses%rowtype;
begin
  r:=public.reserve_business_checkout(uid,req);
  if r->>'status'<>'reserved' then raise exception 'Expected checkout reservation: %',r; end if;
  a:=r->>'attempt_id';
  if public.reserve_business_checkout(uid,req) is distinct from r then raise exception 'Reservation not idempotent'; end if;
  if public.reserve_business_checkout(uid,'{"tier":"Sentinel"}')->>'status'<>'conflict' then raise exception 'Independent checkout not blocked'; end if;
  payload:=jsonb_build_object('kind','checkout','session_id','cs_fixture','attempt_id',a,'purchased_tier','Enforcer','purchased_interval','monthly','purchased_addons',jsonb_build_array('boost'),'purchased_prices',jsonb_build_array('price_boost','price_fixture'),'status','active','paid',true);
  begin
    perform public.apply_business_billing_event('evt_wrong_price','checkout.session.completed',1000,bid,'cus_fixture','sub_fixture',
      jsonb_set(payload,'{purchased_prices}','["price_wrong"]'));
    raise exception 'Wrong Stripe price unexpectedly accepted';
  exception when raise_exception then
    if sqlerrm<>'Purchased plan does not match server reservation' then raise; end if;
  end;
  if exists(select 1 from public.stripe_webhook_events where event_id='evt_wrong_price') then raise exception 'Invalid price stranded event receipt'; end if;
  x:=public.apply_business_billing_event('evt_paid','checkout.session.completed',1000,bid,'cus_fixture','sub_fixture',payload);
  if x<>'applied' then raise exception 'Paid checkout not applied: %',x; end if;
  select * into b from public.businesses where id=bid;
  if b.tier is distinct from 'Enforcer' or b.billing_status is distinct from 'active' or b.addons is distinct from array['boost'] or not b.is_supplier or b.notes<>'Owner profile update preserved' then raise exception 'Paid entitlement or supplier preservation failed'; end if;
  if public.reserve_business_checkout(uid,req)->>'status'<>'blocked' then raise exception 'Active duplicate checkout not blocked'; end if;
  if public.apply_business_billing_event('evt_paid','checkout.session.completed',1000,bid,'cus_fixture','sub_fixture',payload)<>'duplicate' then raise exception 'Replay not deduplicated'; end if;
  if public.apply_business_billing_event('evt_old','invoice.payment_failed',999,null,'cus_fixture','sub_fixture','{"kind":"invoice","status":"past_due","paid":false}')<>'stale' then raise exception 'Older event not rejected'; end if;
  if public.apply_business_billing_event('evt_fail','invoice.payment_failed',1000,null,'cus_fixture','sub_fixture','{"kind":"invoice","status":"past_due","paid":false}')<>'applied' then raise exception 'Same-second failure did not win'; end if;
  select * into b from public.businesses where id=bid;
  if b.tier is not null or b.billing_status<>'past_due' then raise exception 'Failure did not revoke'; end if;
  if public.apply_business_billing_event('evt_retry_paid','invoice.payment_succeeded',1001,null,'cus_fixture','sub_fixture','{"kind":"invoice","status":"active","paid":true,"purchased_prices":["price_boost","price_fixture"]}')<>'applied' then raise exception 'Renewal not restored'; end if;
  select * into b from public.businesses where id=bid;
  if b.tier is distinct from 'Enforcer' or b.addons is distinct from array['boost'] then raise exception 'Original purchased tier not restored'; end if;
  if public.apply_business_billing_event('evt_cancel','customer.subscription.deleted',1002,null,'cus_fixture','sub_fixture','{"kind":"status","status":"canceled","paid":false}')<>'applied' then raise exception 'Cancel not applied'; end if;
  if public.apply_business_billing_event('evt_late_paid','invoice.payment_succeeded',1003,null,'cus_fixture','sub_fixture','{"kind":"invoice","status":"active","paid":true,"purchased_prices":["price_boost","price_fixture"]}')<>'stale' then raise exception 'Canceled subscription reactivated'; end if;
  r:=public.reserve_business_checkout(uid,req);
  if r->>'status'<>'reserved' or r->>'attempt_id'=a then raise exception 'Canceled business cannot reserve fresh checkout'; end if;
  a2:=r->>'attempt_id';
  update public.businesses set billing_checkout_expires_at=0 where id=bid;
  if public.reserve_business_checkout(uid,req)->>'status'<>'reconcile' then raise exception 'Expired local reservation silently replaced'; end if;
  if public.apply_business_billing_event('evt_expired_old','checkout.session.expired',1004,bid,null,null,jsonb_build_object('kind','expired','attempt_id',a,'session_id','cs_fixture'))<>'ignored' then raise exception 'Old expiry cleared new reservation'; end if;
  if public.apply_business_billing_event('evt_expired','checkout.session.expired',1005,bid,null,null,jsonb_build_object('kind','expired','attempt_id',a2,'session_id','cs_expired'))<>'applied' then raise exception 'Verified expiry did not release reservation'; end if;
  r:=public.reserve_business_checkout(uid,req); a2:=r->>'attempt_id';
  payload:=jsonb_build_object('kind','checkout','session_id','cs_new','attempt_id',a2,'purchased_tier','Invalid','purchased_interval','monthly','purchased_addons',jsonb_build_array('boost'),'purchased_prices',jsonb_build_array('price_boost','price_fixture'),'status','active','paid',true);
  begin
    perform public.apply_business_billing_event('evt_atomic','checkout.session.completed',1006,bid,'cus_fixture','sub_new',payload);
    raise exception 'Invalid plan unexpectedly applied';
  exception when raise_exception then
    if sqlerrm<>'Invalid purchased plan' then raise; end if;
  end;
  if exists(select 1 from public.stripe_webhook_events where event_id='evt_atomic') then raise exception 'Failed atomic event stranded a receipt'; end if;
  payload:=jsonb_set(payload,'{purchased_tier}','"Enforcer"');
  if public.apply_business_billing_event('evt_atomic','checkout.session.completed',1006,bid,'cus_fixture','sub_new',payload)<>'applied' then raise exception 'Failed event cannot retry'; end if;
  if public.apply_business_billing_event('evt_wrong_subscription','invoice.payment_failed',1007,null,'cus_fixture','sub_fixture','{"kind":"invoice","status":"past_due","paid":false}')<>'ignored' then raise exception 'Old subscription affected new one'; end if;
  select * into b from public.businesses where id=bid;
  if b.billing_status<>'active' or b.stripe_subscription_id<>'sub_new' then raise exception 'Final billing state incorrect'; end if;
  if public.apply_business_billing_event('evt_changed_price','invoice.payment_succeeded',1008,null,'cus_fixture','sub_new',
     '{"kind":"invoice","status":"active","paid":true,"purchased_prices":["price_wrong"]}')<>'applied' then raise exception 'Changed invoice plan not reconciled'; end if;
  select * into b from public.businesses where id=bid;
  if b.billing_status<>'payment_pending' or b.tier is not null then raise exception 'Unexpected plan change retained privileges'; end if;
  if public.apply_business_billing_event('evt_verified_price','invoice.payment_succeeded',1009,null,'cus_fixture','sub_new',
     '{"kind":"invoice","status":"active","paid":true,"purchased_prices":["price_boost","price_fixture"]}')<>'applied' then raise exception 'Verified invoice plan did not restore'; end if;
  select * into b from public.businesses where id=bid;
  if b.billing_status<>'active' or b.tier is distinct from 'Enforcer' then raise exception 'Verified invoice restore failed'; end if;
  raise notice 'PASS: real PostgreSQL atomic billing, access controls, supplier preservation, reservation, ordering, retry and subscription isolation';
end $$;
reset role;
