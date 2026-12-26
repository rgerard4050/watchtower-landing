-- PROPOSAL ONLY. Target mxfpeayghriqoctjzqlz.
-- Before running: enable approved integrations, deploy worker stopped, and
-- provision matching 32-byte scheduler token in Vault and the function environment.
-- Run once after manual authenticated smoke and internal log verification.
select cron.schedule('watchtower-business-index-website-staging', '13,43 * * * *', $job$
  select net.http_post(
    url := 'https://mxfpeayghriqoctjzqlz.supabase.co/functions/v1/business-index-website',
    headers := jsonb_build_object('Content-Type','application/json','Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='wt_business_index_scheduler')),
    body := '{}'::jsonb, timeout_milliseconds := 45000
  )
  where exists (select 1 from vault.decrypted_secrets where name='wt_business_index_scheduler'
                and length(decrypted_secret)>=43)
$job$);
