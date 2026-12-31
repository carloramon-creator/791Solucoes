-- Substitui o polling de 1 minuto por triggers em tempo real via pg_net
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'push-notifications-poll') THEN
    PERFORM cron.unschedule('push-notifications-poll');
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'push_webhook_secret') THEN
    PERFORM vault.create_secret(
      encode(gen_random_bytes(32), 'hex'),
      'push_webhook_secret',
      'Segredo compartilhado para triggers em tempo real chamarem /api/webhooks/push-events'
    );
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.push_webhook_secret_ok(p_secret text)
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
  WHERE name = 'push_webhook_secret'
  LIMIT 1;
  RETURN v_expected IS NOT NULL AND p_secret = v_expected;
END;
$$;

REVOKE ALL ON FUNCTION public.push_webhook_secret_ok(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_webhook_secret_ok(text) TO service_role;

CREATE OR REPLACE FUNCTION public.notify_holding_push_webhook()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_secret text;
  v_event text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.holding_push_subscriptions LIMIT 1) THEN
    RETURN NEW;
  END IF;

  v_event := TG_ARGV[0];

  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'push_webhook_secret'
  LIMIT 1;

  IF v_secret IS NULL THEN
    RETURN NEW;
  END IF;

  BEGIN
    PERFORM net.http_post(
      url := 'https://admin.791solucoes.com.br/api/webhooks/push-events',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-push-webhook-secret', v_secret
      ),
      body := jsonb_build_object(
        'event', v_event,
        'record', to_jsonb(NEW)
      ),
      timeout_milliseconds := 10000
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_holding_push_new_ticket ON public.support_tickets;
CREATE TRIGGER trg_holding_push_new_ticket
  AFTER INSERT ON public.support_tickets
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_holding_push_webhook('new_ticket');

DROP TRIGGER IF EXISTS trg_holding_push_new_ticket_message ON public.support_ticket_messages;
CREATE TRIGGER trg_holding_push_new_ticket_message
  AFTER INSERT ON public.support_ticket_messages
  FOR EACH ROW
  WHEN (NEW.origin = 'tenant')
  EXECUTE FUNCTION public.notify_holding_push_webhook('new_ticket_message');
