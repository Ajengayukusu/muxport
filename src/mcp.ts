// MuxPort MCP server. Agents get the same virtual account flow as
// the web demo, over stdio. Run with: npm run mcp

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { MuxPort } from "./sdk.js";

const muxport = new MuxPort();
const server = new McpServer({ name: "muxport", version: "0.1.0" });

function text(value: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(
          value,
          (_, v) => (typeof v === "bigint" ? v.toString() : v),
          2,
        ),
      },
    ],
  };
}

server.registerTool(
  "create_virtual_account",
  {
    description:
      "Create a virtual deposit account on the MuxPort vault. Returns the muxed ID and the W muxed contract address the customer pays.",
    inputSchema: { customer: z.string().describe("Customer name or label") },
  },
  async ({ customer }) => text(muxport.createVirtualAccount(customer)),
);

server.registerTool(
  "expect_payment",
  {
    description:
      "Register an expected payment for a virtual account. Only an exact, on-time payment credits. Anything else fails closed into the refund queue.",
    inputSchema: {
      muxedId: z.string(),
      amountStroops: z.string().describe("Expected amount in stroops, decimal string"),
      ttlSeconds: z.number().optional(),
    },
  },
  async ({ muxedId, amountStroops, ttlSeconds }) =>
    text(muxport.expectPayment(muxedId, BigInt(amountStroops), ttlSeconds ?? 3600)),
);

server.registerTool(
  "check_deposit",
  {
    description:
      "Sync vault deposit events from the Stellar testnet RPC and reconcile them. Returns newly applied deposits with outcomes.",
    inputSchema: {},
  },
  async () => text({ deposits: await muxport.syncDeposits() }),
);

server.registerTool(
  "get_balance",
  {
    description: "Virtual balance of an account in stroops, credited deposits only.",
    inputSchema: { muxedId: z.string() },
  },
  async ({ muxedId }) =>
    text({ muxedId, balanceStroops: muxport.getBalance(muxedId).toString() }),
);

server.registerTool(
  "get_receipt",
  {
    description: "Latest signed credit receipt for a virtual account, if any.",
    inputSchema: { muxedId: z.string() },
  },
  async ({ muxedId }) => {
    const receipts = muxport.engine.state.receipts.filter(
      (r) => r.muxedId === muxedId,
    );
    return text(receipts.at(-1) ?? { error: "no receipt yet" });
  },
);

server.registerTool(
  "request_refund",
  {
    description:
      "Execute a queued refund back to the original sender from the vault. Use the tx hash and event index of the failed deposit.",
    inputSchema: { txHash: z.string(), eventIndex: z.number() },
  },
  async ({ txHash, eventIndex }) => text(await muxport.requestRefund(txHash, eventIndex)),
);

server.registerTool(
  "publish_liabilities",
  {
    description:
      "Publish a proof of liabilities snapshot to the vault contract: Merkle sum root of every virtual balance, total owed, account count. The contract rejects a total above the pooled balance and locks withdraw at the published total.",
    inputSchema: {},
  },
  async () => text(await muxport.publishLiabilities()),
);

server.registerTool(
  "verify_my_balance",
  {
    description:
      "Verify one virtual account balance is included in the liabilities root published on chain, and that total owed does not exceed the pooled vault balance.",
    inputSchema: { muxedId: z.string() },
  },
  async ({ muxedId }) => text(await muxport.verifyMyBalance(muxedId)),
);

await server.connect(new StdioServerTransport());
