-- Contains reviewed valuation inputs only. Existing inventory and payout records remain authoritative.
begin;

create table public.resident_capture_valuation_inputs (
  id uuid primary key default gen_random_uuid(),
  capture_id uuid not null,
  collection_id uuid not null references public.scan_collections(id),
  resident_user_id uuid not null references auth.users(id),
  image_sha256 text not null check (image_sha256 ~ '^[0-9a-f]{64}$'),
  additional_image_sha256 text check (additional_image_sha256 ~ '^[0-9a-f]{64}$' and additional_image_sha256 <> image_sha256),
  approved_by uuid not null references public.operators(id),
  buyer_rate jsonb not null check (
    jsonb_typeof(buyer_rate) = 'object' and buyer_rate->>'sourceType' is not distinct from 'confirmed_buyer_quote'
  ),
  measurement jsonb not null check (
    jsonb_typeof(measurement) = 'object' and coalesce(measurement->>'weightBasis', '') in ('verified_scale', 'verified_buyer_scale')
  ),
  recovery_costs jsonb not null check (jsonb_typeof(recovery_costs) = 'object'),
  approved_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > approved_at),
  check (revoked_at is null or revoked_at >= approved_at)
);
create unique index resident_capture_valuation_unrevoked
on public.resident_capture_valuation_inputs(collection_id, capture_id) where revoked_at is null;
alter table public.resident_capture_valuation_inputs enable row level security;
revoke all on public.resident_capture_valuation_inputs from public, anon, authenticated, service_role;
grant select on public.resident_capture_valuation_inputs to service_role;

create function public.preserve_resident_valuation_input()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' or old.revoked_at is not null
    or new.revoked_at is null
    or (to_jsonb(old) - 'revoked_at') is distinct from (to_jsonb(new) - 'revoked_at') then
    raise exception using errcode = '55000', message = 'Approved valuation inputs can only be revoked.';
  end if;
  return new;
end $$;
revoke all on function public.preserve_resident_valuation_input() from public, anon, authenticated, service_role;
create trigger preserve_resident_valuation_input before update or delete
on public.resident_capture_valuation_inputs for each row execute function public.preserve_resident_valuation_input();

create function public.resident_capture_approved_valuation(
  p_resident_user_id uuid, p_collection_id uuid, p_capture_id uuid, p_image_hash text, p_additional_hash text
)
returns jsonb language sql stable set search_path = '' as $$
  select to_jsonb(v)
  from public.resident_capture_valuation_inputs v
  join public.scan_collections c on c.id = v.collection_id and c.resident_user_id = v.resident_user_id
  where v.resident_user_id = p_resident_user_id and v.collection_id = p_collection_id and v.capture_id = p_capture_id
    and v.image_sha256 = p_image_hash and v.additional_image_sha256 is not distinct from p_additional_hash
    and v.approved_at <= now() and v.expires_at > now() and v.revoked_at is null;
$$;
revoke all on function public.resident_capture_approved_valuation(uuid,uuid,uuid,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.resident_capture_approved_valuation(uuid,uuid,uuid,text,text) to service_role;

create or replace function public.resident_collection_release_gross(p_collection_id uuid)
returns numeric language sql stable set search_path = '' as $$
  select coalesce(sum(i.estimated_value_high), 0)
  from public.scan_collection_items i
  join public.scan_collections c on c.id = i.collection_id
  join public.scan_capture_analyses a on a.capture_id = i.client_item_id
    and a.resident_user_id = c.resident_user_id and a.status = 'ANALYZED'
    and a.analysis->>'analysisId' = i.analysis_id::text
    and a.analysis->>'residentUserId' = c.resident_user_id::text
    and a.analysis->>'imageSha256' ~ '^[0-9a-f]{64}$'
  where i.collection_id = p_collection_id
    and i.status = 'accepted' and i.evidence_status = 'attached'
    and a.analysis->>'valuationStatus' = 'approved'
    and (not a.analysis ? 'approvedAcquisition' or exists (
      select 1
      from public.resident_capture_valuation_inputs v
      where v.collection_id = c.id and v.capture_id = i.client_item_id and v.resident_user_id = c.resident_user_id
        and v.id::text = a.analysis#>>'{approvedAcquisition,approvalId}'
        and v.image_sha256 = a.analysis->>'imageSha256'
        and v.additional_image_sha256 is not distinct from a.analysis->>'additionalImageSha256'
        and v.approved_at <= now() and v.expires_at > now() and v.revoked_at is null
    ));
$$;
notify pgrst, 'reload schema';
commit;
