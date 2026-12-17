# Automatic incident review

Open **••• → Alerts & satellite health**. Select **Test dashboard alert** for a simulated high battery temperature or **Test early warning** for a rising temperature still inside its limit. Both use fictional DEMO-1 data, run locally and expire after five minutes. A new test replaces the previous demo. Live incidents have priority. Choose **Next** if another report is in front.

The floating window opens on detection. It stays available over the globe, category filters and encounter lab. Use the minus button to collapse it. On a phone, scroll inside the compact window or expand it with the diagonal arrow. **Acknowledge** hides that alert during the current page session. It does not mark a spacecraft as repaired. Review active health reports again in Alerts & satellite health. A change from forecast to measured breach or an updated damage assessment can open a new alert.

## What the analysis means

- **Trigger** identifies the measurement, threshold, direction and amount of a deviation, or an explicit operator report. Cause and physical damage are separate operator fields. Missing values remain unknown. A cost estimate alone cannot confirm damage.
- **Early warning** uses a linear fit to distinct, recent samples of the same parameter, source, satellite, units and bounds. The app retains up to 180 points over 15 minutes while open. It needs three or more readings spanning at least one minute, a newest reading no more than two minutes old, and a fit with R² of at least 0.8. A crossing within five minutes of the latest reading generates a warning. This simple extrapolation is a screening aid. It is neither a failure probability nor a verified spacecraft model.
- **Simulation** samples two paths every 30 seconds over five minutes. The first follows the fitted slope from the latest observation, or holds the reading fixed when a trend cannot be supported. If a net recovery rate is supplied, the second moves toward the allowed limit at that rate and stops at the boundary. Without a rate it displays the change needed to reach the limit in five minutes as a target of unknown feasibility. For an early warning, the alternative is a flat trend. Old readings, missing measurements or missing thresholds may prevent a numerical result.
- **Suggested response** shows supplied operator guidance when available. Otherwise it suggests checks based on the affected parameter. Recovery must be verified independently. This application sends no spacecraft commands.
- **Close approaches** trigger review when a published prediction from a feed less than 24 hours old falls within 100 m in the next hour at a relative speed of at least 1 km/s. A local straight-line model compares separation from two seconds before to two seconds after closest approach, using the square root of the sum of squared miss distance and squared relative travel. It cannot establish impact or damage.
- **Monitoring problems** such as loss of a configured feed, orbit calculation failure or unavailable data appear separately from spacecraft alerts. An installation without a configured operator feed can run both demos. Its public orbit catalogue cannot report onboard failures.

## Optional operator input

The backend reads a local JSON file identified by DEBRISWATCH_HEALTH_FILE. Use the existing trusted local environment. Keep confidential data out of the demo server, which has no authentication. Do not commit operator data. Publish the current snapshot with one active record per incident. Use timezone-aware timestamps. Expired and future reports are ignored. Use a stable incident_id while the same fault persists and a new ID for a recurrence. Without an ID the observation time identifies each report. The illustrative record below uses fixed dates. Replace them with actual observation times for a connected feed.

```json
{
  "reports": [
    {
      "norad_id": 100001,
      "source": "Example data",
      "incident_id": "example-thermal-01",
      "observed": "2026-12-12T08:02:00Z",
      "expires": "2026-12-12T08:07:00Z",
      "issue": null,
      "cause": null,
      "damage_status": "unknown",
      "damage_details": null,
      "estimated_damage_inr": null,
      "recommended_action": null,
      "parameters": [
        {
          "name": "Battery temperature",
          "unit": "°C",
          "value": 38,
          "upper": 40,
          "lower": null,
          "history": [
            {"observed": "2026-12-12T08:00:00Z", "value": 36},
            {"observed": "2026-12-12T08:01:00Z", "value": 37}
          ],
          "recovery_per_minute": null
        }
      ]
    }
  ]
}
```

The optional damage_status values are unknown, none, suspected and confirmed. The recovery_per_minute field is a positive assumed net rate in the measurement unit per minute. The endpoint returns active operator warnings in reports and other eligible readings in monitoring. The browser checks health about every five seconds and checks for updated published screening data every minute. The upstream orbit service has a separate cache. No background notifications run with the application closed. Network, tab suspension and feed latency can delay notifications.
