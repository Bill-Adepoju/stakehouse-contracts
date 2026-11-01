// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title BetEscrow
 * @notice Peer-to-peer bet escrow. Two players stake the same amount of ETH, the owner
 *         (standing in for a results oracle) settles the winner, and the winner withdraws
 *         both stakes. If the bet is not settled by its deadline, each player can take
 *         their own stake back.
 *
 * Timing rule, so there is never a moment where both or neither action is allowed:
 *   - settle() works while block.timestamp <  deadline
 *   - refund() works once  block.timestamp >= deadline
 *
 * Deadlines use block.timestamp on purpose. Validators can shift it by seconds, which
 * does not matter for deadlines measured in hours (Slither `timestamp` reviewed).
 *
 * Payouts are pull-based (the winner calls withdraw) and follow checks-effects-interactions,
 * with ReentrancyGuard as a second line of defence.
 */
contract BetEscrow is Ownable, ReentrancyGuard {
    enum Status {
        None, // no bet with this id
        Open, // player A has staked, waiting for player B
        Matched, // both staked, waiting for the result
        Settled, // winner chosen, payout not yet withdrawn
        Paid // winner has withdrawn
    }

    struct Bet {
        address playerA;
        address playerB;
        uint256 stake;
        uint64 deadline;
        Status status;
        address winner;
    }

    uint256 public nextBetId = 1;
    mapping(uint256 betId => Bet) private _bets;
    mapping(uint256 betId => mapping(address player => bool)) public refunded;

    event BetCreated(uint256 indexed betId, address indexed playerA, uint256 stake, uint64 deadline);
    event BetJoined(uint256 indexed betId, address indexed playerB);
    event BetSettled(uint256 indexed betId, address indexed winner, uint256 payout);
    event Withdrawn(uint256 indexed betId, address indexed winner, uint256 amount);
    event Refunded(uint256 indexed betId, address indexed player, uint256 amount);

    error ZeroStake();
    error DeadlineInPast(uint64 deadline);
    error BetNotFound(uint256 betId);
    error WrongStatus(uint256 betId, Status expected, Status actual);
    error StakeMismatch(uint256 expected, uint256 sent);
    error CannotJoinOwnBet();
    error DeadlinePassed(uint256 betId);
    error DeadlineNotReached(uint256 betId);
    error NotAPlayer(uint256 betId, address account);
    error NotTheWinner(uint256 betId, address account);
    error AlreadyRefunded(uint256 betId, address player);
    error TransferFailed();

    constructor() Ownable(msg.sender) {}

    /// @notice Opens a bet with msg.value as the stake. Player B must match it exactly.
    function createBet(uint64 deadline) external payable returns (uint256 betId) {
        if (msg.value == 0) revert ZeroStake();
        // slither-disable-next-line timestamp
        if (deadline <= block.timestamp) revert DeadlineInPast(deadline);

        betId = nextBetId++;
        _bets[betId] = Bet({
            playerA: msg.sender,
            playerB: address(0),
            stake: msg.value,
            deadline: deadline,
            status: Status.Open,
            winner: address(0)
        });
        emit BetCreated(betId, msg.sender, msg.value, deadline);
    }

    /// @notice Joins an open bet by sending exactly the same stake as player A.
    function joinBet(uint256 betId) external payable {
        Bet storage bet = _existing(betId);
        _requireStatus(betId, bet, Status.Open);
        // slither-disable-next-line timestamp
        if (block.timestamp >= bet.deadline) revert DeadlinePassed(betId);
        if (msg.sender == bet.playerA) revert CannotJoinOwnBet();
        if (msg.value != bet.stake) revert StakeMismatch(bet.stake, msg.value);

        bet.playerB = msg.sender;
        bet.status = Status.Matched;
        emit BetJoined(betId, msg.sender);
    }

    /// @notice Records the winner. Only the owner (oracle stand-in), only before the deadline.
    function settle(uint256 betId, address winner) external onlyOwner {
        Bet storage bet = _existing(betId);
        _requireStatus(betId, bet, Status.Matched);
        // slither-disable-next-line timestamp
        if (block.timestamp >= bet.deadline) revert DeadlinePassed(betId);
        if (winner != bet.playerA && winner != bet.playerB) revert NotAPlayer(betId, winner);

        bet.winner = winner;
        bet.status = Status.Settled;
        emit BetSettled(betId, winner, bet.stake * 2);
    }

    /// @notice The winner collects both stakes.
    function withdraw(uint256 betId) external nonReentrant {
        Bet storage bet = _existing(betId);
        _requireStatus(betId, bet, Status.Settled);
        if (msg.sender != bet.winner) revert NotTheWinner(betId, msg.sender);

        uint256 payout = bet.stake * 2;
        bet.status = Status.Paid; // effect before interaction
        emit Withdrawn(betId, msg.sender, payout);
        _payCaller(payout);
    }

    /// @notice After the deadline, an unsettled bet returns each player's own stake.
    function refund(uint256 betId) external nonReentrant {
        Bet storage bet = _existing(betId);
        if (bet.status != Status.Open && bet.status != Status.Matched) {
            revert WrongStatus(betId, Status.Matched, bet.status);
        }
        // slither-disable-next-line timestamp
        if (block.timestamp < bet.deadline) revert DeadlineNotReached(betId);
        if (msg.sender != bet.playerA && msg.sender != bet.playerB) {
            revert NotAPlayer(betId, msg.sender);
        }
        if (refunded[betId][msg.sender]) revert AlreadyRefunded(betId, msg.sender);

        refunded[betId][msg.sender] = true; // effect before interaction
        emit Refunded(betId, msg.sender, bet.stake);
        _payCaller(bet.stake);
    }

    function getBet(uint256 betId) external view returns (Bet memory) {
        return _existing(betId);
    }

    function _existing(uint256 betId) private view returns (Bet storage bet) {
        bet = _bets[betId];
        if (bet.status == Status.None) revert BetNotFound(betId);
    }

    function _requireStatus(uint256 betId, Bet storage bet, Status expected) private view {
        if (bet.status != expected) revert WrongStatus(betId, expected, bet.status);
    }

    /// @dev Only ever pays msg.sender, after the caller has been checked as the winner or a
    ///      player. `.call` rather than `transfer`: transfer's 2300-gas stipend breaks smart
    ///      wallets. Reentrancy is handled by CEI + nonReentrant on every caller.
    function _payCaller(uint256 amount) private {
        // slither-disable-next-line arbitrary-send-eth,low-level-calls
        (bool ok, ) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
