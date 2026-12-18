-- Leitura diária de extratos e faturas (Edge Function ingest), 07:30 America/Sao_Paulo.
select cron.schedule(
  'ingest-daily',
  '30 10 * * *',
  $$
  select net.http_post(
    url := 'https://vhofmefbhtetyzuujelq.supabase.co/functions/v1/ingest',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'project_service_role_key')
    ),
    body := '{}'::jsonb
  ) as request_id;
  $$
) where not exists (select 1 from cron.job where jobname = 'ingest-daily');
