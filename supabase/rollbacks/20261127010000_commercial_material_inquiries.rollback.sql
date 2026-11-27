-- Stop submissions and preserve previously received inquiries.
begin;
revoke insert, select on public.commercial_material_inquiries from service_role;
commit;
