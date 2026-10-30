# stakehouse-contracts

[![ci](https://github.com/Bill-Adepoju/stakehouse-contracts/actions/workflows/ci.yml/badge.svg)](https://github.com/Bill-Adepoju/stakehouse-contracts/actions/workflows/ci.yml)

A peer-to-peer bet escrow in Solidity and the tests that prove it holds people's money
safely: 38 tests, 100% line coverage, gas statistics and a clean Slither run.

## What it tests

`BetEscrow` lets two players stake the same amount of ETH on a bet. The owner, standing in
for a results oracle, records the winner, and the winner withdraws both stakes. If nobody
settles the bet by its deadline, each player takes their own stake back.

| Area           | Covered                                                                       |
| -------------- | ----------------------------------------------------------------------------- |
| Happy path     | create → join → settle → withdraw; the escrow holds both stakes while pending |
| Validation     | zero stake, past deadline, unequal stake (lower and higher), joining own bet  |
| Access control | only the owner settles, only the winner withdraws, ownership transfer         |
| Deadlines      | settle 1 s before vs exactly at the deadline; refund exactly at vs 1 s before |
| Refunds        | both players, unjoined bet, double refund, strangers, settled bets            |
| Reentrancy     | a malicious contract re-enters `withdraw` and `refund` and is paid only once  |
| Failure        | a winner that rejects ETH gets `TransferFailed` and can claim later           |
| Events         | every event checked with its exact arguments                                  |

## Run it

```sh
npm ci
npm test            # 38 tests
npm run report      # coverage + gas → reports/
```

`npm run slither` runs static analysis (needs Python with `slither-analyzer` and `solc-select`
set to 0.8.30).

## Architecture

```mermaid
flowchart LR
  A[Player A] -- createBet + stake --> E[(BetEscrow)]
  B[Player B] -- joinBet + equal stake --> E
  O[Owner / oracle] -- settle winner<br/>before deadline --> E
  E -- withdraw 2× stake --> W[Winner]
  E -- refund own stake<br/>from deadline --> A
  E -- refund own stake<br/>from deadline --> B
```

```mermaid
stateDiagram-v2
  [*] --> Open: createBet
  Open --> Matched: joinBet
  Matched --> Settled: settle (owner, before deadline)
  Settled --> Paid: withdraw (winner)
  Open --> Open: refund A (from deadline)
  Matched --> Matched: refund A / B (from deadline)
```

Test helpers live in `contracts/test/`: `ReentrancyAttacker`, a malicious player, and
`VulnerableVault`, a deliberately broken contract used to prove the attacker works.

## CI

| Workflow | Runs                                                                  | When              |
| -------- | --------------------------------------------------------------------- | ----------------- |
| `ci`     | commitlint, format, typecheck, lint, tests + coverage gate (95%), gas | every PR and push |
| `ci`     | Slither, failing on any finding                                       | every PR and push |
| `pages`  | coverage and gas reports to GitHub Pages                              | push to `main`    |

No retries: contract tests run on an in-process chain, so a failure is always real.

## Reports

Live at **https://bill-adepoju.github.io/stakehouse-contracts/**: `coverage/` (line by line)
and `gas/` (gas per function).

## Design decisions

- **Pull payments.** The winner calls `withdraw`; the contract never pushes ETH to anyone.
  A player whose wallet rejects ETH can't block anyone else, and is tested to be able to
  claim later.
- **Checks-effects-interactions, plus `ReentrancyGuard`.** State changes before any ETH is
  sent, and the guard is a second line of defence. The reentrancy tests attack both
  `withdraw` and `refund`.
- **Prove the attacker before trusting it.** The same attacker drains `VulnerableVault`.
  Without that, "the attack failed" could just mean the attacker was broken.
- **One clear timing rule.** Settle while `now < deadline`, refund once `now >= deadline`, so
  there is never a moment when both or neither is allowed. Tests pin both sides of the
  boundary to the exact second with `setNextBlockTimestamp`.
- **Custom errors with arguments.** Cheaper than revert strings, and tests assert the exact
  error and its values, not just "it reverted".
- **Hardhat 3, using its built-in coverage and gas stats.** `solidity-coverage` and
  `hardhat-gas-reporter` only support Hardhat 2. Hardhat 3 has both natively; a small script
  adds the coverage gate Hardhat lacks.
- **Slither must be clean.** Every reviewed finding is suppressed inline, with the reason
  written next to it: `block.timestamp` for hour-long deadlines, and `.call` that only ever
  pays the verified caller.
- **Fixtures with snapshots.** `loadFixture` builds each scenario once and rewinds the chain
  for every test, so tests are isolated and the suite runs in under a second.
