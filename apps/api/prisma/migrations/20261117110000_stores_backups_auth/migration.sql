-- Stores pages, scheduled jobs (daily summary email, R2 backups), uptime checks, and customer Google / email-code login.
--
-- Intentionally empty. Every object this migration was written to create (Location.slug and its unique index; the
-- Customer emailVerifiedAt / googleSub columns, nullable phone and googleSub index; the JobRun, UptimeCheck, EmailOtp and
-- OAuthLogin tables and their indexes) is already created by 20261117100000_orders_refunds_tracking, which was generated
-- from the same schema. Running both failed on production with "column slug of relation Location already exists".
SELECT 1;
