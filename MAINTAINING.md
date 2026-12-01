# Release a reviewed package

Contributors use a conventional PR title such as `fix(router): retain the parent scope`. The title check runs on PR edits and updates. For a user-facing change, run `npm run changeset`, select the bump and describe its impact. Commit the resulting Markdown file. Tooling-only PRs can omit a changeset. The project and starter use the MIT license in LICENSE. Review rights and notices for new code or assets before merging.

## Prepare a version

After a changeset reaches main, the Changesets workflow opens or updates a version PR with the manifest, root lockfile and CHANGELOG.md. For this to work, an owner must enable **Settings → Actions → General → Allow GitHub Actions to create and approve pull requests**. Maintainers review and merge the version PR. If checks on a bot-created PR need approval, review the diff and run the required checks before merging. Teams that prefer manual version preparation can run `npm ci --ignore-scripts --no-audit` and `npm run release:version` on a version branch.

## Bind the staging identity before the first dispatch

1. In GitHub create the **npm-stage** environment. Allow deployments only from the **main branch**. Protect main, release tags and workflow edits with repository review rules. The environment restriction is important because a workflow file on another ref could change its own job conditions.
2. In npm package settings for **effect-ui-route-tree**, configure the GitHub Actions trusted publisher for owner **cill-i-am**, repository **effect-ui-route-tree**, workflow filename **stage.yml**, environment **npm-stage**. Use the stage-only allowed action. Leave direct publishing and dist-tag management disabled. This workflow uses GitHub-hosted runners and short-lived OIDC credentials. It needs no npm token or registry secret.
3. Check that the promoting maintainer has package access and working 2FA. Keep the environment name and the trusted workflow filename in sync when renaming either. [npm trusted publishers](https://docs.npmjs.com/trusted-publishers/)

## Stage and approve

At the reviewed version commit on main, create the matching release tag (for example `v0.28.3` for manifest version `0.28.3`). Make that tag available in the repository. In **Actions → Stage reviewed npm tarball → Run workflow**, select main and enter the stable version without the leading v. Dispatch while main is at that tagged commit.

The preparation job checks the tag, manifest, registry and version floor, tests the package, then packs once. It prints the file list and records the tarball SHA-256 in the run summary. The OIDC job downloads that run's artifact, verifies its digest and stages the exact file. Package build and lifecycle scripts run outside the OIDC job.

Review the stage in npm's **Staged Packages** tab or with `npm stage list effect-ui-route-tree` and `npm stage view <stage-id>`. Run `npm stage download <stage-id>` and compare the downloaded tarball SHA-256 with the GitHub summary, then inspect its files. Approve the corresponding stage with maintainer 2FA in npm or using `npm stage approve <stage-id>`. If a run stopped after contacting npm, inspect the existing stages before rerunning. Resume review if the matching stage already exists. A published version requires a fresh version. [npm staged publishing](https://docs.npmjs.com/staged-publishing/)

## Local checks

Use Node 26.13.1 and npm 11.20.0. From the repository root:

```sh
npm ci --ignore-scripts --no-audit
npm test
mkdir -p .release-check
node scripts/check-pack.mjs .release-check
printf '%s\n' 'feat(router): retain a scope' | ./node_modules/.bin/commitlint
actionlint .github/workflows/*.yml
```

The pack check prints the digest on stdout and the exact archive paths on stderr. Run `node scripts/test-release.mjs` for a disposable version change, a rejected PR title and an offline negative staging guard. It does not contact the staging endpoint.
