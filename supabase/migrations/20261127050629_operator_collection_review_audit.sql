-- Operator review records decisions without changing the staged record or routing.
begin;

create table public.operator_collection_reviews (
  id uuid primary key,
  collection_id uuid not null references public.scan_collections(id),
  operator_user_id uuid not null,
  decision text not null check (decision in (
    'approve', 'reject', 'hold', 'request_evidence', 'request_valuation', 'flag_duplicate', 'flag_safety'
  )),
  reason text not null check (length(btrim(reason)) between 1 and 1000),
  final_photo_reviewed boolean not null,
  created_at timestamptz not null default now()
);
create index operator_collection_reviews_history_idx
  on public.operator_collection_reviews(collection_id, created_at desc, id);
alter table public.operator_collection_reviews enable row level security;
revoke all on table public.operator_collection_reviews from public, anon, authenticated, service_role;
grant select on table public.operator_collection_reviews to service_role;

create function public.operator_record_collection_review(
  p_operator_id uuid, p_collection_id uuid, p_request_id uuid, p_decision text, p_reason text, p_final_photo_reviewed boolean
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.scan_collections%rowtype;
  review public.operator_collection_reviews%rowtype;
begin
  if coalesce(auth.jwt()->>'role', '') <> 'service_role'
    or not exists (select 1 from public.operators where id = p_operator_id) then
    raise exception using errcode = '42501', message = 'Operator access is required.';
  end if;
  if p_request_id is null or p_final_photo_reviewed is null
    or coalesce(length(btrim(p_reason)), 0) not between 1 and 1000
    or coalesce(p_decision, '') not in (
      'approve', 'reject', 'hold', 'request_evidence', 'request_valuation', 'flag_duplicate', 'flag_safety'
    ) then
    raise exception using errcode = '22023', message = 'Choose a review decision and enter a reason.';
  end if;
  select * into c from public.scan_collections where id = p_collection_id for update;
  if not found or c.status <> 'STAGED_LOCKED' then
    raise exception using errcode = '55000', message = 'Only a locked collection can be reviewed.';
  end if;
  if p_decision = 'approve' and (p_final_photo_reviewed is not true or not exists (
    select 1 from storage.objects where bucket_id = 'collection-evidence' and name = c.final_staging_photo_path
  )) then
    raise exception using errcode = '55000', message = 'Review the stored final staging photo before approving.';
  end if;
  insert into public.operator_collection_reviews(id, collection_id, operator_user_id, decision, reason, final_photo_reviewed)
  values (p_request_id, c.id, p_operator_id, p_decision, btrim(p_reason), p_final_photo_reviewed)
  on conflict (id) do nothing
  returning * into review;
  if not found then
    select * into review from public.operator_collection_reviews where id = p_request_id;
    if review.collection_id is distinct from c.id or review.operator_user_id is distinct from p_operator_id
      or review.decision is distinct from p_decision or review.reason is distinct from btrim(p_reason)
      or review.final_photo_reviewed is distinct from p_final_photo_reviewed then
      raise exception using errcode = '23505', message = 'Review request ID was used for another decision.';
    end if;
  end if;
  return to_jsonb(review);
end $$;
revoke all on function public.operator_record_collection_review(uuid, uuid, uuid, text, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.operator_record_collection_review(uuid, uuid, uuid, text, text, boolean) to service_role;

notify pgrst, 'reload schema';
commit;
