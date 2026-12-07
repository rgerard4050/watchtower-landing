begin;

alter table public.oas_service_orders
  drop constraint if exists oas_service_orders_sku_check;

alter table public.oas_service_orders
  add constraint oas_service_orders_sku_check
  check (sku in ('OAS-SVC-049-AUD','OAS-SVC-099-WBR','OAS-SVC-149-VBI','OAS-SVC-299-BAR'));

commit;
