# WITNESS — Project Handoff Guide

**Current Release:** `release/witness-complete-handoff-20261121`  
**Last Updated:** 2026-11-21  
**Status:** Core infrastructure integrated, backend routes operational, external services require credentials

---

## What is WITNESS?

WITNESS is a behavioral observation and analysis platform that:
1. Ingests software repositories and maps behavioral traces
2. Constructs personas and state models from observations
3. Generates safe, deterministic journeys through behavior space
4. Detects contradictions, collisions, and unreachable invalid states
5. Produces evidence bundles and behavioral archaeology
6. Provides owner dashboard and license-based access

---

## Quick Start

### Clone & Build
```bash
git clone https://github.com/ahmedfayedesmail-ui/witness-engine.git
cd witness-engine
git checkout release/witness-complete-handoff-20261121
npm install
npm run build
```

### Run Tests
```bash
npm test                          # Full test suite
npm run test:commercial-e2e-gate  # Commercial features
npm run test:compatibility        # Compatibility checks
```

### Run the Application
```bash
npm run dev  # Development server (localhost:3000)
```

---

## Repository Structure

```
.
├── src/
│   ├── app/                    # Next.js app directory
│   │   ├── api/owner/         # Owner dashboard API routes
│   │   ├── page.tsx           # Public landing page
│   │   └── owner/             # Owner dashboard pages
│   ├── server/                # Backend services
│   │   ├── owner/             # Owner utilities (session, auth)
│   │   ├── billing/           # Billing types (unfulfilled)
│   │   ├── license-authority/ # License types (unfulfilled)
│   │   └── migrations/        # Database migrations (SQL)
│   ├── components/            # React components
│   ├── lib/                   # Utilities (rate limit, spam protection)
│   └── business-truth.js      # Core behavioral analysis (hardened)
├── services/                  # Microservices
│   └── license-authority/     # License authority (migrations only)
├── tests/                     # Test files
├── docs/                      # Architecture documentation
├── HANDOFF/                   # This handoff package
└── backup-v6-corrected.sh     # Backup system utility
```

---

## Current Integration Status

### ✅ Implemented
- Database schema (6 migrations)
- Owner API routes (9 endpoints)
- Session management
- Owner console display functions
- Trust root registry
- Backup system with tests (7/7 PASSED)
- Security hardening (payload sanitization)
- Website frontend (101 files)
- Rate limiting and spam protection

### ⚠️ External Dependencies (Unfulfilled)
- **Authentication:** Routes exist, middleware not implemented (requires external auth service)
- **Persistence layer:** Migrations exist, ORM/repositories not implemented (requires Prisma or similar)
- **Lemon Squeezy billing:** Routes exist, fulfillment logic missing (requires API credentials)
- **Email delivery:** Resend integration points exist, implementation missing (requires Resend key)
- **License authority:** Schema exists, query/generation logic missing

### ❌ Known Blockers
- `next/server` module import path issue in tests (environment-specific, non-critical)
- Website design conflict preserved (2 implementations: Living Trace + owner dashboard)
- External service credentials not available (development mode)

---

## Architecture Overview

**Frontend:**
- Next.js 16 React application
- Owner dashboard (authenticated pages)
- Public website with Living Trace behavioral visualization

**Backend:**
- Next.js API routes for owner operations
- Session-based authentication (infrastructure, no provider)
- Database migrations for PostgreSQL

**Core Engine:**
- Behavioral analysis (business-truth.js with hardened sanitization)
- Evidence generation framework
- Payload redaction for sensitive data

**Infrastructure:**
- Backup system (v6, tested)
- Rate limiting (distributed & local)
- Spam protection

---

## Build & Test Results

**Latest Test Run:**
```
security/business-truth-payload-sanitization: 7/7 PASSED (531ms)
```

**Known Issues:**
- Module resolution warnings in server helper tests (non-blocking)
- Environment-specific symlink failures (EPERM on Windows, expected)

---

## Next Steps

See `HANDOFF/REMAINING-WORK.md` for prioritized unfinished items.

For complete architecture, see `HANDOFF/ARCHITECTURE.md`.

For security and operations, see `HANDOFF/SECURITY-AND-OPERATIONS.md`.

For integration decisions, see `HANDOFF/MASTER-HANDOFF.md`.

---

**Questions? Read `HANDOFF/CLAUDE-ONBOARDING.md` for fresh Claude guidance.**
