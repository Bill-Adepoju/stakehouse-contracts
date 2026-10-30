import { expect } from 'chai';
import { deployEscrow, ethers, loadFixture, ONE_HOUR, STAKE, Status, time } from './fixtures.js';

/**
 * Reentrancy: a malicious player contract re-enters the escrow from its receive() hook
 * while being paid, trying to collect the same payout again.
 *
 * First we prove the attacker works by draining a deliberately vulnerable vault. Only
 * then does "the same attack fails against BetEscrow" mean the escrow is safe, rather
 * than the attacker being broken.
 */
describe('Reentrancy', () => {
  it('the attacker CAN drain a vulnerable contract (proves the attack is real)', async () => {
    const [, victim] = await ethers.getSigners();
    if (!victim) throw new Error('Expected a second signer');
    const vault = await ethers.deployContract('VulnerableVault');
    const attacker = await ethers.deployContract('ReentrancyAttacker', [await vault.getAddress()]);
    await vault.connect(victim).deposit({ value: STAKE * 5n });
    await attacker.forward(vault.interface.encodeFunctionData('deposit'), { value: STAKE });

    await attacker.attack(vault.interface.encodeFunctionData('withdraw'), 3);

    // Deposited 1, got 4: three re-entries each paid out again before the balance was zeroed.
    expect(await attacker.reentrySuccesses()).to.equal(3n);
    expect(await ethers.provider.getBalance(attacker)).to.equal(STAKE * 4n);
    expect(await ethers.provider.getBalance(vault)).to.equal(STAKE * 2n);
  });

  /** The attacker plays against Bob; another bet's stakes sit in the escrow as bait. */
  async function attackerInEscrow() {
    const base = await deployEscrow();
    const { escrow, alice, bob, carol } = base;
    const attacker = await ethers.deployContract('ReentrancyAttacker', [await escrow.getAddress()]);
    const deadline = (await time.latest()) + ONE_HOUR;

    const baitId = await escrow.nextBetId();
    await escrow.connect(alice).createBet(deadline, { value: STAKE * 10n });
    await escrow.connect(carol).joinBet(baitId, { value: STAKE * 10n });

    const betId = await escrow.nextBetId();
    await attacker.forward(escrow.interface.encodeFunctionData('createBet', [deadline]), {
      value: STAKE,
    });
    await escrow.connect(bob).joinBet(betId, { value: STAKE });
    return { ...base, attacker, betId, deadline };
  }

  it('re-entering withdraw() is blocked: the winner is paid exactly once', async () => {
    const { escrow, attacker, betId } = await loadFixture(attackerInEscrow);
    await escrow.settle(betId, await attacker.getAddress());

    await expect(
      attacker.attack(escrow.interface.encodeFunctionData('withdraw', [betId]), 3),
    ).to.changeEtherBalances(ethers, [attacker, escrow], [STAKE * 2n, -(STAKE * 2n)]);

    expect(await attacker.reentryAttempts()).to.equal(1n); // it tried...
    expect(await attacker.reentrySuccesses()).to.equal(0n); // ...and failed
    expect(await ethers.provider.getBalance(escrow)).to.equal(STAKE * 20n); // bait untouched
    expect((await escrow.getBet(betId)).status).to.equal(Status.Paid);
  });

  it('re-entering refund() is blocked: the stake is returned exactly once', async () => {
    const { escrow, attacker, betId, deadline } = await loadFixture(attackerInEscrow);
    await time.increaseTo(deadline);

    await expect(
      attacker.attack(escrow.interface.encodeFunctionData('refund', [betId]), 3),
    ).to.changeEtherBalances(ethers, [attacker, escrow], [STAKE, -STAKE]);

    expect(await attacker.reentryAttempts()).to.equal(1n);
    expect(await attacker.reentrySuccesses()).to.equal(0n);
    expect(await escrow.refunded(betId, await attacker.getAddress())).to.equal(true);
  });

  it('a winner that rejects ETH gets TransferFailed, and the payout stays claimable', async () => {
    const { escrow, attacker, betId } = await loadFixture(attackerInEscrow);
    await escrow.settle(betId, await attacker.getAddress());
    await attacker.setRejectPayments(true);
    const withdraw = escrow.interface.encodeFunctionData('withdraw', [betId]);

    await expect(attacker.attack(withdraw, 0)).to.be.revertedWithCustomError(
      escrow,
      'TransferFailed',
    );
    expect((await escrow.getBet(betId)).status).to.equal(Status.Settled);

    await attacker.setRejectPayments(false);
    await expect(attacker.attack(withdraw, 0)).to.changeEtherBalance(ethers, attacker, STAKE * 2n);
  });
});
