// Supported pooled assets on Stellar testnet.
//
// XLM is the native asset. USDC is the Circle testnet asset: issuer
// and SAC verified against Circle and Stellar developer docs on
// 20 Dec 2026. Each asset gets its own vault contract instance, so
// pooled balances, liabilities roots, and solvency locks stay
// separate per asset and never mix units.

export interface PooledAsset {
  code: string;
  issuer: string | null;
  sacId: string;
  vaultId: string;
  decimals: number;
}

export const XLM_ASSET: PooledAsset = {
  code: "XLM",
  issuer: null,
  sacId: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  vaultId: "CANJNPDL5W6KRSPDIOTYNCKJNVT7CD6DQICJWQZ7P2R7C2APPQZ7CSVE",
  decimals: 7,
};

export const USDC_ASSET: PooledAsset = {
  code: "USDC",
  // Circle USDC issuer on Stellar testnet.
  issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  sacId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  vaultId: "CDC6ZQGVCRL4VCMECJDFFBMUL643DYXPPOWGACNWWQ4GXQ6GWC35O2ET",
  decimals: 7,
};

export const POOLED_ASSETS: PooledAsset[] = [XLM_ASSET, USDC_ASSET];

export function assetByCode(code: string): PooledAsset {
  const asset = POOLED_ASSETS.find((a) => a.code === code.toUpperCase());
  if (!asset) throw new Error(`unsupported pooled asset ${code}`);
  return asset;
}
