# Removed devices and weekly summary locations

One PR, two fixes (Traci asked for a single PR).

## Weekly summary locations

Asked for by Scot on #1282 (2026-11-10). `WeeklyStatsSummary#update!` stores
`Stats.location_use_for_sessions` output, which includes each cluster's IP address and
coordinates. Nothing shows those copies: `Stats.cached_daily_use` replaces `locations` with
a live query, and the per-day merge in `Stats.usage_stats` uses only id, counts and dates.

- New summaries keep the `locations` entries without `ip_address`, `readable_ip_address` and `geo`.
- Existing rows are cleaned by `WeeklyStatsSummary.scrub_location_details!`, run in batches
  from the daily scheduler, with its progress in a `Setting`. No migration.
- It writes with `update_column`, so badge checks and trend tracking are not re-run.

## Removed devices

The "Remove device" button now asks first, and a removed device is listed again after sign-in.

## Status

- [x] summary locations: red test, fix, mutants
- [x] removed devices: red test, fix, mutants
- [x] review: senior-dev and adversary passes on 8fd005fed, no blocking findings

Lessons consulted: `learnings-archive/2026-10.md`. Added: 2026-12-10 in
`learnings-archive/2026-12.md`.
