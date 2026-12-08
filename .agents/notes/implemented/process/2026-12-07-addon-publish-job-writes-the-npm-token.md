# Agent Note: The addon publish job writes the npm token into the config it reads

Status: implemented

## Problem

The first real publication of `@eddym06/node-addon-system@0.1.2` (run 47946782643, dispatched from tag `node-addon-system-v0.1.2`) passed every build leg and the pack job, then failed in fifteen seconds with `E404` for `PUT /@eddym06%2fnode-addon-system-darwin-arm64`. The registry answers `404` rather than `401` for an unauthenticated write to a package name, so the failure reads as a missing package instead of a missing credential.

The job authenticated indirectly: `actions/setup-node` with `registry-url` writes `//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}` into `NPM_CONFIG_USERCONFIG`, and a separate step appended `NODE_AUTH_TOKEN` to `GITHUB_ENV` only when the secret was non-empty, printing nothing when it was not. The same token published all five packages from a workstation minutes later, so the credential was valid and the runner never applied it.

Writing the token into that file did not fix it. The 0.1.3 publication (run 47996805642, tag `node-addon-system-v0.1.3`) reached the registry with the token in place and still answered `E404` for the same `PUT`, and removing the job's `id-token: write` permission changed nothing (run 47997798503).

The cause was the environment, not the job. `npm-publish` carries its own `NPM_TOKEN` secret, created 2026-09-24, and an environment secret shadows the repository secret of the same name for every job that declares that environment. The publish job therefore authenticated with a stale credential. A probe workflow dispatched from `main` with no environment applied the same repository secret, printed `userconfig=… lines=1 tokenlen=40`, and `npm whoami` succeeded — the same value the publish job could not reach.

## Decision

The publish job writes the token itself, from a step-level `${{ secrets.NPM_TOKEN }}`, into the user config the publish step reads (`${NPM_CONFIG_USERCONFIG:-$HOME/.npmrc}`), and fails with an explicit `::error::` when the secret is empty. The publish step also carries `NODE_AUTH_TOKEN` in its own environment, so a config that interpolates the variable still resolves. The job keeps only `contents: read`, so no OIDC environment exists for the CLI to prefer over the token, and the `npm-publish` environment secret holds the credential the release actually uses; the repository-level copy stays for workflows that do not declare the environment.

The 0.1.2 family was completed by publishing the artifacts that same run built: the four platform tarballs came from `npm-tarballs` and were published unchanged, and the entry tarball came from a workstation `pnpm pack`.

## Consequences

- A missing or empty secret is now a named failure at the step that needs it, instead of one registry 404 per package after four platform builds have already run.
- The published `@eddym06/node-addon-system@0.1.2` entry tarball is not byte-identical to the one the run packed (a `pnpm pack` on Windows and on Linux produce different archives). The publish script compares published integrity before writing, so re-running the publish job for this version stops on the entry package with "already published with different content"; the next version publishes entirely from CI.
- The workflow file a dispatch runs is the one at the dispatched ref, so this repair reaches the next release tag rather than the tag already cut.
- A trusted publisher, once configured per package on npmjs.com, is the stronger credential and would let the job authenticate with OIDC again; the token stays because a brand-new package name cannot have one before its first publication.

## Alternatives considered

- **Keeping the `GITHUB_ENV` fallback and only adding the empty check.** Rejected: it still depends on `setup-node`'s placeholder resolution, which is the part that did not take effect.
- **Passing the token only as a step environment variable.** Rejected: the failure showed the user config is what npm actually reads here, and naming the file removes the ambiguity on both sides.
- **Re-running the 0.1.2 publish job with `--force`-style overrides.** Rejected: the publish script refuses a version whose published bytes differ, and that refusal is the property that makes an interrupted publication safe.
- **Bumping to 0.1.3 to publish from CI.** Rejected for this release: the platform binaries had already been built for 0.1.2, and republishing them at a new version would ship artifacts the traceagent family does not require.
