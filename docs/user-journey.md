# WITNESS: what a normal person should experience

WITNESS is being built so that the user does not need to understand its internal technology.

## One sentence

**Give WITNESS an application, and it tries to experience the application safely like its real users, then gives you proof of what it observed.**

## The three doors

### Full Scan
Use this when you want WITNESS to build a broad picture of the application.

### Focus Scan
Use this when one area matters, such as checkout, seller dashboard, login or search.

### Change Scan
Use this after a code change. WITNESS uses the repository diff to concentrate the investigation on behavior that may have changed.

## What WITNESS does automatically

It discovers pages and interactive controls, chooses relevant built-in user profiles from the repository signals, uses real supplied sessions when available, explores only allowed actions, captures browser/runtime/network evidence, checks the result for contradictions, preserves a tamper-evident evidence chain, and compares later runs with previous runs.

A safe navigation action is also eligible for a re-entry probe: WITNESS returns to the original screen and repeats the action. This is specifically designed to catch bugs that only appear after leaving and coming back.

## What WITNESS refuses by default

It does not invent accounts. It does not use fake authentication. It does not publish, approve, reject, delete, refund, charge, purchase or otherwise perform destructive/commercial operations without an explicit future policy that permits the action.

## What the report should answer

**What changed?**

**Where did it happen?**

**Which user profile saw it?**

**What did the browser show?**

**What happened on the network/runtime side?**

**Can the developer reproduce it?**

**Did this problem already exist, or is it new?**

## Why the product is not “just another AI tester”

AI may help WITNESS plan exploration later, but the proof layer is deterministic. The product is designed so that a model is never the authority that turns a guess into a defect. Recorded browser behavior, network/runtime observations, state changes, replay steps and signed evidence remain the basis of a finding.
