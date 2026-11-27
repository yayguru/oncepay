// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {OncePayVault} from "./OncePayVault.sol";
import {IERC20Min, IIdentityRegistry} from "./IERC20Min.sol";

/// @notice Anyone can open their own OncePay vault for tUSD8 from the web app.
contract OncePayFactory {
    IERC20Min public immutable token;
    IIdentityRegistry public immutable identity;
    mapping(address => address[]) public vaultsOf;

    event VaultCreated(address indexed owner, address vault);

    constructor(IERC20Min _token, IIdentityRegistry _identity) {
        token = _token;
        identity = _identity;
    }

    function createVault() external returns (address vault) {
        vault = address(new OncePayVault(msg.sender, token, identity));
        vaultsOf[msg.sender].push(vault);
        emit VaultCreated(msg.sender, vault);
    }

    function vaultCount(address owner) external view returns (uint256) {
        return vaultsOf[owner].length;
    }
}
