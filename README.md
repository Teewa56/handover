# Handover

Staged business buyouts on Stellar. A founder sells a stake in instalments.
Each payment goes to the founder and releases share units to the buyer in the
same transaction.

## Status

- Contract: written, 12 unit tests passing, builds to WebAssembly.
- Testnet deployment: not yet done. Add the contract ID and transaction hashes here.
- Web app: not yet built.

## Run

Needs Rust 1.91 or newer, the `wasm32v1-none` target and Stellar CLI 25.2.0 or newer.

```sh
rustup target add wasm32v1-none
cargo test
stellar contract build
./scripts/demo-testnet.sh   # deploys and runs both demo paths
```

## Contract

| Function | Signer | Effect |
| --- | --- | --- |
| `create_deal(terms)` | Seller | Records the terms and returns a deal id |
| `accept(id)` | Buyer | Pays the down payment and starts the schedule |
| `pay(id, amount)` | Buyer | Pays the seller and releases units |
| `declare_default(id)` | Seller | Ends a deal that is past its due date and grace period |
| `cancel(id)` | Seller | Withdraws an unaccepted deal |
| `get_deal(id)` | None | Returns the deal |

Design choices:

- The contract never holds money. Payments go from buyer to seller.
- Units released are `total_units * paid / price`, rounded down.
- A late payment is accepted until the seller declares default.
- On default, the buyer keeps the units already paid for.

## Limits

- Share units are records in the contract, not legal shares or a transferable token.
- The contract cannot check that the seller owns the stake. That needs a signed
  off-chain agreement.
- One buyer per deal. No syndicates, revenue tracking or Naira ramps.
- Not audited. Testnet only.

## Links

1. [Contract](https://stellar.expert/explorer/testnet/contract/CDLPTYCOKENAEYNMBTQZ3NWKU7MR7NJQ2HS53RKKPIPWSQHNOY3CAAWQ)

2. [Instalment payment](https://stellar.expert/explorer/testnet/tx/049014778859e5f75b850905fcaac8fae364e7e567e6b4d9add54e7c3711a57a)

3. [Default on a missed payment](https://stellar.expert/explorer/testnet/tx/2e6d082946e00a8855627b3e5ea63b101bfb31940ecd6ac57dbb7b059ca61c4b)