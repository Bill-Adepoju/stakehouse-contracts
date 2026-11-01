// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/**
 * @notice TEST ONLY. A player contract that tries to re-enter its target when it is paid.
 *
 * It forwards calls to the victim (to stake, join, etc.), then `attack(data, n)` makes the
 * call once and replays the same call up to `n` more times from inside `receive()`, while
 * the target is still mid-payout. It counts how many replays succeeded.
 */
contract ReentrancyAttacker {
    // Not `target`: that name clashes with ethers' BaseContract.target in the generated types.
    address public immutable victim;
    bytes public replay;
    uint256 public maxReentries;
    uint256 public reentryAttempts;
    uint256 public reentrySuccesses;
    bool public rejectPayments;

    constructor(address victim_) {
        victim = victim_;
    }

    /// @notice Forwards a call (with value) to the victim and bubbles up any revert.
    function forward(bytes calldata data) external payable returns (bytes memory result) {
        result = _call(data, msg.value);
    }

    /// @notice Makes the call, then replays it from receive() up to `reentries` times.
    function attack(bytes calldata data, uint256 reentries) external {
        replay = data;
        maxReentries = reentries;
        _call(data, 0);
    }

    /// @notice Makes this contract refuse ETH, to test failed payouts.
    function setRejectPayments(bool reject) external {
        rejectPayments = reject;
    }

    receive() external payable {
        if (rejectPayments) revert("payment rejected");
        if (reentryAttempts < maxReentries) {
            reentryAttempts++;
            (bool ok, ) = victim.call(replay);
            if (ok) reentrySuccesses++;
        }
    }

    function _call(bytes memory data, uint256 value) private returns (bytes memory result) {
        bool ok;
        (ok, result) = victim.call{value: value}(data);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(result, 32), mload(result))
            }
        }
    }
}
