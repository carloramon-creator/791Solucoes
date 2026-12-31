-- Cron a cada 1 minuto para disparar Web Push em segundo plano (novos tenants, chat de tenants e tickets)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'push_poll_cron_secret') THEN
    PERFORM vault.create_secret(
      encode(gen_random_bytes(32), 'hex'),
      'push_poll_cron_secret',
      'Segredo interno para o pg_cron chamar /api/system/cron/push-poll'
    );
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.push_poll_secret_ok(p_secret text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_expected text;
BEGIN
  IF p_secret IS NULL OR length(p_secret) < 32 THEN
    RETURN false;
  END IF;
  SELECT decrypted_secret INTO v_expected
  FROM vault.decrypted_secrets
  WHERE name = 'push_poll_cron_secret'
  LIMIT 1;
  RETURN v_expected IS NOT NULL AND p_secret = v_expected;
END;
$$;

REVOKE ALL ON FUNCTION public.push_poll_secret_ok(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_poll_secret_ok(text) TO service_role;

CREATE OR REPLACE FUNCTION public.request_push_poll()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.holding_push_subscriptions LIMIT 1) THEN
    PERFORM net.http_post(
      url := 'https://admin.791solucoes.com.br/api/system/cron/push-poll',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-push-poll-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'push_poll_cron_secret' LIMIT 1)
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 55000
    );
  END IF;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'push-notifications-poll') THEN
    PERFORM cron.schedule('push-notifications-poll', '* * * * *', 'select public.request_push_poll()');
  END IF;
END $$;
