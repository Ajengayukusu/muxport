// MuxPort demo server. Serves the manifest ledger page and a small
// JSON API over the same SDK the MCP server uses. Testnet only.
// The demo payer is a sponsored testnet account held by the server
// so judges can run the full cycle without a wallet.

import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { extname, join } from "node:path";
import { MuxPort } from "./sdk.js";
import { projectRoot } from "./config.js";
import type { Receipt } from "./engine.js";

const muxport = new MuxPort();
const port = Number(process.env.PORT ?? 4173);

// Public demo guardrails. The sponsored payer is a testnet account,
// but an open endpoint still needs caps so one visitor cannot drain
// the demo budget or spam the ledger before judges arrive.
const MAX_PAY_STROOPS = BigInt(process.env.MUXPORT_MAX_PAY_STROOPS ?? "50000000");
const DAILY_SPONSORED_CAP = BigInt(
  process.env.MUXPORT_DAILY_SPONSORED_CAP_STROOPS ?? "500000000",
);
const RATE_LIMIT_PER_MINUTE = Number(process.env.MUXPORT_RATE_LIMIT_PER_MINUTE ?? 30);
let sponsoredToday = 0n;
let sponsoredDay = new Date().toISOString().slice(0, 10);
const hits = new Map<string, { count: number; windowStart: number }>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || now - entry.windowStart > 60_000) {
    hits.set(ip, { count: 1, windowStart: now });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT_PER_MINUTE;
}

function checkSponsored(amount: bigint): string | null {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== sponsoredDay) {
    sponsoredDay = today;
    sponsoredToday = 0n;
  }
  if (amount <= 0n) return "amount must be positive";
  if (amount > MAX_PAY_STROOPS) {
    return `demo payment cap is ${MAX_PAY_STROOPS} stroops`;
  }
  if (sponsoredToday + amount > DAILY_SPONSORED_CAP) {
    return "daily sponsored demo budget reached, try again tomorrow";
  }
  sponsoredToday += amount;
  return null;
}
const publicDir = join(projectRoot(), "public");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

function json(res: import("node:http").ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body, (_, v) =>
    typeof v === "bigint" ? v.toString() : v,
  );
  res.writeHead(status, { "content-type": "application/json" });
  res.end(payload);
}

async function readBody(req: import("node:http").IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${port}`);
  try {
    if (url.pathname === "/healthz" && req.method === "GET") {
      return json(res, 200, { ok: true, vaultId: muxport.vaultId, network: "testnet" });
    }
    if (url.pathname.startsWith("/api/") && req.method === "POST") {
      const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "unknown")
        .split(",")[0]
        .trim();
      if (rateLimited(ip)) {
        return json(res, 429, { error: "rate limit reached, slow down" });
      }
    }
    if (url.pathname === "/api/state" && req.method === "GET") {
      const balance = await muxport.vaultBalance().catch(() => null);
      return json(res, 200, {
        ...muxport.snapshot(),
        vaultBalance: balance?.toString() ?? null,
      });
    }
    if (url.pathname === "/api/accounts" && req.method === "POST") {
      const body = await readBody(req);
      const account = muxport.createVirtualAccount(String(body.customer ?? "Customer"));
      return json(res, 201, account);
    }
    if (url.pathname === "/api/expect" && req.method === "POST") {
      const body = await readBody(req);
      const expectation = muxport.expectPayment(
        String(body.muxedId),
        BigInt(body.amountStroops),
        Number(body.ttlSeconds ?? 3600),
      );
      return json(res, 201, expectation);
    }
    if (url.pathname === "/api/pay" && req.method === "POST") {
      const body = await readBody(req);
      const amount = BigInt(body.amountStroops);
      const capError = checkSponsored(amount);
      if (capError) return json(res, 429, { error: capError });
      const result = await muxport.pay(String(body.muxedId), amount);
      return json(res, 200, result);
    }
    if (url.pathname === "/api/sync" && req.method === "POST") {
      const deposits = await muxport.syncDeposits();
      return json(res, 200, { deposits });
    }
    if (url.pathname === "/api/refund" && req.method === "POST") {
      const body = await readBody(req);
      const result = await muxport.requestRefund(
        String(body.txHash),
        Number(body.eventIndex),
      );
      return json(res, 200, result);
    }
    if (url.pathname === "/api/withdraw" && req.method === "POST") {
      // Operator payout is never a public endpoint. Without an
      // admin token configured it stays disabled entirely.
      const token = process.env.MUXPORT_ADMIN_TOKEN;
      if (!token || req.headers["x-admin-token"] !== token) {
        return json(res, 403, { error: "operator withdraw is disabled on the public demo" });
      }
      const body = await readBody(req);
      const result = await muxport.withdraw(String(body.to), BigInt(body.amountStroops));
      return json(res, 200, result);
    }
    if (url.pathname === "/api/publish-liabilities" && req.method === "POST") {
      const result = await muxport.publishLiabilities();
      return json(res, 200, result);
    }
    if (url.pathname === "/api/verify-balance" && req.method === "POST") {
      const body = await readBody(req);
      const result = await muxport.verifyMyBalance(String(body.muxedId));
      return json(res, 200, result);
    }
    if (url.pathname === "/api/attack-hide" && req.method === "POST") {
      const body = await readBody(req);
      return json(res, 200, muxport.attackHideBalance(String(body.muxedId)));
    }
    if (url.pathname === "/api/attack-inflate" && req.method === "POST") {
      return json(res, 200, await muxport.attackInflateLiabilities());
    }
    if (url.pathname === "/api/attack-drain" && req.method === "POST") {
      return json(res, 200, await muxport.attackDrainBelowLiabilities());
    }
    if (url.pathname === "/api/verify-receipt" && req.method === "POST") {
      const body = (await readBody(req)) as Receipt;
      return json(res, 200, { valid: muxport.verifyReceipt(body) });
    }
    if (url.pathname.startsWith("/api/")) {
      return json(res, 404, { error: "unknown endpoint" });
    }
    const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const path = join(publicDir, file);
    if (!existsSync(path) || file.includes("..")) {
      res.writeHead(404, { "content-type": "text/plain" });
      return res.end("not found");
    }
    res.writeHead(200, { "content-type": MIME[extname(path)] ?? "text/plain" });
    return res.end(readFileSync(path));
  } catch (error) {
    return json(res, 500, {
      error: error instanceof Error ? error.message : String(error),
    });
  }
});

server.listen(port, () => {
  console.log(`MuxPort demo at http://localhost:${port}`);
  console.log(`Vault ${muxport.vaultId} on Stellar testnet`);
  // Rebuild deposit state from chain events after a restart. The
  // accounts and expectations file lives on the persistent volume,
  // deposits reconcile from the public RPC event stream.
  muxport
    .syncDeposits()
    .then((applied) => console.log(`Startup sync applied ${applied.length} deposits`))
    .catch((error) => console.error(`Startup sync failed: ${error.message}`));
});
