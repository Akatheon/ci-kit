---
name: verify-receipts
description: Use when someone wants to check an Akatheon Turbo receipt ("is this receipt genuine?", "verify what CI skipped", "check the receipts before merge"), or to require that every Turbo job's receipt checks out before a pull request merges. Offline and read-only.
license: MIT
compatibility: Node.js 20+. A receipt file (receipt.json from a Turbo job or its artifact) and the repository's receipt public key.
metadata:
  version: "0.1.0"
  homepage: https://turbo.akatheon.com/verify
---

# verify-receipts: check a Turbo receipt offline

Turbo signs one receipt per CI job: what ran, what was skipped, what failed, and any failure a skip would have missed. A receipt is genuine when it was signed with the repository's own key and has not changed by a byte since.

## Rules

1. **Check against the repository's key, never the key inside the receipt.** Anyone can sign a receipt with a key of their own. The key is the team's `public-key` (often the repository variable `AKATHEON_RECEIPT_PUBLIC_KEY`); it is not a secret.
2. **Read the receipt as text.** Re-saving it through a JSON tool can change how numbers are written and break the signature.
3. **Say only what the check shows:** signed with this key and unchanged, or not, and why.

## One receipt

```bash
node "${CLAUDE_PLUGIN_ROOT}/cli/turbo-ci.mjs" verify-receipt path/to/receipt.json --public-key <64 hex characters>
```

It prints `valid` or `NOT valid` with the reason. A receipt from a GitHub run can be fetched with `gh run download <run id> -R OWNER/NAME -n <artifact name>`.

## Before every merge

To make a pull request wait until every Turbo job's receipt checks out, add a job after the test jobs:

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

The test jobs must upload their receipt (`actions/upload-artifact` with the path from Turbo's `receipt` output, named `receipt-<job>`). Show the change and ask before editing the workflow; adding the job as a required check is the team's call.
