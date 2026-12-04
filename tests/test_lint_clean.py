"""The lint contract, run rather than read.

``ruff.toml`` at the repo root states the rule set and the perimeter; this case
runs the command ``README.md`` documents, the way a contributor runs it, and
fails when the tree is not clean. It asserts nothing about the config's content:
the linter is the answer, and a test that re-stated the rules would be a weaker
second copy of the guard.
"""

import subprocess
import sys

from src.config import PROJECT_ROOT

# The four blocks ruff.toml covers.
PERIMETER = ("src", "tests", "tools", "mcp_connectors")


def test_the_python_sources_are_clean_of_the_configured_rules():
    done = subprocess.run(
        [sys.executable, "-m", "ruff", "check", *PERIMETER],
        cwd=PROJECT_ROOT,
        capture_output=True,
        text=True,
        timeout=120,
    )

    assert done.returncode == 0, (
        "the lint is not clean over the configured perimeter.\n"
        f"re-run it from {PROJECT_ROOT}:\n"
        f"    {sys.executable} -m ruff check {' '.join(PERIMETER)}\n\n"
        "the fix is a code change — or a suppression that explains the finding —\n"
        "not a change to ruff.toml.\n\n"
        f"{done.stdout}{done.stderr}"
    )
