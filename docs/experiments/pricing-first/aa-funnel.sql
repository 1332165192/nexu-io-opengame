-- PostHog 420348: D7 matured device ITT. Keep A/A on during follow-up; replace
-- the first two times (enrollment), and the final observation bound (>= end+7d).
-- Never count an unmatched payment as proof of no payment.
WITH entries AS (
  SELECT toString(properties.entry_id) AS entry,
    toString(properties.device_id) AS device,
    toString(properties.experiment_arm) AS arm,
    toString(properties.hook_id) AS hook,
    min(coalesce(parseDateTimeBestEffortOrNull(toString(properties.entry_occurred_at)), timestamp)) AS clicked_at
  FROM events
  WHERE event = 'pricing_entry_attribution'
    AND properties.env = 'production' AND properties.product = 'opengame'
    AND properties.experiment_id = 'opengame_pricing_first_v1'
    AND properties.experiment_phase = 'aa'
    AND properties.device_id_source = 'platform'
    AND match(toString(properties.device_id), '^omd_[0-9a-f]{64}$')
    AND properties.experiment_arm IN ('control', 'treatment')
    AND timestamp >= toDateTime('2026-12-01 00:00:00', 'UTC')
    AND timestamp < toDateTime('2026-12-15 00:00:00', 'UTC')
  GROUP BY entry, device, arm, hook
), cohort AS (
  SELECT device, any(arm) AS assigned_arm, min(clicked_at) AS first_at
  FROM entries GROUP BY device
  HAVING uniqExact(arm) = 1 AND first_at < toDateTime('2026-12-08 00:00:00', 'UTC')
), attempts AS (
  SELECT toString(properties.entry_id) AS entry,
    toString(properties.attempt_id) AS attempt,
    toString(properties.outcome) AS outcome,
    toString(properties.error_code) AS error,
    min(timestamp) AS finished_at
  FROM events
  WHERE event = 'account_sign_in_result'
    AND properties.env = 'production' AND properties.product = 'opengame'
    AND properties.client_type = 'local' AND properties.entrypoint = 'mcp'
    AND properties.outcome IN ('success', 'failure', 'cancelled')
    AND timestamp >= toDateTime('2026-12-01 00:00:00', 'UTC')
    AND timestamp < toDateTime('2026-12-15 00:00:00', 'UTC')
  GROUP BY entry, attempt, outcome, error
), receipts AS (
  SELECT replaceRegexpOne(toString(properties.entry_id), '^opengame-', '') AS entry,
    toString(properties.source_product) AS source_product,
    min(timestamp) AS paid_at
  FROM events
  WHERE event = 'amr_workspace_billing_payment_result'
    AND properties.env = 'production' AND properties.result = 'success'
    AND properties.payment_kind IN ('subscription_initial', 'subscription_upgrade')
    AND toFloat64OrZero(toString(properties.amount_paid_usd)) > 0
    AND (startsWith(toString(properties.entry_id), 'opengame-') OR properties.source_product = 'opengame')
    AND timestamp >= toDateTime('2026-12-01 00:00:00', 'UTC')
    AND timestamp < toDateTime('2026-12-15 00:00:00', 'UTC')
  GROUP BY entry, source_product
), device_funnel AS (
  SELECT c.device AS device, c.assigned_arm AS arm,
    max(if(a.finished_at >= e.clicked_at AND a.finished_at < c.first_at + INTERVAL 7 DAY, 1, 0)) AS any_terminal,
    max(if(a.finished_at >= e.clicked_at AND a.finished_at < c.first_at + INTERVAL 7 DAY AND a.outcome = 'success', 1, 0)) AS any_success,
    max(if(a.finished_at >= e.clicked_at AND a.finished_at < c.first_at + INTERVAL 7 DAY AND a.error = 'authorization_expired', 1, 0)) AS any_expiry,
    max(if(p.paid_at >= e.clicked_at AND p.paid_at < c.first_at + INTERVAL 7 DAY, 1, 0)) AS paid,
    max(if(p.paid_at >= e.clicked_at AND p.paid_at < c.first_at + INTERVAL 7 DAY AND p.source_product != 'opengame', 1, 0)) AS mismatched_source
  FROM cohort c JOIN entries e ON c.device = e.device
  LEFT JOIN attempts a ON e.entry = a.entry
  LEFT JOIN receipts p ON e.entry = p.entry
  GROUP BY c.device, c.assigned_arm
)
SELECT arm, count() AS devices, sum(any_terminal) AS terminal_devices,
  sum(any_success) AS successful_devices, sum(any_expiry) AS expired_devices,
  sum(paid) AS observed_paid_devices, sum(mismatched_source) AS mismatched_source_paid_devices
FROM device_funnel GROUP BY arm ORDER BY arm
