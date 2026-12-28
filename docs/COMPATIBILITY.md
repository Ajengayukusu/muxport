# W address compatibility, tested and untested

Muxed contract addresses (W addresses, CAP-84, Protocol 30) are
new. A W address works as a `MuxedAddress` argument to a contract
function, for example the `to` argument of a Stellar Asset
Contract `transfer`. It is not a classic Stellar account address,
and support in wallets, ramps, and exchanges cannot be assumed.
This matrix states exactly what MuxPort tested on Stellar
testnet and what it did not.

## Tested on testnet, with transaction proof in README

| Surface | Status | Evidence |
| --- | --- | --- |
| Stellar Asset Contract `transfer` to a W address, native XLM | Tested | Exact credit, duplicate, unknown ID, and fresh deposit transactions in README |
| Stellar Asset Contract `transfer` to a W address, Circle USDC | Tested | Exact and duplicate USDC transactions in README |
| SAC transfer event carries `to_muxed_id` | Tested | Engine and standalone verifier rebuild the ledger from RPC events |
| `@stellar/stellar-sdk` 17.5.0 building and signing SAC transfers to W addresses | Tested | Operator SDK, demo payer, and proof scripts |
| Browser payer created and funded with Friendbot paying a W address | Tested | Public demo, no wallet or server |
| Stellar CLI 30.1.0 deploy, initialize, and invoke | Tested | Vault deploy and initialize transactions in README |
| Soroban contract reading its pooled SAC balance and transferring out | Tested | Withdraw, settle, and claim_exit transactions |
| Customer deposit page QR encoding the W address | Tested | Deposit page renders the address and QR; payment status reads chain events |

## Not tested, do not assume

| Surface | Status | Why it matters |
| --- | --- | --- |
| Freighter, Lobstr, and other consumer wallets sending to a W address | Untested | A wallet must accept a W address as a transfer destination |
| Exchanges and ramps crediting or sending W address deposits | Untested | Deposit attribution only works if the sender side supports muxed contract destinations |
| Stellar anchors and SEP deposit flows | Untested | Anchor deposit UX is account and memo based today |
| Mainnet | Untested | Everything here is testnet, unaudited, no real funds |
| Hardware wallet signing for payout registration and claim_exit | Untested | Registration and exit need the payout address signature |

## Safe fallback when a wallet does not support W addresses

Never ask the customer to paste a W address into an unverified
wallet. Fallback order: (1) the MuxPort deposit page builds the
SAC transfer in the browser and shows live status; (2) the
operator checkout or SDK `pay()` builds the transfer after the
payout gate; (3) if the customer can only send a classic payment,
they pay a classic operator account with a memo and the operator
credits only after manual review, clearly outside the automatic
attribution guarantee, then registers payout before any W
address is issued. Wrong-amount and duplicate W payments fail
closed into the refund queue, proven by the duplicate tx in
README for both XLM and USDC.

## Integration rule

Send customers to the deposit page or your own checkout that
builds the SAC transfer for them. Do not ask a customer to paste
a W address into a wallet that has not been verified to support
muxed contract destinations. The deposit page shows the exact
amount, the W address, a QR code, and live status from chain
events, so the customer never types a memo.
