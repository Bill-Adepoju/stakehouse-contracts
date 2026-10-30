// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/**
 * @notice TEST ONLY. Deliberately vulnerable: it pays out BEFORE zeroing the balance
 *         (interaction before effect) and has no reentrancy guard.
 *
 * It exists to prove the ReentrancyAttacker really can exploit reentrancy. A test that
 * shows "the attack failed against BetEscrow" only means something if the same attack
 * succeeds against a contract that is actually vulnerable.
 */
contract VulnerableVault {
    mapping(address account => uint256) public balances;

    function deposit() external payable {
        balances[msg.sender] += msg.value;
    }

    function withdraw() external {
        uint256 amount = balances[msg.sender];
        require(amount > 0, "nothing to withdraw");
        (bool ok, ) = msg.sender.call{value: amount}("");
        require(ok, "send failed");
        balances[msg.sender] = 0;
    }
}
