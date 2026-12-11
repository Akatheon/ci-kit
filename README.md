# Akatheon Turbo CI kit

Read-only tools that show where your pull requests' CI wait goes, measured from your own GitHub Actions runs, and prove on every pull request that every test still ran.

| Tool | What it answers | How you run it |
|---|---|---|
| **CI wait report** | How long do pull requests wait for checks, and how much of that is test steps? | `npx github:Akatheon/ci-kit wait-report owner/repo`, or `/turbo-ci:ci-wait-report` in Claude Code |
| **Every test ran?** | Did any test that ran on `main` silently stop running on this pull request? | A GitHub Action after your test step |
| **Turbo receipts checked** | Is each Akatheon Turbo receipt in this run signed with our key and unchanged? | A GitHub Action, or `turbo-ci verify-receipt` offline |
| **CI bill** | What did CI cost this month, by event, workflow and runner? | `turbo-ci bill owner/repo --pdf` |
| **PR wait index** | How do public projects compare? | `turbo-ci index --list projects.txt` |
| **MCP server** | The same answers for any coding agent | `turbo-ci-mcp` |

The measuring tools are read-only: they trigger no run, open no pull request and change nothing in your repository, and their reports are files on your machine until you share them. The two setup skills (`every-test-ran`, `turbo-shadow-setup`) edit a workflow only after showing you the change and asking. No figure is a forecast: every number is measured from GitHub's own run records and links to the runs it came from.

## CI wait report

```bash
npx github:Akatheon/ci-kit wait-report fastapi/fastapi
```

It reads the newest 300 pull-request runs of the last 30 days (about one GitHub request per run, with your `gh` login or `GH_TOKEN`) and writes a one-page HTML report:

- the median pull-request wait and the slowest 10%, each linked to its run;
- where the wait went on its slowest path: waiting for a machine, steps before the tests, test steps, steps after, jobs that ran no tests;
- the slowest jobs, runner minutes and re-runs;
- for private repositories, the minutes at GitHub's list price.

Options: `--days`, `--runs`, `--out`, `--json`, `--md`, and `--test-steps "<regex>"` when your test steps have names the default misses. The report lists the step names it counted as tests, so you can check.

## Every test ran?

```yaml
on:
  push:
    branches: [main]        # the census saved here is what pull requests compare with
  pull_request:

permissions:
  contents: read
  actions: read             # to read the base branch's census

jobs:
  tests:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
      # ... your setup ...
      - run: python -m pytest --junitxml=reports/junit.xml
      - if: always()
        uses: Akatheon/ci-kit/actions/test-census@6bfc8469c3616da7236340cdc76c7918a8473c15 # v0.1.0
        with:
          reports: reports/*.xml
```

The job summary says one of three things: every test ran; every missing test is accounted for; or which tests that ran on the base did not run here, by name. It reports and does not fail the job unless you set `fail-on: missing`. With a matrix, give each leg its own `name`.

JUnit XML from any runner works: pytest `--junitxml`, Vitest `--reporter=junit --outputFile.junit=...`, Jest with `jest-junit`. A full example is in [examples/every-test-ran.yml](examples/every-test-ran.yml).

### With Akatheon Turbo

Under Turbo's enforce mode, a pull request runs only the tests its change can reach. Give the census Turbo's receipt and your public key, and the tests Turbo did not select are matched against the job's cryptographically signed receipt:

```yaml
        with:
          reports: reports/*.xml
          turbo-receipt: ${{ steps.turbo.outputs.receipt }}
          public-key: ${{ vars.AKATHEON_RECEIPT_PUBLIC_KEY }}
```

A missing test counts as accounted for only when the receipt checks out against your key and the run's lists add up to the counts the receipt signs. Anything else is reported as missing.

## Turbo receipts checked

Turbo writes one signed receipt per CI job. To hold a merge until every receipt in the run checks out:

```yaml
  receipts-checked:
    needs: tests
    if: always() && github.event_name != 'push'
    runs-on: ubuntu-24.04
    permissions:
      actions: read
    steps:
      - uses: Akatheon/ci-kit/actions/verify-receipts@6bfc8469c3616da7236340cdc76c7918a8473c15 # v0.1.0
        with:
          public-key: ${{ vars.AKATHEON_RECEIPT_PUBLIC_KEY }}
```

Upload each test job's receipt as an artifact named `receipt-<job>`. The check fails when a receipt does not verify against your key, when the run uploaded none, or when a receipt outside shadow mode records a failure its selection missed (in shadow mode every test ran, so that is a warning).

Offline:

```bash
turbo-ci verify-receipt receipt.json --public-key <64 hex characters>
```

Always check against your own key, never the key inside the receipt.

## CI bill

```bash
turbo-ci bill your-org/your-repo --days 30 --pdf
```

One printable page: runner minutes by event, workflow and runner, dollars at GitHub's list price for private repositories, the share of job time in test steps, re-run minutes, and the hours pull requests spent waiting (in dollars only if you pass `--rate`, your hourly cost). A team that would rather not use a personal token can install a GitHub App with read-only Actions access ([app/manifest.json](app/manifest.json)) and pass `--app-id` and `--app-key <private key file>`.

## Claude Code plugin

```text
/plugin marketplace add Akatheon/ci-kit
/plugin install turbo-ci@akatheon
```

Skills: `ci-wait-report`, `every-test-ran`, `verify-receipts`, and `turbo-shadow-setup` (adds Akatheon Turbo in shadow mode, where every test still runs, after showing you the file). The plugin also starts the MCP server. The skills follow the open Agent Skills format, so other agents that read `SKILL.md` can use them too.

## MCP server

```json
{ "mcpServers": { "turbo-ci": { "command": "npx", "args": ["-y", "-p", "github:Akatheon/ci-kit", "turbo-ci-mcp"] } } }
```

Tools: `ci_wait_report`, `test_census_diff`, `verify_turbo_receipt`, and `turbo_savings`, which does not predict a saving: it returns the measured share of wait in test steps and how a 7-day shadow run measures the rest.

## How the numbers are defined

Every definition lives in one place, [src/core/metrics.mjs](src/core/metrics.mjs), and is printed at the foot of every report:

- **A push** is the pull-request runs GitHub started together (within 2 minutes) for one head commit. Runs started later for the same commit, by a label or a re-open, are left out.
- **Wait** is the first attempt's wall clock from the first run's creation to the last job finishing.
- **The slowest path** walks back from the last job to finish through the jobs it waited for, in the same run.
- **Test steps' share** is the test steps' seconds on those paths over the summed waits.
- **Runner minutes** round each job up to a whole minute, as GitHub bills them. Dollars use GitHub's list price for standard hosted runners and appear only for private repositories.

## Requirements and privacy

Node.js 20 or later, no dependencies. Run any command with `npx github:Akatheon/ci-kit <command>`, or install once with `npm install -g github:Akatheon/ci-kit` to get `turbo-ci` and `turbo-ci-mcp`. The GitHub token is read from `GH_TOKEN`, `GITHUB_TOKEN` or `gh auth token`, kept in memory and never printed or written. The tools talk only to the GitHub API.

## Licence

MIT. Akatheon Turbo itself is a separate product: [turbo.akatheon.com](https://turbo.akatheon.com).
