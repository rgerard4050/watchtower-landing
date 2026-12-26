-- Staging only. Stops the approved Business Index cron job and preserves its history.
select cron.unschedule(jobid)
from cron.job where jobname = 'watchtower-business-index-website-staging';
-- Confirm no rows remain for this job before disabling the worker.
select jobid, active from cron.job
where jobname = 'watchtower-business-index-website-staging';
