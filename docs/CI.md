# Judge-reproducible test run

Every suite runs from a clean clone with no secrets and no
operator keys. The SDK test reads the published USDC epoch from
public testnet RPC.

```bash
npm ci
npx tsc --noEmit
npm test
npm run test:sdk
node examples/treasurer-webhook.mjs --selftest
cargo test --manifest-path contracts/vault/Cargo.toml
```

Expected: 29 TypeScript, 11 SDK, 35 contract, total 75 passed,
0 failed, treasurer webhook selftest passed.

The same steps as a GitHub Actions workflow, ready to enable
under `.github/workflows/ci.yml`:

```yaml
name: CI

on:
  push:
  pull_request:

jobs:
  typescript:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npx tsc --noEmit
      - run: npm test
      - run: npm run test:sdk
      - run: node examples/treasurer-webhook.mjs --selftest

  contract:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
      - run: cargo test --manifest-path contracts/vault/Cargo.toml
```

Status 29 Dec 2026: activation was attempted. The repository
token lacks the workflow scope, GitHub rejects a tree containing
`.github/workflows/ci.yml` with API 404, so the workflow file
above is ready to enable but is not active and is not claimed
active. The commands above are the judge-reproducible run.
