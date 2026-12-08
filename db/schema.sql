-- Aryx — database schema (Neon / Postgres)
-- Run this in the Neon SQL editor, or hit /api/init?secret=YOUR_INIT_SECRET once.

CREATE TABLE IF NOT EXISTS users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text UNIQUE NOT NULL,
  name           text,
  password_hash  text NOT NULL,
  email_verified boolean NOT NULL DEFAULT false,
  trial_ends_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS verification_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL,
  code_hash   text NOT NULL,
  attempts    int  NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  consumed    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_codes_email ON verification_codes (email);

-- Daily signal email alerts (api/alerts.js also creates these on first use)
CREATE TABLE IF NOT EXISTS signal_alerts (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  symbol text NOT NULL,                 -- Binance pair, e.g. BTCUSDT
  last_call text,                       -- buy | sell | hold — the call last emailed
  last_close bigint,                    -- close time (ms) of the last daily candle checked
  last_sent_at timestamptz,
  stop_px double precision,             -- safety stop from the last BUY email (stop-loss alert level)
  entry_px double precision,            -- daily close of that BUY
  exit_px double precision,             -- today's exit line (refreshed by the daily run)
  stop_set_at timestamptz,
  stop_hit_at timestamptz,              -- stop-loss alert sent for this trade
  exit_warned bigint,                   -- close time (ms) of the day an exit warning went out
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, symbol)
);
CREATE TABLE IF NOT EXISTS alerts_meta (
  k text PRIMARY KEY,                   -- throttles: 'cron', 'stops', 'test:<user id>'
  at timestamptz NOT NULL DEFAULT now()
);
