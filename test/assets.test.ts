import test from "node:test";
import assert from "node:assert/strict";
import { Engine, emptyState } from "../src/engine.js";
import { USDC_ASSET, XLM_ASSET, assetByCode } from "../src/assets.js";
import { muxedContractAddress } from "../src/stellar.js";

test("second asset is Circle testnet USDC with its own vault", () => {
  assert.equal(USDC_ASSET.issuer, "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
  assert.equal(USDC_ASSET.sacId, "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA");
  assert.notEqual(USDC_ASSET.vaultId, XLM_ASSET.vaultId);
  assert.equal(assetByCode("usdc").code, "USDC");
  assert.throws(() => assetByCode("DOGE"));
});

test("USDC account W address matches the on-chain proof", () => {
  assert.equal(
    muxedContractAddress(USDC_ASSET.vaultId, 3001n),
    "WAFIYU66LYAVFSHTI4VGVYI6F34ZST3LVOX24LALC3K6QO5UXBTHKAAAAAAAAAALXFFJK",
  );
});

test("deposit in the wrong asset fails closed, right asset credits", () => {
  const engine = new Engine(emptyState("3001"));
  const account = engine.createVirtualAccount("customer", new Date(), "USDC");
  engine.expectPayment(account.muxedId, 50_000_000n, 3600);
  const base = {
    eventIndex: 0,
    from: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    toContract: USDC_ASSET.vaultId,
    muxedId: account.muxedId,
    amount: "50000000",
    ledger: 1,
    closedAt: new Date().toISOString(),
  };
  const wrong = engine.applyDeposit({ ...base, txHash: "wrong-asset", asset: "XLM" });
  assert.equal(wrong.outcome, "unmatched");
  assert.equal(wrong.creditedAmount, "0");
  const right = engine.applyDeposit({ ...base, txHash: "right-asset", asset: "USDC" });
  assert.equal(right.outcome, "credited");
  assert.equal(engine.balanceOf(account.muxedId, "USDC"), 50_000_000n);
  assert.equal(engine.balanceOf(account.muxedId, "XLM"), 0n);
});
