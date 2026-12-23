/* The database schema. Every statement is safe to run repeatedly, so this
   is used both by /api/init and automatically by db.js the first time a
   query finds a table missing — a fresh Neon database works without
   anyone having to call /api/init first. */
async function createSchema(sql) {
  await sql`CREATE TABLE IF NOT EXISTS users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text UNIQUE NOT NULL,
    name text,
    password_hash text NOT NULL,
    email_verified boolean NOT NULL DEFAULT false,
    trial_ends_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS verification_codes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text NOT NULL,
    code_hash text NOT NULL,
    attempts int NOT NULL DEFAULT 0,
    expires_at timestamptz NOT NULL,
    consumed boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
  )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_codes_email ON verification_codes (email)`;
  // signal email alerts (api/alerts.js also makes sure of these on first use)
  await sql`CREATE TABLE IF NOT EXISTS signal_alerts (
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    symbol text NOT NULL,
    last_call text,
    last_close bigint,
    last_sent_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, symbol)
  )`;
  await sql`ALTER TABLE signal_alerts
    ADD COLUMN IF NOT EXISTS stop_px double precision,
    ADD COLUMN IF NOT EXISTS entry_px double precision,
    ADD COLUMN IF NOT EXISTS exit_px double precision,
    ADD COLUMN IF NOT EXISTS stop_set_at timestamptz,
    ADD COLUMN IF NOT EXISTS stop_hit_at timestamptz,
    ADD COLUMN IF NOT EXISTS exit_warned bigint`;
  await sql`CREATE TABLE IF NOT EXISTS alerts_meta (
    k text PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT now()
  )`;
  await createScorecardTables(sql);
}

/* The signal scorecard (api/scorecard.js). A signal is written once, when it fires; later only its result is filled in. */
async function createScorecardTables(sql) {
  await sql`CREATE TABLE IF NOT EXISTS scorecard_signals (
    sym text NOT NULL,
    kind text NOT NULL,
    tf text NOT NULL,
    side smallint NOT NULL,
    at bigint NOT NULL,
    price double precision NOT NULL,
    rank int,
    seen_at timestamptz NOT NULL DEFAULT now(),
    live boolean NOT NULL,
    res text NOT NULL DEFAULT 'open',
    end_at bigint,
    end_price double precision,
    ret double precision,
    ok boolean,
    PRIMARY KEY (sym, kind, tf, side, at)
  )`;
  await sql`CREATE INDEX IF NOT EXISTS idx_scorecard_at ON scorecard_signals (at DESC)`;
  await sql`CREATE TABLE IF NOT EXISTS scorecard_coins (
    sym text PRIMARY KEY,
    name text,
    cg_id text,
    rank int,
    active boolean NOT NULL DEFAULT true,
    state jsonb,
    checked_at timestamptz
  )`;
  await sql`CREATE TABLE IF NOT EXISTS scorecard_meta (
    k text PRIMARY KEY,
    at timestamptz NOT NULL DEFAULT now()
  )`;
}

module.exports = { createSchema, createScorecardTables };
