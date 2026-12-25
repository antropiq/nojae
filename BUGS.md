# Bugs found

- **A retired (seeded-era) entry's `enable` is discarded by the declaration reader.**
  `src/core/mcphub/discovery.py` `_app_owned_rows` honours the switch of a reserved-id
  entry only when the entry holds *nothing but* `enable`. A workspace whose declaration
  file still carries the three seeded entries (a definition plus a switch) is therefore
  reported as retired **and its switch is dropped**, so an app-owned tool the user had
  switched off comes back on. The map's §6 says that `enable` is "honoured, never
  discarded", and the switch writer cannot compensate: it writes the flag, the reader
  ignores it.

  Fixed while retiring the seeder: the switch is now read from the entry whatever else
  it holds, and the entry still earns its one retired note.
  `tests/test_mcp_declaration_read.py::TestTheReservedIds::test_a_retired_entry_keeps_its_switch`
  guards it.
