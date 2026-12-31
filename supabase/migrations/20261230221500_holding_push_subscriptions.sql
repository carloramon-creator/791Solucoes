CREATE TABLE IF NOT EXISTS public.holding_push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  user_email text NOT NULL,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  notify_chat boolean NOT NULL DEFAULT true,
  notify_ticket boolean NOT NULL DEFAULT true,
  notify_subscription boolean NOT NULL DEFAULT true,
  notify_payment boolean NOT NULL DEFAULT true,
  last_notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_holding_push_subscriptions_user_email
  ON public.holding_push_subscriptions (user_email);

ALTER TABLE public.holding_push_subscriptions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'holding_push_subscriptions'
      AND policyname = 'holding_push_subscriptions_service_only'
  ) THEN
    CREATE POLICY holding_push_subscriptions_service_only
      ON public.holding_push_subscriptions
      FOR ALL
      USING (false)
      WITH CHECK (false);
  END IF;
END $$;
