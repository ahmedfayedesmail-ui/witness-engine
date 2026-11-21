# WITNESS — Complete Claude Package

This ZIP contains the complete handoff for the next WITNESS implementation session.

## What to do

1. Open the existing WITNESS repository in Claude Code.
2. Confirm you are on `release/complete-living-trace-integration`.
3. Upload this ZIP to Claude Code.
4. Send the short message below. Do not send separate old prompts or duplicate instructions.

## Send this message to Claude

Please read and follow all four files in this package before editing anything. `01-CLAUDE-INSTRUCTIONS.md` is the controlling implementation brief for all three tasks. `03-WITNESS-Website-Handoff.md` and `02-WITNESS-Website-Source.html` are website design/content references; their older website-only scope restrictions are superseded by the explicit three-task authorization in file 01.

Important website correction: the pricing section must show THREE full plan cards — Free ($0, request-only/no self-service checkout), Pro ($99/month per repository), and Enterprise Shield (in development/deferred, no price and no purchase path). The current HTML reference only gives Pro a full card, so expand it rather than copying that limitation. The public Pro price is locked at $99/month/repository and must not be changed until the owner explicitly revisits pricing after the first three paying customers. A private $19/month offer may be made directly to the first three customers only; it must never appear on the website, public FAQs, public legal pages, or public pricing materials.

Treat $99/month/repository as the locked public Pro price. The $19/month offer is private for the first three customers in direct conversations only; never put it on the website or in public materials, and do not change billing/payment behavior to implement it. Preserve all existing local work. Implement and verify the three authorized tasks, make one local commit only after successful verification, and do not push, run CI, change Vercel settings, or deploy. Report exact evidence and remaining blockers; do not claim production readiness without production verification.

## Package contents

- `00-START-HERE.md` — this entry point and the one message to send.
- `01-CLAUDE-INSTRUCTIONS.md` — the complete controlling implementation brief for the Owner Dashboard, real contact delivery, and full website redesign.
- `02-WITNESS-Website-Source.html` — visual/content reference HTML.
- `03-WITNESS-Website-Handoff.md` — Designobo-derived website handoff and design requirements.

## Design references

- Main Designobo project: https://designobo.com/projects/233?screens=2399
- Additional Designobo page: https://designobo.com/projects/233/pages/256?screens=2399
