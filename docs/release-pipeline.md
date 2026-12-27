# Release pipeline

PR CI checks the source. Publishing calls the same verification workflow before building a linux/amd64 candidate, validates configuration without starting the application, boots it with a disposable database and no external network, upgrades a disposable prior-release database and checks that existing data survives, and publishes that exact local image with a SHA tag. The immutable digest is the release identity. The image exposes its source revision and migration version in its health response.

Merging to main publishes the image and nothing more. No job opens a release PR, and hawk_suite's Deploy installs only the image digests in its `releases/production.json`, so a deploy before the release PR merges reinstalls the old version. To ship a merge:

1. Wait for **Publish container** to finish on main.
2. In hawk_suite, run `python3 scripts/promote.py hawk-mod` on a branch, which writes the new revision and digest to `releases/production.json`, and open a PR. In Claude Code, `/ship hawk-mod` in that repository does this step.
3. Merge that PR. This does not deploy.
4. Run **Actions → Deploy → Run workflow** from hawk_suite's main.

hawk_suite's `docs/continuous-deployment.md` has the details. Version-tag builds publish an immutable candidate without proposing a production release.

Production remains gated in hawk_suite. `.hawk/app.json` documents the image contract. `node scripts/deploy-check.mjs` in the image validates configuration without touching SQLite or external services. Changes to configuration, health or storage must update that contract. No production values belong in it.
