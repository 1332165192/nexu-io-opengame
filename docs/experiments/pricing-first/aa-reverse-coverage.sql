-- Diagnostic only: compare all local commercial terminal entries in the
-- approved rollout version(s) to enrollment, including devices with no entry
-- event. Restrict both scans to the specific rollout version(s) before use;
-- a terminal may not have been eligible (already authorizing, no device, DNT,
-- disabled flag/telemetry, or stale account state). Investigate rather than
-- count every unmatched entry as data loss.
WITH attempts AS (
  SELECT toString(properties.entry_id) AS entry,
    any(toString(properties.device_id)) AS device,
    any(toString(properties.app_version)) AS version,
    any(toString(properties.hook_id)) AS hook,
    min(timestamp) AS finished_at
  FROM events WHERE event = 'account_sign_in_result'
    AND properties.env = 'production' AND properties.product = 'opengame'
    AND properties.client_type = 'local' AND properties.entrypoint = 'mcp'
    AND properties.device_id_source = 'platform'
    AND properties.hook_id IN ('header_pricing','bf_banner','explore_bf_hero','explore_bf_grid','model_hub_bf_pill')
    AND properties.outcome IN ('success','failure','cancelled')
    -- AND properties.app_version IN ('<approved-version>')
    AND timestamp >= toDateTime('2026-12-01 00:00:00', 'UTC')
    AND timestamp < toDateTime('2026-12-08 00:00:00', 'UTC')
    AND notEmpty(toString(properties.entry_id))
  GROUP BY entry
), enrolled AS (
  SELECT toString(properties.entry_id) AS entry,
    any(toString(properties.device_id)) AS device,
    any(toString(properties.hook_id)) AS hook
  FROM events WHERE event = 'pricing_entry_attribution'
    AND properties.env = 'production' AND properties.product = 'opengame'
    AND properties.experiment_id = 'opengame_pricing_first_v1'
    AND properties.experiment_phase = 'aa'
    -- AND properties.app_version IN ('<approved-version>')
    AND timestamp >= toDateTime('2026-12-01 00:00:00', 'UTC')
    AND timestamp < toDateTime('2026-12-08 00:00:00', 'UTC')
  GROUP BY entry
), clicks AS (
  SELECT toString(properties.entry_id) AS entry, any(toString(properties.signed_in)) AS signed_in
  FROM events WHERE event = 'ui_click'
    AND properties.env = 'production' AND properties.product = 'opengame'
    AND properties.hook_id IN ('header_pricing','bf_banner','explore_bf_hero','explore_bf_grid','model_hub_bf_pill')
    AND properties.element IN ('open_pricing','claim_offer')
    AND timestamp >= toDateTime('2026-12-01 00:00:00', 'UTC')
    AND timestamp < toDateTime('2026-12-08 00:00:00', 'UTC')
  GROUP BY entry
)
SELECT a.version AS version, a.hook AS hook, count() AS terminal_entries,
  countIf(notEmpty(c.entry)) AS click_matches,
  countIf(c.signed_in IN ('false','0')) AS known_guest_click_matches,
  countIf(notEmpty(e.entry)) AS attribution_matches,
  countIf(c.signed_in IN ('false','0') AND empty(coalesce(e.entry, ''))) AS guest_click_without_attribution,
  countIf(notEmpty(e.entry) AND (e.device != a.device OR e.hook != a.hook)) AS conflicting_attributes
FROM attempts a LEFT JOIN enrolled e ON a.entry = e.entry LEFT JOIN clicks c ON a.entry = c.entry
GROUP BY version, hook ORDER BY version, hook LIMIT 500
