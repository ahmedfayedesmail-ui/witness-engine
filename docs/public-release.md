# WITNESS public release

This document defines the first public-release path for the local-first WITNESS core.

## License and ownership

WITNESS is distributed under the repository's **WITNESS Proprietary Source-Available License 1.0**.

Copyright (c) 2026 Ahmed Fayed Abdel Mohsen Ismail (أحمد فايد عبد المحسن إسماعيل).

The source may be publicly visible and the npm package may be publicly installable, but public visibility does **not** grant permission to resell, sublicense, redistribute, or commercialize WITNESS. Commercial use or redistribution requires separate written permission from the copyright holder.

npm supports custom licenses through `"license": "SEE LICENSE IN LICENSE"` when a package does not use a standard SPDX license. urlnpm package.json license documentationhttps://docs.npmjs.com/cli/v11/configuring-npm/package-json/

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

The first publication is the bootstrap step. npm trusted publishing is configured on an already-existing package, so the repository cannot use OIDC to create this first package from an empty npm registry entry.

After the package exists on npm, configure a GitHub Actions trusted publisher for:

- GitHub account/organization: `ahmedfayedesmail-ui`
- Repository: `witness-engine`
- Workflow filename: `publish.yml`

The checked-in `.github/workflows/publish.yml` workflow uses Node 24, requests the OIDC `id-token: write` permission, verifies that the pushed tag exactly matches the package version, reruns the unit/package-safety checks, and then runs `npm publish --access public`.

Future releases are therefore performed by pushing a matching version tag such as `v0.9.1`; no long-lived npm publish token is stored in the repository.

## Consumer quickstart after publication

```bash
npx --yes @witness-engine/cli doctor
npx --yes @witness-engine/cli setup
npx --yes @witness-engine/cli scan --help
```

The existing authorization-first control plane remains unchanged. Package publication does not grant permission to scan targets.

## Deliberate non-goals

The public release does not add hosted storage, cloud credentials, arbitrary third-party crawling, destructive browser actions, or an AI authority over release decisions.


## Repository visibility

The WITNESS engineering repository is private. Public customer distribution is through the npm package and public product documentation; no public-source-access promise is made by the release contract.
