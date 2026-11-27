// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20Min, IIdentityRegistry} from "./IERC20Min.sol";

/// @title OncePayVault
/// @notice A stablecoin payroll vault an owner funds and an AI agent spends from,
///         under rules the agent cannot change:
///         - every payout carries an idempotency key (payoutId): a retried call can never pay twice;
///         - the agent acts through a session bound to its ERC-8004 identity, with a per-payout cap,
///           a rolling daily cap and an expiry;
///         - only allowlisted payees can be paid, each with its own cap;
///         - payouts above a threshold wait for the owner's approval;
///         - the owner can revoke the session or pause the vault in one transaction.
///         `check()` runs the exact same rules as `pay()` as a view, so the UI preview
///         and the on-chain result cannot disagree.
contract OncePayVault {
    // ---- result codes (shared by check() and pay()) ----
    uint8 public constant OK = 0;
    uint8 public constant OK_NEEDS_APPROVAL = 1;
    uint8 public constant DUPLICATE = 2; // same payoutId, same payee and amount: retry, no-op
    uint8 public constant PAUSED = 3;
    uint8 public constant NO_SESSION = 4;
    uint8 public constant SESSION_EXPIRED = 5;
    uint8 public constant IDENTITY_MISMATCH = 6;
    uint8 public constant PAYEE_NOT_ALLOWED = 7;
    uint8 public constant OVER_PAYEE_CAP = 8;
    uint8 public constant OVER_TX_CAP = 9;
    uint8 public constant OVER_DAILY_CAP = 10;
    uint8 public constant ID_CONFLICT = 11; // same payoutId reused for a different payee/amount
    uint8 public constant INSUFFICIENT_BALANCE = 12;
    uint8 public constant ZERO_AMOUNT = 13;

    enum Status {
        None,
        Paid,
        Pending,
        Rejected
    }

    struct Session {
        uint256 agentId; // ERC-8004 identity the key must own
        uint128 perTxCap;
        uint128 dailyCap;
        uint128 approvalAbove; // payouts strictly above this wait for the owner
        uint64 expiresAt;
        bool active;
    }

    struct Payee {
        bool allowed;
        uint128 cap; // 0 = no payee-specific cap
        string label;
    }

    struct Payout {
        Status status;
        address agent;
        address to;
        uint128 amount;
        uint64 day;
        bytes32 memo;
    }

    IERC20Min public immutable token;
    IIdentityRegistry public immutable identity;
    address public owner;
    bool public paused;

    mapping(address => Session) public sessions;
    mapping(address => Payee) public payees;
    address[] public payeeList;
    mapping(bytes32 => Payout) public payouts;
    // agent => day index => amount reserved (paid + pending)
    mapping(address => mapping(uint64 => uint128)) public spentOnDay;

    event SessionGranted(
        address indexed agent, uint256 indexed agentId, uint128 perTxCap, uint128 dailyCap, uint128 approvalAbove, uint64 expiresAt
    );
    event SessionRevoked(address indexed agent);
    event PayeeSet(address indexed payee, bool allowed, uint128 cap, string label);
    event PayoutPaid(bytes32 indexed payoutId, address indexed agent, address indexed to, uint128 amount, bytes32 memo);
    event PayoutQueued(bytes32 indexed payoutId, address indexed agent, address indexed to, uint128 amount, bytes32 memo);
    event PayoutApproved(bytes32 indexed payoutId);
    event PayoutRejected(bytes32 indexed payoutId);
    event DuplicateIgnored(bytes32 indexed payoutId, address indexed agent);
    event Paused(bool paused);
    event Withdrawn(address indexed to, uint256 amount);
    event OwnerChanged(address indexed newOwner);

    error NotOwner();
    error Refused(uint8 code);
    error NotPending();
    error ZeroAddress();
    error TransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address _owner, IERC20Min _token, IIdentityRegistry _identity) {
        if (_owner == address(0) || address(_token) == address(0) || address(_identity) == address(0)) revert ZeroAddress();
        owner = _owner;
        token = _token;
        identity = _identity;
    }

    // ------------------------------------------------------------------ owner

    function grantSession(
        address agent,
        uint256 agentId,
        uint128 perTxCap,
        uint128 dailyCap,
        uint128 approvalAbove,
        uint64 expiresAt
    ) external onlyOwner {
        if (agent == address(0)) revert ZeroAddress();
        if (identity.ownerOf(agentId) != agent) revert Refused(IDENTITY_MISMATCH);
        sessions[agent] = Session(agentId, perTxCap, dailyCap, approvalAbove, expiresAt, true);
        emit SessionGranted(agent, agentId, perTxCap, dailyCap, approvalAbove, expiresAt);
    }

    function revokeSession(address agent) external onlyOwner {
        sessions[agent].active = false;
        emit SessionRevoked(agent);
    }

    function setPayee(address payee, bool allowed, uint128 cap, string calldata label) external onlyOwner {
        if (payee == address(0)) revert ZeroAddress();
        if (bytes(payees[payee].label).length == 0 && !payees[payee].allowed) payeeList.push(payee);
        payees[payee] = Payee(allowed, cap, label);
        emit PayeeSet(payee, allowed, cap, label);
    }

    function setPaused(bool p) external onlyOwner {
        paused = p;
        emit Paused(p);
    }

    function approve(bytes32 payoutId) external onlyOwner {
        Payout storage p = payouts[payoutId];
        if (p.status != Status.Pending) revert NotPending();
        if (paused) revert Refused(PAUSED);
        if (token.balanceOf(address(this)) < p.amount) revert Refused(INSUFFICIENT_BALANCE);
        p.status = Status.Paid;
        _send(p.to, p.amount);
        emit PayoutApproved(payoutId);
        emit PayoutPaid(payoutId, p.agent, p.to, p.amount, p.memo);
    }

    function reject(bytes32 payoutId) external onlyOwner {
        Payout storage p = payouts[payoutId];
        if (p.status != Status.Pending) revert NotPending();
        p.status = Status.Rejected;
        // give the reserved daily budget back
        spentOnDay[p.agent][p.day] -= p.amount;
        emit PayoutRejected(payoutId);
    }

    function withdraw(address to, uint256 amount) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        _send(to, amount);
        emit Withdrawn(to, amount);
    }

    function setOwner(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        owner = newOwner;
        emit OwnerChanged(newOwner);
    }

    // ------------------------------------------------------------------ agent

    /// @notice Pay `amount` of the stablecoin to `to`. Safe to retry with the same payoutId.
    /// @return status Paid, Pending (needs owner approval) or the stored status for a duplicate.
    function pay(bytes32 payoutId, address to, uint128 amount, bytes32 memo) external returns (Status status) {
        uint8 code = check(msg.sender, payoutId, to, amount);
        if (code == DUPLICATE) {
            emit DuplicateIgnored(payoutId, msg.sender);
            return payouts[payoutId].status;
        }
        if (code > OK_NEEDS_APPROVAL) revert Refused(code);

        uint64 d = today();
        spentOnDay[msg.sender][d] += amount;
        status = code == OK ? Status.Paid : Status.Pending;
        payouts[payoutId] = Payout(status, msg.sender, to, amount, d, memo);

        if (status == Status.Paid) {
            _send(to, amount);
            emit PayoutPaid(payoutId, msg.sender, to, amount, memo);
        } else {
            emit PayoutQueued(payoutId, msg.sender, to, amount, memo);
        }
    }

    // ------------------------------------------------------------------ views

    /// @notice The exact rule set `pay()` enforces, as a read-only call.
    function check(address agent, bytes32 payoutId, address to, uint128 amount) public view returns (uint8) {
        Payout storage prev = payouts[payoutId];
        if (prev.status != Status.None) {
            if (prev.to == to && prev.amount == amount && prev.agent == agent) return DUPLICATE;
            return ID_CONFLICT;
        }
        if (paused) return PAUSED;
        if (amount == 0) return ZERO_AMOUNT;
        Session storage s = sessions[agent];
        if (!s.active) return NO_SESSION;
        if (block.timestamp >= s.expiresAt) return SESSION_EXPIRED;
        if (_ownerOfOrZero(s.agentId) != agent) return IDENTITY_MISMATCH;
        Payee storage pe = payees[to];
        if (!pe.allowed) return PAYEE_NOT_ALLOWED;
        if (pe.cap != 0 && amount > pe.cap) return OVER_PAYEE_CAP;
        if (amount > s.perTxCap) return OVER_TX_CAP;
        if (uint256(spentOnDay[agent][today()]) + amount > s.dailyCap) return OVER_DAILY_CAP;
        if (amount > s.approvalAbove) return OK_NEEDS_APPROVAL;
        if (token.balanceOf(address(this)) < amount) return INSUFFICIENT_BALANCE;
        return OK;
    }

    function today() public view returns (uint64) {
        return uint64(block.timestamp / 1 days);
    }

    function remainingToday(address agent) external view returns (uint256) {
        uint256 spent = spentOnDay[agent][today()];
        uint256 cap = sessions[agent].dailyCap;
        return spent >= cap ? 0 : cap - spent;
    }

    function payeeCount() external view returns (uint256) {
        return payeeList.length;
    }

    function balance() external view returns (uint256) {
        return token.balanceOf(address(this));
    }

    // ------------------------------------------------------------------ internal

    function _ownerOfOrZero(uint256 agentId) internal view returns (address) {
        try identity.ownerOf(agentId) returns (address o) {
            return o;
        } catch {
            return address(0);
        }
    }

    function _send(address to, uint256 amount) internal {
        (bool ok, bytes memory ret) = address(token).call(abi.encodeCall(IERC20Min.transfer, (to, amount)));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }
}
