/**
 * Shared fixtures. `loadFixture` runs each one once, snapshots the chain, and restores
 * the snapshot for every test that asks for it, so tests are isolated and fast.
 */
import { network } from 'hardhat';
import type { BetEscrow } from '../types/ethers-contracts/index.js';

export const { ethers, networkHelpers } = await network.getOrCreate();
export const { time } = networkHelpers;
export const loadFixture = networkHelpers.loadFixture.bind(networkHelpers);

export const STAKE = ethers.parseEther('1');
export const ONE_HOUR = 3600;

/** Status enum, mirroring BetEscrow.Status. */
export const Status = { None: 0n, Open: 1n, Matched: 2n, Settled: 3n, Paid: 4n } as const;

type Signer = Awaited<ReturnType<typeof ethers.getSigners>>[number];

/** Opens a bet and returns its id (read before the call, since txs can't return values). */
export async function openBet(
  escrow: BetEscrow,
  player: Signer,
  deadline: number,
  stake = STAKE,
): Promise<bigint> {
  const betId = await escrow.nextBetId();
  await escrow.connect(player).createBet(deadline, { value: stake });
  return betId;
}

export async function deployEscrow() {
  const [owner, alice, bob, carol] = await ethers.getSigners();
  if (!owner || !alice || !bob || !carol) throw new Error('Expected at least 4 signers');
  const escrow = await ethers.deployContract('BetEscrow');
  return { escrow, owner, alice, bob, carol };
}

/** Alice opened a bet, Bob matched it; the result is pending. */
export async function matchedBet() {
  const base = await deployEscrow();
  const deadline = (await time.latest()) + ONE_HOUR;
  const betId = await openBet(base.escrow, base.alice, deadline);
  await base.escrow.connect(base.bob).joinBet(betId, { value: STAKE });
  return { ...base, betId, deadline };
}

/** As matchedBet, and the owner settled it with Alice as the winner. */
export async function settledBet() {
  const base = await matchedBet();
  await base.escrow.settle(base.betId, base.alice.address);
  return base;
}
