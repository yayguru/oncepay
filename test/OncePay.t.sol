// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {OncePayVault} from "../src/OncePayVault.sol";
import {OncePayFactory} from "../src/OncePayFactory.sol";
import {AgentIdentityRegistry} from "../src/AgentIdentityRegistry.sol";
import {IERC20Min, IIdentityRegistry} from "../src/IERC20Min.sol";
import {MockStable} from "./MockStable.sol";

contract OncePayTest is Test {
    MockStable usd;
    AgentIdentityRegistry reg;
    OncePayFactory factory;
    OncePayVault vault;

    address owner = makeAddr("owner");
    address agent = makeAddr("agent");
    address maria = makeAddr("maria");
    address juan = makeAddr("juan");
    address stranger = makeAddr("stranger");
    uint256 agentId;

    uint128 constant C = 1e4; // 0.01 tUSD8 (6 decimals)

    function setUp() public {
        vm.warp(20834 days + 1 hours); // 01:00 UTC
        usd = new MockStable();
        reg = new AgentIdentityRegistry();
        factory = new OncePayFactory(IERC20Min(address(usd)), IIdentityRegistry(address(reg)));
        vm.prank(owner);
        vault = OncePayVault(factory.createVault());
        usd.mint(address(vault), 100 * C); // 1.00 tUSD8

        vm.prank(agent);
        agentId = reg.register("https://example.org/agent.json");

        vm.startPrank(owner);
        vault.setPayee(maria, true, 0, "Maria");
        vault.setPayee(juan, true, 30 * C, "Juan");
        // per payout 0.50, daily 0.60, approval above 0.25, 1 day
        vault.grantSession(agent, agentId, 50 * C, 60 * C, 25 * C, uint64(block.timestamp + 2 days));
        vm.stopPrank();
    }

    function _pay(bytes32 id, address to, uint128 amt) internal returns (OncePayVault.Status) {
        vm.prank(agent);
        return vault.pay(id, to, amt, "nov");
    }

    function test_factoryOwnerIsCaller() public view {
        assertEq(vault.owner(), owner);
        assertEq(factory.vaultCount(owner), 1);
    }

    function test_payHappyPath() public {
        assertEq(uint8(_pay("p1", maria, 10 * C)), uint8(OncePayVault.Status.Paid));
        assertEq(usd.balanceOf(maria), 10 * C);
        assertEq(vault.remainingToday(agent), 50 * C);
    }

    function test_retrySameIdIsNoOp() public {
        _pay("p1", maria, 10 * C);
        assertEq(uint8(_pay("p1", maria, 10 * C)), uint8(OncePayVault.Status.Paid));
        assertEq(usd.balanceOf(maria), 10 * C, "paid exactly once");
        assertEq(vault.remainingToday(agent), 50 * C, "budget charged once");
    }

    function test_sameIdDifferentAmountRefused() public {
        _pay("p1", maria, 10 * C);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(OncePayVault.Refused.selector, 11));
        vault.pay("p1", maria, 11 * C, "nov");
    }

    function test_payeeNotAllowed() public {
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(OncePayVault.Refused.selector, 7));
        vault.pay("x", stranger, C, "");
    }

    function test_payeeCap() public {
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(OncePayVault.Refused.selector, 8));
        vault.pay("x", juan, 31 * C, "");
    }

    function test_perTxCap() public {
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(OncePayVault.Refused.selector, 9));
        vault.pay("x", maria, 51 * C, "");
    }

    function test_dailyCapAndNextDay() public {
        _pay("a", maria, 25 * C);
        _pay("b", maria, 25 * C);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(OncePayVault.Refused.selector, 10));
        vault.pay("c", maria, 20 * C, "");
        vm.warp(block.timestamp + 1 days); // next UTC day: fresh budget
        _pay("c", maria, 20 * C);
        assertEq(usd.balanceOf(maria), 70 * C);
        assertEq(vault.remainingToday(agent), 40 * C);
    }

    function test_approvalFlow() public {
        assertEq(uint8(_pay("big", maria, 40 * C)), uint8(OncePayVault.Status.Pending));
        assertEq(usd.balanceOf(maria), 0);
        vm.prank(stranger);
        vm.expectRevert(OncePayVault.NotOwner.selector);
        vault.approve("big");
        vm.prank(owner);
        vault.approve("big");
        assertEq(usd.balanceOf(maria), 40 * C);
        // retry after approval is still a no-op
        assertEq(uint8(_pay("big", maria, 40 * C)), uint8(OncePayVault.Status.Paid));
        assertEq(usd.balanceOf(maria), 40 * C);
    }

    function test_rejectReleasesBudget() public {
        _pay("big", maria, 40 * C);
        assertEq(vault.remainingToday(agent), 20 * C);
        vm.prank(owner);
        vault.reject("big");
        assertEq(vault.remainingToday(agent), 60 * C);
        vm.prank(owner);
        vm.expectRevert(OncePayVault.NotPending.selector);
        vault.approve("big");
    }

    function test_revokeStopsNextPayout() public {
        _pay("p1", maria, 10 * C);
        vm.prank(owner);
        vault.revokeSession(agent);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(OncePayVault.Refused.selector, 4));
        vault.pay("p2", maria, 10 * C, "");
    }

    function test_pauseStopsEverything() public {
        vm.prank(owner);
        vault.setPaused(true);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(OncePayVault.Refused.selector, 3));
        vault.pay("p2", maria, C, "");
    }

    function test_sessionExpires() public {
        vm.warp(block.timestamp + 2 days);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(OncePayVault.Refused.selector, 5));
        vault.pay("p2", maria, C, "");
    }

    function test_identityTransferKillsSession() public {
        vm.prank(agent);
        reg.transferFrom(agent, stranger, agentId);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(OncePayVault.Refused.selector, 6));
        vault.pay("p2", maria, C, "");
    }

    function test_grantRequiresIdentity() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(OncePayVault.Refused.selector, 6));
        vault.grantSession(stranger, agentId, 1, 1, 1, uint64(block.timestamp + 1));
    }

    function test_insufficientBalance() public {
        vm.prank(owner);
        vault.withdraw(owner, 95 * C);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(OncePayVault.Refused.selector, 12));
        vault.pay("p", maria, 10 * C, "");
    }

    function test_onlyOwnerAdmin() public {
        vm.startPrank(agent);
        vm.expectRevert(OncePayVault.NotOwner.selector);
        vault.setPayee(stranger, true, 0, "me");
        vm.expectRevert(OncePayVault.NotOwner.selector);
        vault.withdraw(agent, 1);
        vm.expectRevert(OncePayVault.NotOwner.selector);
        vault.grantSession(agent, agentId, 1e18, 1e18, 1e18, type(uint64).max);
        vm.stopPrank();
    }

    function test_registryMetadata() public {
        vm.prank(agent);
        reg.setMetadata(agentId, "role", "payroll");
        assertEq(string(reg.getMetadata(agentId, "role")), "payroll");
        vm.prank(stranger);
        vm.expectRevert(AgentIdentityRegistry.NotAgentOwner.selector);
        reg.setAgentURI(agentId, "x");
    }

    /// check() and pay() must agree on every input.
    function testFuzz_checkMatchesPay(uint128 amt, uint8 who, bool paused) public {
        amt = uint128(bound(amt, 0, 80 * C));
        address to = who % 3 == 0 ? maria : who % 3 == 1 ? juan : stranger;
        if (paused) {
            vm.prank(owner);
            vault.setPaused(true);
        }
        uint8 code = vault.check(agent, "f", to, amt);
        uint256 before = usd.balanceOf(to);
        vm.prank(agent);
        try vault.pay("f", to, amt, "") returns (OncePayVault.Status st) {
            if (code == 0) {
                assertEq(uint8(st), 1);
                assertEq(usd.balanceOf(to), before + amt);
            } else {
                assertEq(code, 1);
                assertEq(uint8(st), 2);
            }
        } catch (bytes memory err) {
            assertEq(err, abi.encodeWithSelector(OncePayVault.Refused.selector, code));
        }
    }
}
