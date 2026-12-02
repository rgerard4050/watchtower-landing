-- REVIEW CANDIDATE ONLY. Existing businesses schema must be verified first.
-- No destructive changes or changes to existing supplier/RLS permissions.
begin;
alter table public.businesses
  add column if not exists stripe_checkout_session_id text,
  add column if not exists billing_updated_at timestamptz,
  add column if not exists billing_event_created bigint,
  add column if not exists billing_event_rank integer,
  add column if not exists billing_purchased_tier text,
  add column if not exists billing_purchased_addons text[] not null default '{}',
  add column if not exists addons text[] not null default '{}',
  add column if not exists billing_checkout_attempt_id uuid,
  add column if not exists billing_checkout_request jsonb,
  add column if not exists billing_checkout_expires_at bigint;
alter table public.businesses alter column tier drop not null, alter column tier drop default;
grant select, update on public.businesses to service_role;
create unique index if not exists businesses_billing_auth_id_key on public.businesses(auth_id) where auth_id is not null;
create unique index if not exists businesses_stripe_customer_id_key on public.businesses(stripe_customer_id) where stripe_customer_id is not null;
create unique index if not exists businesses_stripe_subscription_id_key on public.businesses(stripe_subscription_id) where stripe_subscription_id is not null;
-- Protect financial columns without removing supplier/profile permissions.
create or replace function public.guard_business_billing_fields()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if current_user in ('anon','authenticated') then
    if tg_op='INSERT' then
      if new.tier is not null or coalesce(new.billing_status,'pending') <> 'pending'
         or new.stripe_customer_id is not null or new.stripe_subscription_id is not null
         or new.stripe_checkout_session_id is not null or new.billing_updated_at is not null
         or new.billing_event_created is not null or new.billing_event_rank is not null
         or new.billing_purchased_tier is not null or coalesce(cardinality(new.billing_purchased_addons),0)<>0
         or coalesce(cardinality(new.addons),0)<>0 or new.billing_checkout_attempt_id is not null
         or new.billing_checkout_request is not null or new.billing_checkout_expires_at is not null then
        raise exception 'Billing fields are service controlled' using errcode='42501';
      end if;
    elsif row(new.tier,new.billing_status,new.stripe_customer_id,new.stripe_subscription_id,
      new.stripe_checkout_session_id,new.billing_updated_at,new.billing_event_created,new.billing_event_rank,
      new.billing_purchased_tier,new.billing_purchased_addons,new.addons,new.billing_checkout_attempt_id,
      new.billing_checkout_request,new.billing_checkout_expires_at)
      is distinct from row(old.tier,old.billing_status,old.stripe_customer_id,old.stripe_subscription_id,
      old.stripe_checkout_session_id,old.billing_updated_at,old.billing_event_created,old.billing_event_rank,
      old.billing_purchased_tier,old.billing_purchased_addons,old.addons,old.billing_checkout_attempt_id,
      old.billing_checkout_request,old.billing_checkout_expires_at) then
      raise exception 'Billing fields are service controlled' using errcode='42501';
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists guard_business_billing_fields on public.businesses;
create trigger guard_business_billing_fields before insert or update on public.businesses
  for each row execute function public.guard_business_billing_fields();

create or replace function public.reserve_business_checkout(p_auth_id uuid,p_request jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.businesses%rowtype; v_now bigint := floor(extract(epoch from clock_timestamp()));
begin
  if p_auth_id is null or p_request is null or jsonb_typeof(p_request)<>'object' then raise exception 'Invalid checkout request'; end if;
  select * into b from public.businesses where auth_id=p_auth_id for update;
  if not found then return jsonb_build_object('status','missing'); end if;
  if b.billing_status in ('active','trialing','payment_pending','past_due','unpaid','paused','incomplete')
     or (b.stripe_subscription_id is not null and coalesce(b.billing_status,'') not in ('canceled','incomplete_expired')) then
    return jsonb_build_object('status','blocked');
  end if;
  if b.billing_checkout_attempt_id is not null then
    if coalesce(b.billing_checkout_expires_at,0)<=v_now then return jsonb_build_object('status','reconcile'); end if;
    if b.billing_checkout_request is distinct from p_request then return jsonb_build_object('status','conflict'); end if;
  else
    update public.businesses set billing_checkout_attempt_id=gen_random_uuid(),
      billing_checkout_request=p_request,billing_checkout_expires_at=v_now+7200 where id=b.id returning * into b;
  end if;
  return jsonb_build_object('status','reserved','business_id',b.id,'customer_id',b.stripe_customer_id,
    'attempt_id',b.billing_checkout_attempt_id,'expires_at',b.billing_checkout_expires_at);
end; $$;
revoke all on function public.reserve_business_checkout(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.reserve_business_checkout(uuid,jsonb) to service_role;
create table if not exists public.stripe_webhook_events (
  event_id text primary key,
  event_type text not null,
  stripe_created_at timestamptz not null,
  processing_status text not null check (processing_status in ('processing','processed')),
  processed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.stripe_webhook_events enable row level security;
revoke all on public.stripe_webhook_events from public, anon, authenticated;
grant select, insert, update on public.stripe_webhook_events to service_role;
do $$ begin
  if exists(select 1 from public.stripe_webhook_events where processing_status<>'processed') then
    raise exception 'Reconcile old in-progress Stripe receipts before installing atomic handler';
  end if;
end $$;

create or replace function public.apply_business_billing_event(
  p_event_id text, p_event_type text, p_created bigint,
  p_business_id uuid, p_customer_id text, p_subscription_id text, p_patch jsonb
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  b public.businesses%rowtype;
  v_kind text := p_patch->>'kind';
  v_status text := p_patch->>'status';
  v_paid boolean := coalesce((p_patch->>'paid')::boolean,false);
  v_rank integer;
  v_tier text;
  v_addons text[];
  v_reconcile boolean := false;
  n integer;
begin
  if p_event_id is null or p_created is null or p_created < 0
     or (v_kind <> 'expired' and (p_customer_id is null or p_subscription_id is null)) then
    raise exception 'Invalid billing event';
  end if;
  -- One transaction: either the receipt and state update both commit or neither does.
  insert into public.stripe_webhook_events(event_id,event_type,stripe_created_at,processing_status,processed_at)
  values(p_event_id,p_event_type,to_timestamp(p_created),'processed',now())
  on conflict(event_id) do nothing;
  get diagnostics n = row_count;
  if n = 0 then return 'duplicate'; end if;
  if v_kind = 'expired' then
    update public.businesses set billing_checkout_attempt_id=null,billing_checkout_request=null,billing_checkout_expires_at=null
      where id=p_business_id and billing_checkout_attempt_id::text=(p_patch->>'attempt_id')
        and stripe_checkout_session_id is distinct from (p_patch->>'session_id')
        and coalesce(billing_status,'pending') not in ('active','trialing','payment_pending');
    get diagnostics n=row_count;
    return case when n=1 then 'applied' else 'ignored' end;
  end if;
  if v_kind = 'checkout' then
    select * into b from public.businesses where id=p_business_id for update;
    if not found then raise exception 'Unknown business checkout'; end if;
    if b.billing_event_created is not null and p_created<b.billing_event_created then return 'stale'; end if;
    if p_patch->>'attempt_id' is not null and b.billing_checkout_attempt_id::text is distinct from p_patch->>'attempt_id' then
      return 'stale';
    end if;
    if p_patch->>'attempt_id' is null or b.billing_checkout_request is null then return 'ignored'; end if;
    if b.stripe_customer_id is not null and b.stripe_customer_id <> p_customer_id then
      raise exception 'Customer mismatch';
    end if;
    if b.stripe_subscription_id is not null and b.stripe_subscription_id <> p_subscription_id
       and coalesce(b.billing_status,'') not in ('canceled','incomplete_expired') then
      raise exception 'Subscription mismatch';
    end if;
    v_tier := p_patch->>'purchased_tier';
    select coalesce(array_agg(value),'{}'::text[]) into v_addons
      from jsonb_array_elements_text(p_patch->'purchased_addons');
    if v_tier is null or v_tier not in ('Signal','Enforcer','Sentinel')
       or not(v_addons <@ array['boost','featured']::text[])
       or p_patch->>'session_id' is null then raise exception 'Invalid purchased plan'; end if;
    if b.billing_checkout_request->>'tier' is distinct from v_tier
       or b.billing_checkout_request->>'interval' is distinct from (p_patch->>'purchased_interval')
       or b.billing_checkout_request->'addons' is distinct from to_jsonb(v_addons)
       or b.billing_checkout_request->'prices' is distinct from (p_patch->'purchased_prices') then
      raise exception 'Purchased plan does not match server reservation';
    end if;
  elsif v_kind in ('invoice','status') then
    select * into b from public.businesses
      where stripe_customer_id=p_customer_id and stripe_subscription_id=p_subscription_id for update;
    if not found then return 'ignored'; end if;
    v_tier := b.billing_purchased_tier;
    v_addons := b.billing_purchased_addons;
    if v_kind='invoice' and v_paid and (b.billing_checkout_request->'prices' is distinct from (p_patch->'purchased_prices') or b.billing_checkout_request is null) then
      v_paid := false; v_status := 'payment_pending'; v_reconcile := true;
    end if;
  else raise exception 'Unknown billing event kind';
  end if;
  if v_status not in ('active','payment_pending','payment_failed','past_due','canceled','unpaid','paused','incomplete','incomplete_expired')
     or v_status is null or v_paid <> (v_status='active') then raise exception 'Invalid billing status'; end if;
  -- Same-second conflicts resolve conservatively: revocation beats paid,
  -- paid beats an unpaid Checkout completion. Equal rank is idempotently stale.
  v_rank := case when v_status='canceled' then 4 when v_reconcile then 3 when v_status not in ('active','payment_pending') then 3
                  when v_status='active' then 2 else 1 end;
  if b.billing_event_created is not null and
     (p_created < b.billing_event_created or
      (p_created=b.billing_event_created and v_rank<=coalesce(b.billing_event_rank,0))) then return 'stale'; end if;
  if b.billing_status in ('canceled','incomplete_expired') and b.stripe_subscription_id=p_subscription_id and v_status<>b.billing_status then return 'stale'; end if;
  if v_paid and (v_tier is null or v_tier not in ('Signal','Enforcer','Sentinel')) then
    raise exception 'No verified purchase to restore';
  end if;
  update public.businesses set
    stripe_customer_id=p_customer_id, stripe_subscription_id=p_subscription_id,
    stripe_checkout_session_id=case when v_kind='checkout' then p_patch->>'session_id' else stripe_checkout_session_id end,
    billing_status=v_status, tier=case when v_paid then v_tier else null end,
    addons=case when v_paid then v_addons else '{}'::text[] end,
    billing_purchased_tier=v_tier,billing_purchased_addons=v_addons,
    billing_event_created=p_created,billing_event_rank=v_rank,billing_updated_at=now(),
    billing_checkout_attempt_id=case when v_status in ('canceled','incomplete_expired') then null else billing_checkout_attempt_id end,
    billing_checkout_request=case when v_status in ('canceled','incomplete_expired') then null else billing_checkout_request end,
    billing_checkout_expires_at=case when v_status in ('canceled','incomplete_expired') then null else billing_checkout_expires_at end
  where id=b.id;
  return 'applied';
end;
$$;
revoke all on function public.apply_business_billing_event(text,text,bigint,uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.apply_business_billing_event(text,text,bigint,uuid,text,text,jsonb) to service_role;
-- Existing operator and supplier permissions are unchanged; the trigger guards
-- financial fields even if older table-wide INSERT grants remain.
commit;
