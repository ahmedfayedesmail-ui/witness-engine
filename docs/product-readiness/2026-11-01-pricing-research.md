# Pricing Research and Recommendation

2026-11-01. Research for lower pricing strategy per owner request.

## Competitor Pricing (Official Sources)

### Cypress Cloud
- Free: $0 (10 users, 500 test results/month)
- Team: $67/month ($799 annually, 50 users, 120k test results/year)
- Business: $267/month ($3,199 annually, 50 users, 120k+ test results/year)
- Enterprise: Custom

### Checkly (Synthetic Monitoring)
- Hobby: $0 (10 monitors, 1k browser checks, 10k API checks)
- Starter: $45/month (50 monitors, 3k browser, 25k API)
- Team: $133/month (75 monitors, 12k browser, 100k API)
- Enterprise: Custom

### Percy (Visual Testing)
- Free: 5,000 screenshots/month
- Desktop: $199/month ($149/month annually, 10k-25k screenshots)
- Desktop & Mobile: $599/month (annually)
- Enterprise: Custom

## Current WITNESS Pricing (as of 61bff7b)

> **Historical input to this research.** The prices below are what the config held when this analysis was written; the recommendation at the end of this document was adopted on 2026-11-01. Current truth is `src/commercial-config.js`.

- Free: $0 (one repository, signed-out personas only)
- Pro: $499/month per repository
- Enterprise Shield: $1,499/month per repository (deferred)

## Gap Analysis

**Current positioning:** WITNESS Pro at $499/month is:
- 7.5× higher than Cypress Team ($67/month)
- 11× higher than Checkly Starter ($45/month)
- 2.5× higher than Percy Desktop ($199/month)
- 1.9× higher than Cypress Business ($267/month)

**Problem:** Current pricing assumes enterprise-only validation value without customer evidence. The $499 pilot price was never validated with paying customers—it was an untested hypothesis.

## Recommendation: Lower Entry Tier

**Recommended Pro pricing: $99/month per repository**

### Rationale

1. **Market positioning:** Lands between Checkly Starter ($45) and Percy Desktop ($199), appropriate for specialized behavior validation
2. **Customer discovery:** Enables faster customer acquisition to validate value hypothesis
3. **5× reduction:** Dramatic enough to signal serious market entry without claiming unsustainable pricing
4. **Still premium:** Reflects specialized capability (behavior contradiction detection) not commodity synthetic monitoring
5. **Repository scope:** Per-repository pricing matches Git-native workflow tools (not per-seat like generic SaaS)

### Pricing Ladder (Recommended)

- **Free:** $0 (one repository, signed-out personas)
- **Pro:** $99/month per repository (signed-in personas, claim checks, evidence)
- **Enterprise Shield:** $499/month per repository (collision, dashboard, cross-origin, strict gate)

Enterprise Shield moves to the old Pro price. Teams needing multi-persona collision and strict release gates justify higher pricing.

## Implementation Notes

- Lemon Squeezy product/variant needs update (O10/O11 in closure register)
- Site copy, commercial config, tests, and legal docs must stay synchronized
- Current $1,500 Claim Check pilot price is independent (service, not license)
- No claims about "validated pricing" until real customers pay and retain

## Sources

- Cypress pricing: https://www.cypress.io/pricing
- Checkly pricing: https://www.checklyhq.com/pricing
- Percy pricing: https://percy.io/pricing

All prices verified 2026-11-01.
