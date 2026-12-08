-- PostHog 420348: mature D7 terminal authorization guardrail by assigned
-- device, including explicit noncommercial gates; no account/IP join.
-- Replace the enrollment start/end and end+7d+15m bounds.
WITH assignments AS (
  SELECT toString(properties.device_id) AS device,
    any(toString(properties.experiment_arm)) AS assigned_arm,
    min(coalesce(parseDateTimeBestEffortOrNull(toString(properties.entry_occurred_at)), timestamp)) AS first_at
  FROM events WHERE event = 'pricing_entry_attribution'
    AND properties.env = 'production' AND properties.product = 'opengame'
    AND properties.experiment_id = 'opengame_pricing_first_v1'
    AND properties.experiment_phase = 'aa'
    AND properties.device_id_source = 'platform'
    AND match(toString(properties.device_id), '^omd_[0-9a-f]{64}$')
    AND properties.experiment_arm IN ('control', 'treatment')
    AND timestamp >= toDateTime('2026-12-01 00:00:00', 'UTC')
    AND timestamp < toDateTime('2026-12-15 00:15:00', 'UTC')
  GROUP BY device
  HAVING uniqExact(toString(properties.experiment_arm)) = 1
    AND first_at >= toDateTime('2026-12-01 00:00:00', 'UTC')
    AND first_at < toDateTime('2026-12-08 00:00:00', 'UTC')
), counts AS (
  SELECT assigned_arm, count() AS assigned_devices FROM assignments GROUP BY assigned_arm
), attempts AS (
  SELECT toString(properties.device_id) AS device,
    toString(properties.attempt_id) AS attempt,
    toString(properties.hook_id) AS hook,
    toString(properties.outcome) AS outcome,
    toString(properties.error_code) AS error,
    min(timestamp) AS finished_at
  FROM events WHERE event = 'account_sign_in_result'
    AND properties.env = 'production' AND properties.product = 'opengame'
    AND properties.client_type = 'local' AND properties.entrypoint = 'mcp'
    AND properties.device_id_source = 'platform'
    AND properties.outcome IN ('success', 'failure', 'cancelled')
    AND timestamp >= toDateTime('2026-12-01 00:00:00', 'UTC')
    AND timestamp < toDateTime('2026-12-15 00:15:00', 'UTC')
  GROUP BY device, attempt, hook, outcome, error
), grouped AS (
  SELECT c.assigned_arm AS arm,
    multiIf(a.hook IN ('studio_generate','game_publish_signin','game_publish_panel_signin','game_publish_telegram_signin','model_hub_signin'), 'functional_gate',
      a.hook IN ('studio_free_gate','studio_res_gate','balance_gate_topup','concurrency_gate_upgrade','game_publish_unlisted_upgrade','failure_card_tier_upgrade','failure_card_billing_attention','model_hub_upgrade'), 'paid_feature_gate',
      a.hook IN ('header_pricing','bf_banner','explore_bf_hero','explore_bf_grid','model_hub_bf_pill'), 'commercial',
      'other') AS hook_group,
    uniqExact(c.device) AS attempting_devices,
    uniqExact(a.attempt) AS terminal_attempts,
    uniqExactIf(a.attempt, a.outcome = 'success') AS successes,
    uniqExactIf(a.attempt, a.outcome = 'cancelled') AS cancellations,
    uniqExactIf(a.attempt, a.outcome = 'failure' AND a.error = 'authorization_expired') AS expirations
  FROM assignments c JOIN attempts a ON c.device = a.device
  WHERE a.finished_at >= c.first_at AND a.finished_at < c.first_at + INTERVAL 7 DAY
  GROUP BY arm, hook_group
)
SELECT n.assigned_arm AS arm, coalesce(nullIf(g.hook_group, ''), 'no_terminal') AS hook_group,
  n.assigned_devices AS assigned_devices,
  coalesce(g.attempting_devices, 0) AS attempting_devices,
  coalesce(g.terminal_attempts, 0) AS terminal_attempts,
  coalesce(g.successes, 0) AS successes,
  coalesce(g.cancellations, 0) AS cancellations,
  coalesce(g.expirations, 0) AS expirations
FROM counts n LEFT JOIN grouped g ON n.assigned_arm = g.arm
ORDER BY arm, hook_group
