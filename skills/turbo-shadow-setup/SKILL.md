---
name: turbo-shadow-setup
description: Use when someone wants to try Akatheon Turbo, run a shadow audit, or "see how many tests our PRs actually need" on GitHub Actions with pytest, Vitest or Jest. Adds one new workflow file in shadow mode, where every test still runs; asks before writing it. Not for other CI providers or test runners (point them to turbo.akatheon.com/start).
license: MIT
compatibility: GitHub Actions on Linux x64 runners; pytest, Vitest or Jest.
metadata:
  version: "0.1.0"
  homepage: https://turbo.akatheon.com/start
---

# turbo-shadow-setup: a 7-day shadow audit, every test still running

Shadow mode runs the whole suite as today. Each job's summary shows which tests Turbo would have skipped and whether skipping them would have missed a failure, with one cryptographically signed receipt per CI job. After a week of pull requests, the team has its own measured answer. Nothing is skipped until someone turns enforce on.

## Rules

1. **One new file by default; nothing else changes without a yes.** `.github/workflows/akatheon-turbo.yml`. Never change required checks or branch protection. Show the file, or the diff, and ask before writing it.
2. **Every test keeps running.** Shadow mode only. Never write `mode: enforce`; that is the team's decision after the audit.
3. **No predictions.** Never tell the person how much time Turbo will save or how many tests it will skip. The shadow run measures it.
4. **Say what it costs before writing.** A separate workflow runs the suite a second time on every pull request for the week: on a private repository that doubles the test job's billed minutes. The other route is to replace the existing test step with the Turbo step in shadow mode (it runs the same command, every test, so the job passes and fails as before); that is an edit to the existing workflow, so offer it, show the diff, and let the person choose.
5. **Secrets stay secrets.** Never print, ask for or write a key's value. Private repositories read the key from the secret `AKATHEON_CI_TOKEN`; public repositories need no key.

## Steps

1. Read the existing pull-request test workflow: the runner, the install steps, the language version and the exact test command. Confirm the stack is pytest, Vitest or Jest on GitHub Actions; otherwise stop and point to https://turbo.akatheon.com/start for the guided setup.
2. Check visibility: `gh repo view --json visibility -q .visibility`.
3. Ask which route the person wants (rule 4), then for the separate workflow write `.github/workflows/akatheon-turbo.yml` from the template below, with the repository's own checkout, setup and install steps copied as they are, and its own test command as `command`:
   ```yaml
   # Akatheon Turbo: shadow mode on every pull request. Every test runs.
   name: akatheon-turbo
   on:
     push:
       branches: [main]          # the default branch
     pull_request:
     workflow_dispatch:          # run once by hand to record certificates
   permissions:
     contents: read
   jobs:
     certificates:
       if: github.event_name == 'push' || github.event_name == 'workflow_dispatch'
       runs-on: ubuntu-24.04
       steps:
         # ... the repository's checkout, setup and install steps, as they are ...
         - uses: akatheon/turbo@v1
           with:
             mode: refresh       # keeps the default branch's certificates current
             command: python -m pytest
             license-key: ${{ secrets.AKATHEON_CI_TOKEN }}   # private repositories only
     tests:
       if: github.event_name == 'pull_request'
       runs-on: ubuntu-24.04
       steps:
         # ... the same steps ...
         - uses: akatheon/turbo@v1
           with:
             mode: shadow        # every test runs
             command: python -m pytest
             license-key: ${{ secrets.AKATHEON_CI_TOKEN }}   # private repositories only
   ```
   - Public repository: delete both `license-key` lines.
   - Private repository: the person gets a trial key at https://turbo.akatheon.com/start and stores it as the secret `AKATHEON_CI_TOKEN` themselves (`gh secret set AKATHEON_CI_TOKEN`).
   - Vitest: the command is the project's own (`npx vitest run`); Turbo records through `@vitest/coverage-v8`, so mention that installing it once (matching the Vitest version) avoids a download from npm.
   - For the one-step route, edit the existing workflow instead of adding a file, keeping certificates and the shadow step in that one workflow, as the template does: add `workflow_dispatch` to its `on:` block and the template's `certificates` job; then, in the test job, keep the existing test step for every event but pull requests (`if: github.event_name != 'pull_request'`) and add the Turbo step for pull requests (`if: github.event_name == 'pull_request'`, `mode: shadow`, the same command). Pull requests then run the suite once; the certificates job runs it once more on each push to the default branch.
   - To pin the release by commit instead of `@v1`, use the 40-character SHA from the release notes at https://github.com/akatheon/turbo/releases, with the version in a comment.
4. After the person merges it: run the workflow once by hand (`gh workflow run akatheon-turbo.yml`) so the default branch has certificates, then open a pull request. Its `tests` job summary shows the shadow result.
5. Optional, recommended: add the `every-test-ran` check to the same job, so the summary also confirms by name that no test vanished.

## After the week

Read the job summaries together: what would have been skipped, and whether any skip would have missed a failure. Turning enforce on, the merge-queue backstop (every test runs before merge) and signing receipts with the team's own key are in the Turbo README and at https://turbo.akatheon.com/docs.
