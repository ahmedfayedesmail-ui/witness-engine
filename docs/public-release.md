# WITNESS public release

This document defines the first public-release path for the local-first WITNESS core.

## Release contract

A public package release is allowed only when all of the following are true:

1. `npm test` passes.
2. `npm run pack:check` passes.
3. `node ./bin/witness.js doctor` reports a usable local runtime, or clearly reports the expected missing browser capability.
4. The npm tarball contains no fixtures, tests, run artifacts, environment files, or private-key formats.
5. The GitHub CI workflow is green.

## Package identity

The repository publishes the CLI package as `@witness-engine/cli` and exposes the `witness` executable.

The package is configured as a public scoped package. npm requires a public scoped package to be published with public access (for example, `npm publish --access public`) unless the package configuration is set to enforce that visibility.

## Maintainer release steps

From the release commit:

```bash
npm run release:check
npm publish --access public
```

Before the first publication, the maintainer must have an npm account with permission to publish the `@witness-engine` scope. The repository cannot create that account or grant the scope itself.

For CI publishing, configure npm trusted publishing for this repository and keep publishing credentials out of the repository. Do not add registry tokens to source files, grants, profiles, fixtures, or evidence bundles.

## Consumer quickstart after publication

```bash
npx --yes @witness-engine/cli doctor
npx --yes @witness-engine/cli setup
npx --yes @witness-engine/cli scan --help
```

The existing authorization-first control plane remains unchanged. Package publication does not grant permission to scan targets.

## Deliberate non-goals

The public release does not add hosted storage, cloud credentials, arbitrary third-party crawling, destructive browser actions, or an AI authority over release decisions.
