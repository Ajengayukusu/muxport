import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface MuxPortConfig {
  vaultId: string;
  deployTx?: string;
  initTx?: string;
  adminPublic: string;
  adminSecret: string;
  payerPublic: string;
  payerSecret: string;
  startLedger: number;
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export function projectRoot(): string {
  return root;
}

export function loadConfig(): MuxPortConfig {
  // Production hosting injects secrets through environment
  // variables. No secret file exists in the deployed image.
  if (process.env.MUXPORT_ADMIN_SECRET && process.env.MUXPORT_PAYER_SECRET) {
    return {
      vaultId: requiredEnv("MUXPORT_VAULT_ID"),
      deployTx: process.env.MUXPORT_DEPLOY_TX,
      initTx: process.env.MUXPORT_INIT_TX,
      adminPublic: requiredEnv("MUXPORT_ADMIN_PUBLIC"),
      adminSecret: process.env.MUXPORT_ADMIN_SECRET,
      payerPublic: requiredEnv("MUXPORT_PAYER_PUBLIC"),
      payerSecret: process.env.MUXPORT_PAYER_SECRET,
      startLedger: Number(requiredEnv("MUXPORT_START_LEDGER")),
    };
  }
  const path = process.env.MUXPORT_CONFIG ?? join(root, ".secrets", "config.json");
  if (!existsSync(path)) {
    throw new Error(
      `Missing ${path}. Run the setup in README.md first: deploy the vault and write .secrets/config.json.`,
    );
  }
  return JSON.parse(readFileSync(path, "utf8")) as MuxPortConfig;
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

export function receiptPrivateKeyPem(): string {
  const fromEnv = process.env.MUXPORT_RECEIPT_KEY_PEM;
  if (fromEnv) return fromEnv.replace(/\\n/g, "\n");
  const dir = join(root, ".secrets");
  const path = join(dir, "receipt-key.pem");
  if (existsSync(path)) return readFileSync(path, "utf8");
  mkdirSync(dir, { recursive: true });
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  writeFileSync(path, pem, { mode: 0o600 });
  chmodSync(path, 0o600);
  return pem;
}

export function statePath(): string {
  return process.env.MUXPORT_STATE ?? join(root, "data", "state.json");
}
