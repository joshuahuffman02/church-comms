# Changelog

## Unreleased

- Security: upgrade nodemailer 9.1.1 to 10.6.6 (major). Every release up to
  10.1.3 has published advisories (addressparser recipient confusion, SMTP
  injection and DoS issues). Outbound email code is unchanged.
- Security: upgrade Next.js 16.2.7 to 16.5.1 (proxy bypass GHSA-6gpp-xcg3-4w24,
  image-optimizer and `use cache` RCE advisories) and next-auth to
  5.0.0-beta.32 (GHSA-8fpg-xm3f-6cx3 fail-open auth checks). Also bumps
  Prisma 7.8 to 7.10.1, nodemailer 9.0.1 to 9.1.1, and the `hono`/`postcss`
  overrides to patched releases. No migrations or manual upgrade steps.
- Security: staff pages (calendar, run sheet, rooms, outputs, exports,
  heads-up, pipeline, requests, this week, recurring, my tasks) and the five
  `/exports/*` downloads now check for a staff role on the server as well as in
  the proxy. Planning Center requesters get the My Requests portal; export
  downloads return 401/403 instead of data.
- Security: the public intake form gets a honeypot field and hourly limits for
  signed-out submissions (10 per IP, 40 overall).
- Security: the cron sync entry points (`generateAllSeries`,
  `syncApprovedPcoEvents`) now require `CRON_SECRET`, since they are exported
  server actions, and the cron route compares the secret in constant time.
- Relicense Church Comms from PolyForm Noncommercial 1.0.0 to GNU AGPL-3.0-only,
  allowing commercial use and paid hosting under the license while requiring
  corresponding source offers to users of modified hosted versions. Update the
  README, contribution terms, and package license metadata to match. Earlier
  releases keep their original license.
