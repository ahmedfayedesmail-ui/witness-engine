export const PROCESS_ENGINE_MANIFEST_SCHEMA = 'witness-process-engine-manifest.v1';
export const PROCESS_ENGINE_RESULT_SCHEMA = 'witness-process-engine-result.v1';
export const PROCESS_ENGINE_CAPABILITY_SCHEMA = 'witness-process-engine-capabilities.v1';

export const PROCESS_ENGINE_IDS = Object.freeze({
  native: 'witness-native-process-engine',
  rust4pm: 'rust4pm'
});

const NATIVE_CAPABILITIES = Object.freeze([
  'case-centric.event-log.validate',
  'case-centric.variant-analysis',
  'case-centric.performance-summary',
  'case-centric.variant-drift',
  'multi-run.immutable-baseline',
  'witness-scan.v5.adapter',
  'witness-run.provenance-derivation-audit',
  'witness-run.semantic-scope-guard',
  'csv.explicit-column-mapping',
  'xes.import-xml-safe-subset',
  'ocel2.json.import',
  'ocel2.object-relationship-summary',
  'ocel2.explicit-object-type-projection',
  'reference-model.transition-conformance',
  'case-centric.directly-follows-structure-discovery',
  'variant-sequence.edit-similarity',
  'insights.evidence-linked-plain-language-en-es-ar'
]);

// These are upstream-documented capabilities, not a claim that they have been
// enabled in this runtime. The adapter only exposes an operation after a live probe.
const RUST4PM_DOCUMENTED_CAPABILITIES = Object.freeze([
  'xes.import-export',
  'ocel2.import-export',
  'case-centric.dfg-discovery',
  'case-centric.petri-net-discovery',
  'case-centric.alignment-based-conformance',
  'object-centric.dfg-discovery',
  'object-centric.declare-discovery',
  'object-centric.declare-conformance',
  'ocel2.json-import-export',
  'ocel2.xml-import-export',
  'ocel2.sqlite-import-export-with-feature'
]);

export function buildProcessEngineManifest({ rust4pm = null } = {}) {
  const rustState = rust4pm?.available === true ? 'available' : (rust4pm?.available === false ? 'unavailable' : 'not-probed');
  return {
    schema: PROCESS_ENGINE_MANIFEST_SCHEMA,
    status: 'capability-scoped',
    deploymentScope: 'witness-repository-working-copy',
    witnessRepositoryIntegrated: true,
    productionReady: false,
    engines: [
      {
        id: PROCESS_ENGINE_IDS.native,
        kind: 'in-process',
        status: 'available',
        version: 'witness-0.9.1-process-mining',
        capabilities: [...NATIVE_CAPABILITIES],
        productionReady: false,
        evidence: 'Integrated into the WITNESS repository source working copy and covered by focused tests; this does not establish canonical-branch acceptance or production readiness.'
      },
      {
        id: PROCESS_ENGINE_IDS.rust4pm,
        kind: 'external-process-adapter',
        status: rustState,
        version: rust4pm?.version ?? null,
        versionVerified: rust4pm?.versionVerified === true,
        executable: rust4pm?.executable ?? null,
        operationalCapabilities: Array.isArray(rust4pm?.operationalCapabilities) ? [...rust4pm.operationalCapabilities] : [],
        upstreamDocumentedCapabilities: [...RUST4PM_DOCUMENTED_CAPABILITIES],
        productionReady: false,
        reason: rust4pm?.reason ?? 'Optional engine; runtime probe, version pinning and integration tests are still required.'
      }
    ],
    policy: {
      externalEngineOptIn: true,
      autoInstallExternalBinaries: false,
      invokeThroughShell: false,
      fallbackOnFailure: false,
      silentDataLossAllowed: false,
      productionRequiresPinnedVersion: true,
      productionRequiresCapabilityContractTests: true,
      unknownCapabilitiesAreDisabled: true
    }
  };
}

export function listNativeProcessCapabilities() {
  return [...NATIVE_CAPABILITIES];
}

export function listRust4PmDocumentedCapabilities() {
  return [...RUST4PM_DOCUMENTED_CAPABILITIES];
}
