# Clean-clone test run, 29 Dec 2026

Fresh copy of the tracked tree, no secrets, no operator keys,
no node_modules carried over.

```bash
npm ci
npx tsc --noEmit
npm test
npm run test:sdk
node examples/treasurer-webhook.mjs --selftest
cargo test --manifest-path contracts/vault/Cargo.toml
```

Result: TypeScript compiler clean. 29 TypeScript tests pass,
9 SDK tests pass (including a real small testnet client.pay),
treasurer webhook selftest passed, 33 contract tests pass.
Total 71 passed, 0 failed.
