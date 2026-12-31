# Clean-clone test run, 29 Dec 2026

Fresh copy of the tracked tree at the final closure commit
(the commit containing this file, verify with
`git rev-parse HEAD` in the clone), no secrets, no operator
keys, no node_modules carried over.

```bash
npm ci
npx tsc --noEmit
npm test
npm run test:sdk
node examples/treasurer-webhook.mjs --selftest
cargo test --manifest-path contracts/vault/Cargo.toml
```

Result: TypeScript compiler clean. 38 TypeScript tests pass,
11 SDK tests pass (including a real small testnet client.pay),
treasurer webhook selftest passed, 35 contract tests pass.
Total 84 passed (38 TypeScript, 11 SDK, 35 contract), 0 failed.
