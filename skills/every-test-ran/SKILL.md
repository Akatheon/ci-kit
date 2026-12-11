---
name: every-test-ran
description: Use when someone wants CI to show, on every pull request, that no test silently stopped running ("did every test run?", "catch tests that vanish", "guard against skipped tests", or before adopting any tool that runs fewer tests). Adds one read-only GitHub Actions step after the test step; asks before editing any workflow.
license: MIT
compatibility: GitHub Actions with JUnit XML test reports (pytest --junitxml, the Vitest or Jest junit reporter).
metadata:
  version: "0.1.0"
  homepage: https://turbo.akatheon.com
---

# every-test-ran: a census of every test, compared by name

The check reads the job's JUnit reports, saves the list of tests that ran (a census) as an artifact, and compares it by name with the latest census from the base branch. The job summary says one of: every test ran; every missing test is accounted for (under Turbo enforce, by the job's signed receipt); or which tests that ran on the base did not run here. It reports by default and fails the job only with `fail-on: missing`.

## Rules

1. **Show the diff and ask before changing any workflow file.** Change only the test job you are asked about. Never widen `permissions` beyond adding `actions: read`, and never add `pull_request_target`.
2. **Pin the action by its full commit SHA**, as shown below, or the newer one from the kit's release notes (https://github.com/Akatheon/ci-kit/releases), with the version in a comment.
3. **Never make a test run less to make the check pass.**

## Steps

1. Read the workflow that runs the tests on pull requests. Find how the tests produce JUnit XML. If they don't, add the reporter flag to the existing test command and nothing else:
   - pytest: `--junitxml=reports/junit.xml`
   - Vitest: `--reporter=default --reporter=junit --outputFile.junit=reports/junit.xml`
   - Jest: add `jest-junit` as a dev dependency and `--reporters=default --reporters=jest-junit` with `JEST_JUNIT_OUTPUT_DIR=reports`
2. Make sure the workflow also runs on `push` to the default branch (the census saved there is what pull requests compare against), and that the job has `actions: read`.
3. After the test step, add:
   ```yaml
         - if: always()
           uses: Akatheon/ci-kit/actions/test-census@6bfc8469c3616da7236340cdc76c7918a8473c15 # v0.1.0
           with:
             reports: reports/*.xml
             # name: tests-${{ matrix.python }}   # one name per matrix leg
   ```
   With Akatheon Turbo in the same job, give it the receipt and your public key so tests Turbo skipped are matched against the signed receipt:
   ```yaml
             turbo-receipt: ${{ steps.turbo.outputs.receipt }}
             public-key: ${{ vars.AKATHEON_RECEIPT_PUBLIC_KEY }}
   ```
4. Explain the first run: until a push to the default branch has saved a census, the summary says there is nothing to compare with yet.

## What it can and cannot say

Tests are matched by the names in the JUnit reports. A Turbo receipt signs how many tests were skipped, and names the tests a change removed; the names of skipped tests come from the run's own lists, which must add up to the signed counts or they are not used.
