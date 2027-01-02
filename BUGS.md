# Bugs found

- `tests/test_background_lot_routes.py`: several cases assert `routes_state._lot_mode_of(lot_root) is None` with `lot_root` a `Path`, while the lot-slot table is keyed by the workspace's string — the lookup always misses, so those assertions can never fail (and a `wait_until` built on them fires before the run ends). One case (`TestTheTraceRead.test_an_ended_lot_keeps_its_last_frames_and_names_its_ending`) turned the vacuous check into a real race and was fixed to pass `str(lot_root)`; the others still read as no-ops.
