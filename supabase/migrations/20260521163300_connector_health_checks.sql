CREATE TABLE IF NOT EXISTS public.connector_health_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connector_type text NOT NULL CHECK (connector_type IN ('mcp', 'llm')),
  connector_id uuid NOT NULL,
  name text NOT NULL,
  status text NOT NULL CHECK (status IN ('connected', 'idle', 'slow', 'failed')),
  ok boolean NOT NULL DEFAULT false,
  latency_ms integer,
  error_message text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  checked_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid
);

CREATE INDEX IF NOT EXISTS idx_connector_health_checks_lookup
  ON public.connector_health_checks(connector_type, connector_id, checked_at DESC);

CREATE INDEX IF NOT EXISTS idx_connector_health_checks_user
  ON public.connector_health_checks(user_id, checked_at DESC);
