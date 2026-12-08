/* One-time database setup. Call once after deploy:
     GET /api/init?secret=YOUR_INIT_SECRET
   Requires the INIT_SECRET env var to match. Safe to run repeatedly
   (CREATE TABLE IF NOT EXISTS). Optional: db.js also creates the schema
   automatically the first time a query finds a table missing. */
const { sql } = require('./_lib/db');
const { json } = require('./_lib/util');
const { createSchema } = require('./_lib/schema');

module.exports = async function handler(req, res) {
  if (!process.env.INIT_SECRET) return json(res, 500, { error: 'INIT_SECRET not configured' });
  if ((req.query && req.query.secret) !== process.env.INIT_SECRET)
    return json(res, 403, { error: 'forbidden' });
  if (!sql) return json(res, 500, { error: 'DATABASE_URL not configured' });

  try {
    await createSchema(sql);
    return json(res, 200, { ok: true, message: 'Database initialized.' });
  } catch (e) {
    console.error(e);
    return json(res, 500, { error: 'init_failed', detail: String(e.message || e) });
  }
};
