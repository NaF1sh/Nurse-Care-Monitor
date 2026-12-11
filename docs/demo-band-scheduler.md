# Always-on band simulation: setup

Supabase calls the website once a minute; the website sends one minute of simulated band
readings for the five fictional demo nurses to the AI model and saves the results in
`public.demo_band_state`. Ward now, Live feed alerts and Reports read that table in demo mode.

## 1. Create the table

Run `drizzle/migrations/0003_demo_band_simulation.sql` in the Supabase SQL editor
(or ask Lovable to apply it).

## 2. Choose a secret and give it to Vercel

Make a long random secret (for example run `openssl rand -hex 32`, or use a password
manager). Do not paste it into chat or commit it.

In Vercel → Project → Settings → Environment Variables (Production), add:

- `LOVABLE_CRON_SECRET` = your secret
- `SUPABASE_SERVICE_ROLE_KEY` must already be set (push notifications use it).

Redeploy so the new variable is picked up.

## 3. Turn on the scheduler in Supabase

Supabase dashboard → Database → Extensions: enable **pg_cron** and **pg_net**.

Then in the SQL editor, store the secret in Vault and schedule the call
(replace the two placeholders; keep the quotes):

```sql
select vault.create_secret('PASTE-YOUR-SECRET-HERE', 'demo_band_cron_secret');

select cron.schedule(
  'demo-band-tick',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://YOUR-SITE.vercel.app/api/demo-band-tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'demo_band_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);
```

## 4. Check it

- `select code, phase, stress_level, result_at, last_error from public.demo_band_state;`
- Ward now (demo) shows "Band simulation: calibrating" for the first few minutes
  (the model reports its calibration length), then "running · last result 30 s ago".
- `select * from cron.job_run_details order by start_time desc limit 5;` shows each call.

## Stop or restart

- Stop: `select cron.unschedule('demo-band-tick');`
- Fresh calibration for everyone: `update public.demo_band_state set subject_id = null;`
  The next tick starts new model subjects; the model is never reset.

## How a run behaves

- Each nurse gets a fresh model subject per run, then calm baseline readings until the
  model reports calibration is complete.
- After calibration a 30-minute story repeats: Ayesha (ICU) and Karim (Surgery) become
  stressed at different times, Rahim (Emergency) briefly, Fatema and Salma stay calm.
  Only the model decides the stress level shown; the readings are inputs, not results.
- If a request fails with an uncertain outcome, that nurse starts a new run instead of
  re-sending data the model may already have processed.
- If no tick arrives for over 5 minutes (scheduler off, model asleep), the next tick
  starts a new run. The website shows how old the last result is.

## Simulated recovery (migration 0006)

Apply `drizzle/migrations/0006_demo_band_rest.sql` in the same Supabase SQL editor,
then deploy the updated website (including the demo-band-tick endpoint). The
existing minute scheduler stays unchanged.

Give 30 min rest now saves a bounded demo rest command. All five fictional bands
support it. Their input elevation settles toward their own baseline over five
minutes, stays there during rest, and blends back to the story over five minutes
when rest ends or the nurse is marked ready. Calm nurses stay calm. Calibration
and acknowledged sample ordering are preserved; model labels are never forced.

These controls are shared across public demo visitors. The RPC can change only
rest timestamps for the five demo codes, never tenant or prediction records.
Without this migration, the UI reports failure rather than pretending the rest
command reached the simulator. Local website changes alone cannot update the
Vercel endpoint the scheduler calls.
