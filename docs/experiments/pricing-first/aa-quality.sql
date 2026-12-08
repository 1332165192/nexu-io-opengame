-- PostHog project 420348. Replace start, enrollment end, and observation end
-- (end+7d+15m) with the approved UTC boundaries. Historical examples only.
WITH entries AS (
  SELECT toString(properties.entry_id) AS entry,
    toString(coalesce(properties.device_id, '')) AS device,
    toString(coalesce(properties.device_id_source, '')) AS device_source,
    toString(coalesce(properties.experiment_arm, '')) AS arm,
    coalesce(parseDateTimeBestEffortOrNull(toString(properties.entry_occurred_at)), timestamp) AS clicked_at
  FROM events
  WHERE event = 'pricing_entry_attribution'
    AND properties.env = 'production' AND properties.product = 'opengame'
    AND properties.experiment_id = 'opengame_pricing_first_v1'
    AND properties.experiment_phase = 'aa'
    AND timestamp >= toDateTime('2026-12-01 00:00:00', 'UTC')
    AND timestamp < toDateTime('2026-12-15 00:15:00', 'UTC')
), devices AS (
  SELECT device, uniqExact(arm) AS arms, argMin(arm, clicked_at) AS assigned_arm,
    min(clicked_at) AS first_at,
    uniqExactIf(arm, clicked_at >= toDateTime('2026-12-08 00:00:00', 'UTC')) AS followup_arms
  FROM entries
  WHERE device_source = 'platform' AND match(device, '^omd_[0-9a-f]{64}$')
  GROUP BY device
  HAVING first_at >= toDateTime('2026-12-01 00:00:00', 'UTC')
    AND first_at < toDateTime('2026-12-08 00:00:00', 'UTC')
), entry_quality AS (
  SELECT entry, uniqExact(device) AS devices, uniqExact(arm) AS arms
  FROM entries GROUP BY entry
)
SELECT countIf(assigned_arm = 'control') AS control_devices,
  countIf(assigned_arm = 'treatment') AS treatment_devices,
  countIf(arms > 1) AS crossover_devices,
  countIf(arms > 1 AND followup_arms > 0) AS crossover_with_followup,
  countIf(assigned_arm NOT IN ('control', 'treatment')) AS unassigned_known_devices,
  (SELECT count() FROM entries) AS entry_events,
  (SELECT uniqExact(entry) FROM entries) AS unique_entries,
  (SELECT countIf(device_source != 'platform' OR NOT match(device, '^omd_[0-9a-f]{64}$')) FROM entries) AS unknown_device_events,
  (SELECT countIf(devices > 1 OR arms > 1) FROM entry_quality) AS conflicting_entries
FROM devices
-- Pearson SRM chi-square = (control_devices-treatment_devices)^2 /
-- (control_devices+treatment_devices) offline; > 6.635 is p < 0.01 (1 df).
-- Any crossover invalidates acceptance even when the first label passes SRM.
