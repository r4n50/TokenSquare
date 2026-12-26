// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {DemoToken} from "TokenSquare.sol";

// Solo per i test. Il deposito riesce, la consegna dal mercato al cliente fallisce.
contract FailingTitle is DemoToken {
    address public blockedSender;
    error DeliveryFailed();
    constructor() DemoToken("Test title", "TEST", 100 ether) {}
    function blockDeliveryFrom(address sender) external { blockedSender = sender; }
    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && from == blockedSender) revert DeliveryFailed();
        super._update(from, to, value);
    }
}
