-- PostHog 420348: independent coverage, routing and stratification checks.
-- Use the same approved start/end; for route/terminal matching here use a
-- mature interval and include the following 24h in the click/attempt scan.
WITH entries AS (
  SELECT toString(properties.entry_id) AS entry,
    any(toString(properties.device_id)) AS device,
    any(toString(properties.experiment_arm)) AS arm,
    any(toString(properties.hook_id)) AS hook,
    any(toString(properties.app_version)) AS version,
    any(toString(properties.platform)) AS platform,
    min(coalesce(parseDateTimeBestEffortOrNull(toString(properties.entry_occurred_at)), timestamp)) AS clicked_at
  FROM events WHERE event = 'pricing_entry_attribution'
    AND properties.env = 'production' AND properties.product = 'opengame'
    AND properties.experiment_id = 'opengame_pricing_first_v1'
    AND properties.experiment_phase = 'aa'
    AND properties.device_id_source = 'platform'
    AND match(toString(properties.device_id), '^omd_[0-9a-f]{64}$')
    AND properties.experiment_arm IN ('control', 'treatment')
    AND timestamp >= toDateTime('2026-12-01 00:00:00', 'UTC')
    AND timestamp < toDateTime('2026-12-08 00:00:00', 'UTC')
  GROUP BY entry
), clicks AS (
  SELECT toString(properties.entry_id) AS entry,
    any(toString(properties.hook_id)) AS hook, any(toString(properties.device_id)) AS device,
    any(toString(properties.destination)) AS destination
  FROM events WHERE event = 'ui_click'
    AND properties.env = 'production' AND properties.product = 'opengame'
    AND properties.hook_id IN ('header_pricing','bf_banner','explore_bf_hero','explore_bf_grid','model_hub_bf_pill')
    AND properties.element IN ('open_pricing', 'claim_offer')
    AND timestamp >= toDateTime('2026-12-01 00:00:00', 'UTC')
    AND timestamp < toDateTime('2026-12-09 00:00:00', 'UTC')
  GROUP BY entry
), attempts AS (
  SELECT toString(properties.entry_id) AS entry,
    any(toString(properties.device_id)) AS device, any(toString(properties.hook_id)) AS hook,
    uniqExact(properties.attempt_id) AS attempts
  FROM events WHERE event = 'account_sign_in_result'
    AND properties.env = 'production' AND properties.product = 'opengame'
    AND properties.client_type = 'local' AND properties.entrypoint = 'mcp'
    AND properties.outcome IN ('success','failure','cancelled')
    AND timestamp >= toDateTime('2026-12-01 00:00:00', 'UTC')
    AND timestamp < toDateTime('2026-12-09 00:00:00', 'UTC')
  GROUP BY entry
)
SELECT toDate(e.clicked_at) AS day, e.arm AS arm, e.hook AS hook, e.version AS version, e.platform AS platform,
  uniqExact(e.device) AS devices, count() AS entries,
  countIf(notEmpty(c.entry)) AS click_matches,
  countIf(notEmpty(c.entry) AND (e.hook != c.hook OR e.device != c.device)) AS click_mismatches,
  countIf(c.destination = 'sign_in') AS sign_in_destination,
  countIf(c.destination = 'landing_pricing') AS fallback_destination,
  countIf(c.destination = 'amr_plans') AS plans_destination,
  countIf(notEmpty(a.entry)) AS terminal_matches,
  countIf(notEmpty(a.entry) AND (e.hook != a.hook OR e.device != a.device)) AS terminal_mismatches
FROM entries e LEFT JOIN clicks c ON e.entry = c.entry
LEFT JOIN attempts a ON e.entry = a.entry
GROUP BY day, arm, hook, version, platform ORDER BY day, arm, hook, version, platform LIMIT 2000
