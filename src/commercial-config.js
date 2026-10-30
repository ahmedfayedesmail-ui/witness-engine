
export const COMMERCIAL_CONFIG_SCHEMA = 'witness-commercial-config.v1';
export const COMMERCIAL_CURRENCY = 'USD';
export const COMMERCIAL_BILLING_INTERVAL = 'monthly';
export const MANUAL_OVERRIDE_BILLING_STATUS = 'MANUAL_OVERRIDE';
export const PERPETUAL_LICENSE_EXPIRES_AT = '9999-12-31T23:59:59.999Z';

export const COMMERCIAL_PLANS = Object.freeze({
  free: Object.freeze({
    plan: 'free',
    displayName: 'Free',
    priceUsd: 0,
    priceEgpApprox: 0,
    unit: 'repository',
    billingInterval: null,
    availability: 'available',
    features: Object.freeze(['full-scan', 'auto-generation']),
    policy: Object.freeze({
      requiresSignedLicense: true,
      // A licence names one repository, so the licence binding enforces this.
      maxRepositories: 1,
      // Free runs signed-out personas only; a saved session (witness auth, --profiles, --profile) needs a paid plan.
      signedInPersonas: false,
      collision: false,
      evidenceDashboard: false
    })
  }),
  pro: Object.freeze({
    plan: 'pro',
    displayName: 'Pro',
    priceUsd: 499,
    priceEgpApprox: 25950,
    unit: 'repository',
    billingInterval: COMMERCIAL_BILLING_INTERVAL,
    availability: 'available',
    features: Object.freeze([
      'full-scan',
      'auto-generation',
      'behavioral-causality',
      'behavioral-archaeology',
      'counterfactual-basic',
      'impossible-state-basic'
    ]),
    policy: Object.freeze({
      requiresSignedLicense: true,
      signedInPersonas: true,
      collision: false,
      evidenceDashboard: false
    })
  }),
  'enterprise-shield': Object.freeze({
    plan: 'enterprise-shield',
    displayName: 'Enterprise Shield',
    priceUsd: 1499,
    priceEgpApprox: 77950,
    unit: 'repository',
    billingInterval: COMMERCIAL_BILLING_INTERVAL,
    availability: 'deferred',
    availabilityReason: 'Nothing only Enterprise Shield includes has been shown end to end on an application WITNESS did not write (docs/product-readiness/2026-10-30-commercial-packaging.md, section 4).',
    features: Object.freeze([
      'full-scan',
      'auto-generation',
      'behavioral-causality-full',
      'behavioral-archaeology-deep',
      'counterfactual-full',
      'impossible-state-full',
      'multi-persona-collision',
      'evidence-dashboard',
      'cross-origin-observation',
      'strict-release-gate'
    ]),
    policy: Object.freeze({
      requiresSignedLicense: true,
      signedInPersonas: true,
      collision: true,
      evidenceDashboard: true,
      crossOriginObservation: true
    })
  })
});

export const COMMERCIAL_ADDONS = Object.freeze({
  'protection-engine': Object.freeze({
    id: 'protection-engine',
    displayName: 'Protection Engine Add-on',
    priceUsd: 999,
    priceEgpApprox: 51950,
    unit: 'repository',
    billingInterval: null,
    billingType: 'one-time',
    availability: 'withdrawn',
    availabilityReason: 'Not sold separately: witness protect is part of Enterprise Shield release governance (the strict-release-gate entitlement).',
    requiresPlans: Object.freeze(['enterprise-shield']),
    features: Object.freeze([
      'protection-engine',
      'critical-workflow-protection',
      'signed-defense-proof'
    ])
  })
});

export const PLAN_FEATURES = Object.freeze(
  Object.fromEntries(
    Object.entries(COMMERCIAL_PLANS).map(([plan, config]) => [plan, config.features])
  )
);

// Plan and add-on ids arrive from licenses, webhooks and requests. Look them up as own
// keys so names such as "constructor" or "__proto__" are unsupported, not inherited values.
export function ownEntry(table, key) {
  return Object.hasOwn(table, String(key)) ? table[key] : undefined;
}

export function getCommercialPlan(plan) {
  const config = ownEntry(COMMERCIAL_PLANS, plan);
  if (!config) throw new Error('Unsupported commercial plan: ' + String(plan));
  return config;
}

// Whether an offer can be bought. A deferred or withdrawn offer keeps its code, price, features and the licences already
// issued for it; only a new purchase is refused (services/billing/fulfillment.js prepareActivation).
export const OFFER_AVAILABILITY = Object.freeze(['available', 'deferred', 'withdrawn']);

/** The offers in a purchase (a plan and its add-ons) that are not on sale, with the reason. Empty when all are. */
export function unavailableOffers({plan, addOnIds = []} = {}) {
  const offers = [ownEntry(COMMERCIAL_PLANS, plan), ...addOnIds.map((id) => ownEntry(COMMERCIAL_ADDONS, id))].filter(Boolean);
  return offers.filter((offer) => offer.availability !== 'available')
    .map((offer) => ({id: offer.plan || offer.id, displayName: offer.displayName, availability: offer.availability, reason: offer.availabilityReason || null}));
}

export function assertCommercialConfig() {
  for (const [plan, config] of Object.entries(COMMERCIAL_PLANS)) {
    if (config.plan !== plan) throw new Error('Commercial plan key mismatch: ' + plan);
    if (!Number.isFinite(config.priceUsd) || config.priceUsd < 0) throw new Error('Invalid USD price for plan: ' + plan);
    if (!Number.isFinite(config.priceEgpApprox) || config.priceEgpApprox < 0) throw new Error('Invalid EGP display price for plan: ' + plan);
    if (!Array.isArray(config.features) || !config.features.length) throw new Error('Plan features are required: ' + plan);
    if (!OFFER_AVAILABILITY.includes(config.availability)) throw new Error('Invalid availability for plan: ' + plan);
  }
  for (const [id, addOn] of Object.entries(COMMERCIAL_ADDONS)) {
    if (!OFFER_AVAILABILITY.includes(addOn.availability)) throw new Error('Invalid availability for add-on: ' + id);
  }
  return true;
}
assertCommercialConfig();
