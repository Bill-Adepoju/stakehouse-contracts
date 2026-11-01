import { expect } from 'chai';
import {
  deployEscrow,
  ethers,
  loadFixture,
  matchedBet,
  ONE_HOUR,
  openBet,
  settledBet,
  STAKE,
  Status,
  time,
} from './fixtures.js';

describe('BetEscrow', () => {
  describe('happy path', () => {
    it('create → join → settle → withdraw pays the winner both stakes', async () => {
      const { escrow, alice, bob } = await loadFixture(deployEscrow);
      const deadline = (await time.latest()) + ONE_HOUR;

      const betId = await openBet(escrow, alice, deadline);
      await escrow.connect(bob).joinBet(betId, { value: STAKE });
      await escrow.settle(betId, bob.address);

      await expect(escrow.connect(bob).withdraw(betId)).to.changeEtherBalances(
        ethers,
        [bob, escrow],
        [STAKE * 2n, -(STAKE * 2n)],
      );
      expect((await escrow.getBet(betId)).status).to.equal(Status.Paid);
    });

    it('holds both stakes while the result is pending', async () => {
      const { escrow } = await loadFixture(matchedBet);

      expect(await ethers.provider.getBalance(escrow)).to.equal(STAKE * 2n);
    });
  });

  describe('creating a bet', () => {
    it('records the bet and emits BetCreated with its arguments', async () => {
      const { escrow, alice } = await loadFixture(deployEscrow);
      const deadline = (await time.latest()) + ONE_HOUR;

      await expect(escrow.connect(alice).createBet(deadline, { value: STAKE }))
        .to.emit(escrow, 'BetCreated')
        .withArgs(1n, alice.address, STAKE, deadline);

      const bet = await escrow.getBet(1n);
      expect(bet.playerA).to.equal(alice.address);
      expect(bet.stake).to.equal(STAKE);
      expect(bet.status).to.equal(Status.Open);
    });

    it('gives each bet a new id', async () => {
      const { escrow, alice } = await loadFixture(deployEscrow);
      const deadline = (await time.latest()) + ONE_HOUR;

      expect(await openBet(escrow, alice, deadline)).to.equal(1n);
      expect(await openBet(escrow, alice, deadline)).to.equal(2n);
    });

    it('rejects a zero stake', async () => {
      const { escrow, alice } = await loadFixture(deployEscrow);
      const deadline = (await time.latest()) + ONE_HOUR;

      await expect(
        escrow.connect(alice).createBet(deadline, { value: 0n }),
      ).to.be.revertedWithCustomError(escrow, 'ZeroStake');
    });

    it('rejects a deadline that is not in the future', async () => {
      const { escrow, alice } = await loadFixture(deployEscrow);
      const now = (await time.latest()) + 1; // timestamp of the next block
      await time.setNextBlockTimestamp(now);

      await expect(escrow.connect(alice).createBet(now, { value: STAKE }))
        .to.be.revertedWithCustomError(escrow, 'DeadlineInPast')
        .withArgs(now);
    });

    it('rejects reading a bet that does not exist', async () => {
      const { escrow } = await loadFixture(deployEscrow);

      await expect(escrow.getBet(42n))
        .to.be.revertedWithCustomError(escrow, 'BetNotFound')
        .withArgs(42n);
    });
  });

  describe('joining a bet', () => {
    async function openBetFixture() {
      const base = await deployEscrow();
      const deadline = (await time.latest()) + ONE_HOUR;
      const betId = await openBet(base.escrow, base.alice, deadline);
      return { ...base, betId, deadline };
    }

    it('matches the bet and emits BetJoined', async () => {
      const { escrow, bob, betId } = await loadFixture(openBetFixture);

      await expect(escrow.connect(bob).joinBet(betId, { value: STAKE }))
        .to.emit(escrow, 'BetJoined')
        .withArgs(betId, bob.address);
      expect((await escrow.getBet(betId)).status).to.equal(Status.Matched);
    });

    for (const [label, sent] of [
      ['lower', STAKE - 1n],
      ['higher', STAKE + 1n],
    ] as const) {
      it(`rejects a ${label} stake than player A's`, async () => {
        const { escrow, bob, betId } = await loadFixture(openBetFixture);

        await expect(escrow.connect(bob).joinBet(betId, { value: sent }))
          .to.be.revertedWithCustomError(escrow, 'StakeMismatch')
          .withArgs(STAKE, sent);
      });
    }

    it('rejects player A joining their own bet', async () => {
      const { escrow, alice, betId } = await loadFixture(openBetFixture);

      await expect(
        escrow.connect(alice).joinBet(betId, { value: STAKE }),
      ).to.be.revertedWithCustomError(escrow, 'CannotJoinOwnBet');
    });

    it('rejects a third player once the bet is matched', async () => {
      const { escrow, bob, carol, betId } = await loadFixture(openBetFixture);
      await escrow.connect(bob).joinBet(betId, { value: STAKE });

      await expect(escrow.connect(carol).joinBet(betId, { value: STAKE }))
        .to.be.revertedWithCustomError(escrow, 'WrongStatus')
        .withArgs(betId, Status.Open, Status.Matched);
    });

    it('rejects joining exactly at the deadline', async () => {
      const { escrow, bob, betId, deadline } = await loadFixture(openBetFixture);
      await time.setNextBlockTimestamp(deadline);

      await expect(escrow.connect(bob).joinBet(betId, { value: STAKE }))
        .to.be.revertedWithCustomError(escrow, 'DeadlinePassed')
        .withArgs(betId);
    });

    it('rejects an unknown bet id', async () => {
      const { escrow, bob } = await loadFixture(openBetFixture);

      await expect(escrow.connect(bob).joinBet(99n, { value: STAKE }))
        .to.be.revertedWithCustomError(escrow, 'BetNotFound')
        .withArgs(99n);
    });
  });

  describe('access control', () => {
    it('only the owner can settle', async () => {
      const { escrow, alice, bob, betId } = await loadFixture(matchedBet);

      for (const caller of [alice, bob]) {
        await expect(escrow.connect(caller).settle(betId, caller.address))
          .to.be.revertedWithCustomError(escrow, 'OwnableUnauthorizedAccount')
          .withArgs(caller.address);
      }
    });

    it('the owner cannot name someone who is not a player as the winner', async () => {
      const { escrow, carol, betId } = await loadFixture(matchedBet);

      await expect(escrow.settle(betId, carol.address))
        .to.be.revertedWithCustomError(escrow, 'NotAPlayer')
        .withArgs(betId, carol.address);
    });

    it('only the winner can withdraw', async () => {
      const { escrow, owner, bob, carol, betId } = await loadFixture(settledBet);

      for (const caller of [bob, owner, carol]) {
        await expect(escrow.connect(caller).withdraw(betId))
          .to.be.revertedWithCustomError(escrow, 'NotTheWinner')
          .withArgs(betId, caller.address);
      }
    });

    it('after an ownership transfer, only the new owner can settle', async () => {
      const { escrow, owner, carol, alice, betId } = await loadFixture(matchedBet);
      await escrow.transferOwnership(carol.address);

      await expect(escrow.connect(owner).settle(betId, alice.address))
        .to.be.revertedWithCustomError(escrow, 'OwnableUnauthorizedAccount')
        .withArgs(owner.address);
      await expect(escrow.connect(carol).settle(betId, alice.address)).to.emit(
        escrow,
        'BetSettled',
      );
    });
  });

  describe('settling', () => {
    it('emits BetSettled with the winner and the payout', async () => {
      const { escrow, alice, betId } = await loadFixture(matchedBet);

      await expect(escrow.settle(betId, alice.address))
        .to.emit(escrow, 'BetSettled')
        .withArgs(betId, alice.address, STAKE * 2n);
    });

    it('cannot settle a bet nobody has joined', async () => {
      const { escrow, alice } = await loadFixture(deployEscrow);
      const betId = await openBet(escrow, alice, (await time.latest()) + ONE_HOUR);

      await expect(escrow.settle(betId, alice.address))
        .to.be.revertedWithCustomError(escrow, 'WrongStatus')
        .withArgs(betId, Status.Matched, Status.Open);
    });

    it('cannot settle twice', async () => {
      const { escrow, bob, betId } = await loadFixture(settledBet);

      await expect(escrow.settle(betId, bob.address))
        .to.be.revertedWithCustomError(escrow, 'WrongStatus')
        .withArgs(betId, Status.Matched, Status.Settled);
    });

    it('can settle one second before the deadline', async () => {
      const { escrow, alice, betId, deadline } = await loadFixture(matchedBet);
      await time.setNextBlockTimestamp(deadline - 1);

      await expect(escrow.settle(betId, alice.address)).to.emit(escrow, 'BetSettled');
    });

    it('cannot settle exactly at the deadline', async () => {
      const { escrow, alice, betId, deadline } = await loadFixture(matchedBet);
      await time.setNextBlockTimestamp(deadline);

      await expect(escrow.settle(betId, alice.address))
        .to.be.revertedWithCustomError(escrow, 'DeadlinePassed')
        .withArgs(betId);
    });
  });

  describe('withdrawing', () => {
    it('pays out and emits Withdrawn', async () => {
      const { escrow, alice, betId } = await loadFixture(settledBet);

      await expect(escrow.connect(alice).withdraw(betId))
        .to.emit(escrow, 'Withdrawn')
        .withArgs(betId, alice.address, STAKE * 2n);
    });

    it('cannot withdraw twice', async () => {
      const { escrow, alice, betId } = await loadFixture(settledBet);
      await escrow.connect(alice).withdraw(betId);

      await expect(escrow.connect(alice).withdraw(betId))
        .to.be.revertedWithCustomError(escrow, 'WrongStatus')
        .withArgs(betId, Status.Settled, Status.Paid);
    });

    it('cannot withdraw before the bet is settled', async () => {
      const { escrow, alice, betId } = await loadFixture(matchedBet);

      await expect(escrow.connect(alice).withdraw(betId))
        .to.be.revertedWithCustomError(escrow, 'WrongStatus')
        .withArgs(betId, Status.Settled, Status.Matched);
    });
  });

  describe('refunds after the deadline', () => {
    it('returns each player their own stake when the bet was never settled', async () => {
      const { escrow, alice, bob, betId, deadline } = await loadFixture(matchedBet);
      await time.increaseTo(deadline);

      await expect(escrow.connect(alice).refund(betId)).to.changeEtherBalances(
        ethers,
        [alice, escrow],
        [STAKE, -STAKE],
      );
      await expect(escrow.connect(bob).refund(betId)).to.changeEtherBalances(
        ethers,
        [bob, escrow],
        [STAKE, -STAKE],
      );
      expect(await ethers.provider.getBalance(escrow)).to.equal(0n);
    });

    it('emits Refunded with the player and amount', async () => {
      const { escrow, bob, betId, deadline } = await loadFixture(matchedBet);
      await time.increaseTo(deadline);

      await expect(escrow.connect(bob).refund(betId))
        .to.emit(escrow, 'Refunded')
        .withArgs(betId, bob.address, STAKE);
    });

    it('works exactly at the deadline', async () => {
      const { escrow, alice, betId, deadline } = await loadFixture(matchedBet);
      await time.setNextBlockTimestamp(deadline);

      await expect(escrow.connect(alice).refund(betId)).to.emit(escrow, 'Refunded');
    });

    it('is refused one second before the deadline', async () => {
      const { escrow, alice, betId, deadline } = await loadFixture(matchedBet);
      await time.setNextBlockTimestamp(deadline - 1);

      await expect(escrow.connect(alice).refund(betId))
        .to.be.revertedWithCustomError(escrow, 'DeadlineNotReached')
        .withArgs(betId);
    });

    it('cannot be claimed twice by the same player', async () => {
      const { escrow, alice, betId, deadline } = await loadFixture(matchedBet);
      await time.increaseTo(deadline);
      await escrow.connect(alice).refund(betId);

      await expect(escrow.connect(alice).refund(betId))
        .to.be.revertedWithCustomError(escrow, 'AlreadyRefunded')
        .withArgs(betId, alice.address);
    });

    it('returns player A’s stake when nobody joined', async () => {
      const { escrow, alice, bob } = await loadFixture(deployEscrow);
      const deadline = (await time.latest()) + ONE_HOUR;
      const betId = await openBet(escrow, alice, deadline);
      await time.increaseTo(deadline);

      await expect(escrow.connect(alice).refund(betId)).to.changeEtherBalance(ethers, alice, STAKE);
      await expect(escrow.connect(bob).refund(betId))
        .to.be.revertedWithCustomError(escrow, 'NotAPlayer')
        .withArgs(betId, bob.address);
    });

    it('is refused to someone who did not play', async () => {
      const { escrow, carol, betId, deadline } = await loadFixture(matchedBet);
      await time.increaseTo(deadline);

      await expect(escrow.connect(carol).refund(betId))
        .to.be.revertedWithCustomError(escrow, 'NotAPlayer')
        .withArgs(betId, carol.address);
    });

    it('is refused once the bet has been settled', async () => {
      const { escrow, bob, betId, deadline } = await loadFixture(settledBet);
      await time.increaseTo(deadline);

      await expect(escrow.connect(bob).refund(betId))
        .to.be.revertedWithCustomError(escrow, 'WrongStatus')
        .withArgs(betId, Status.Matched, Status.Settled);
    });
  });
});
