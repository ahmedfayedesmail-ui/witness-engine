# CI Runner Policy

Standard WITNESS PR and main CI uses the pinned GitHub-hosted `ubuntu-24.04` runner.

This is an infrastructure reliability choice, not a test relaxation. The eight existing jobs, their steps, PostgreSQL service containers, Chromium installation, and evidence-producing test commands remain unchanged.

## Why

A core gate that depends on one offline self-hosted machine can leave valid code permanently queued. GitHub's documented runner behavior is that jobs stay queued until a matching self-hosted runner comes online.

GitHub-hosted Ubuntu runners support Linux service-container workflows, including PostgreSQL, so the existing WITNESS CI architecture does not require a unique machine for the standard gate.

## Self-hosted use

Self-hosted infrastructure remains appropriate for owner-controlled/manual environments or cases that require a specific machine capability. It is not a single point of failure for the core merge gate.

## Non-negotiables

Runner portability must never mean:
- skipping tests;
- reducing test coverage;
- weakening authorization or evidence checks;
- bypassing branch protections;
- changing production systems.

Any CI failure remains a real failure until investigated and fixed.
