# WITNESS — Product Complete Vision

WITNESS is a controlled application-observation system. It does not operate on arbitrary URLs as though the caller owns them.

## User journey

1. **Add application** — enter the application's URL and optionally its repository.
2. **Prove control** — publish a one-time HTTPS verification file or DNS TXT record; local repositories can use explicit local authorization.
3. **Create safe access** — run a manual browser login for any needed role and store the browser session locally.
4. **Choose test depth** — Full Scan, Focus Scan, Change Scan, or public discovery.
5. **Explore** — WITNESS navigates the application using bounded, policy-approved actions and multiple personas.
6. **Observe** — browser state, runtime errors, network responses, routes, transitions and accessibility/layout signals are collected.
7. **Check truth** — WITNESS looks for contradictions between visible results and underlying observations.
8. **Reproduce** — confirmed findings get replay steps and evidence artifacts.
9. **Compare** — later runs are compared to previous baselines to identify new and resolved behavior.
10. **Integrate** — findings are emitted as HTML and SARIF for human review or CI systems.

## Core promise

The product should make one statement that is easy for a non-technical operator to understand:

> “WITNESS checked the application within the permissions you granted and can show you exactly what it observed.”

## What makes the product defensible

The durable asset is not a browser clicker. It is the growing corpus of application behavior models, evidence chains, reproducible failures, transition patterns, role/state coverage and change history.

## Commercial path

Free/local-first core → team adoption → CI history and collaboration → enterprise controls, private runners and compliance/audit features.

Acquisition is an eventual option, not the product's primary success metric.


## v0.6 strategic implementation decision

The product will not chase "AI testing" as the moat. Autonomous browser testing, AI issue detection, and agentic DevSecOps are already active product categories in 2026. WITNESS differentiates by combining four layers into one evidence-backed system: explicit target authorization, durable application behavior memory, persona/state exploration, and machine-verifiable contradiction/reproduction evidence. AI remains an optional planning amplifier over this deterministic substrate.

The long-term category is **Application Truth & Behavioral Governance**: a system that can tell a team what changed, what user/state combinations are affected, what behavior was actually observed, and which evidence supports a release decision.


### What we will not do yet

We will not make autonomous AI the authority over releases, request production credentials, crawl arbitrary third-party sites without authorization, or build a second observability/bug-tracker stack. Those choices add risk without strengthening the core moat.

The first durable moat is the **application behavior/evidence memory**: structured observations of routes, personas, state transitions, contradictions, reproduction steps, and release decisions that accumulate across versions while remaining under the customer's control.
