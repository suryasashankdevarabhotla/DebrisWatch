"""Tests for Challenge B: closest-approach screening, brief mid-step encounters, and harmless crossings."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import numpy as np

from backend.app.propagator import NumericalJ2DragPropagator, keplerian_to_eci
from backend.app.screening import screen_pair


def test_harmless_crossing_paths_at_different_times_produce_zero_alerts() -> None:
    """Two orbits intersecting at the same equatorial node 17 minutes apart must not trigger an alert."""
    t0 = datetime(2026, 12, 6, 6, 0, 0, tzinfo=timezone.utc)
    duration_s = 3.0 * 3600.0
    t1 = t0 + timedelta(seconds=duration_s)

    r1, v1 = keplerian_to_eci(6918.137, 0.0005, 97.6, 0.0, 0.0, 0.0)
    r2, v2 = keplerian_to_eci(6918.137, 0.0005, 53.0, 0.0, 0.0, 65.0)

    p1 = NumericalJ2DragPropagator(t0, r1, v1, t0, t1, bc_m2_kg=0.022)
    p2 = NumericalJ2DragPropagator(t0, r2, v2, t0, t1, bc_m2_kg=0.022)

    alerts = screen_pair(p1, p2, t0, duration_s, threshold_km=50.0, coarse_step_s=20.0)
    assert alerts == []


def test_brief_encounter_strictly_between_coarse_samples_is_detected() -> None:
    """A high-speed 150 m encounter occurring halfway between 60 s coarse grid samples must not be missed."""
    t0 = datetime(2026, 12, 6, 6, 0, 0, tzinfo=timezone.utc)
    duration_s = 3600.0
    t1 = t0 + timedelta(seconds=duration_s)
    # TCA placed strictly at t = 1830.0 s (halfway between 1800 s and 1860 s for coarse_step_s = 60.0)
    t_tca = t0 + timedelta(seconds=1830.0)

    r_base, v_base = keplerian_to_eci(6918.137, 0.001, 97.6, 30.0, 0.0, 45.0)
    p1 = NumericalJ2DragPropagator(t0, r_base, v_base, t0, t1, bc_m2_kg=0.0)
    r1_tca, v1_tca = p1.state_eci(t_tca)

    # Head-on / steep crossing at 14.5 km/s: at t=1800 and t=1860 separation is >430 km!
    u_cross = np.cross(r1_tca, v1_tca)
    u_cross /= np.linalg.norm(u_cross)
    r1_hat = r1_tca / np.linalg.norm(r1_tca)
    r2_tca = r1_tca + 0.15 * r1_hat
    v2_tca = -v1_tca  # Retrograde head-on ~15 km/s relative speed

    p2 = NumericalJ2DragPropagator(t_tca, r2_tca, v2_tca, t0, t1, bc_m2_kg=0.0)

    # Confirm endpoints at 1800s and 1860s are > 400 km apart
    for edge_s in (1800.0, 1860.0):
        dt_e = t0 + timedelta(seconds=edge_s)
        d_edge = float(np.linalg.norm(p2.state_eci(dt_e)[0] - p1.state_eci(dt_e)[0]))
        assert d_edge > 400.0

    # Coarse step 60s with threshold 10 km MUST still detect the 0.15 km encounter at 1830s!
    hits = screen_pair(p1, p2, t0, duration_s, threshold_km=10.0, coarse_step_s=60.0)
    assert len(hits) >= 1
    best = min(hits, key=lambda h: h.min_separation_km)
    assert abs(best.tca_offset_s - 1830.0) < 0.05
    assert abs(best.min_separation_km - 0.15) < 0.01
    assert best.relative_speed_km_s > 14.0
