"""Synapse backend package — orchestrator + compute node (FastAPI).

Single codebase, two behaviours, selected at startup via the ``ROLE`` env var:

- ``ROLE=orchestrator`` — public API at ``/api/*`` (upload, version, download, infer, health).
- ``ROLE=node``         — internal API at ``/node/*`` (execute, info, health).

See ``docs/02_BACKEND.md`` for the full spec.
"""

__version__ = "0.4.1"
