"""Shared building blocks used by BOTH orchestrator and node.

Anything that reads env, talks to the chain, talks to IPFS, or speaks SIWE lives
here. Nothing in this package imports from ``orchestrator/`` or ``node/`` — it
is the bottom of the dependency graph.
"""
