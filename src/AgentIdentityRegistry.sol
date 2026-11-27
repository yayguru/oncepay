// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title AgentIdentityRegistry
/// @notice Minimal ERC-8004 "Identity Registry" for Aevum testnet.
/// @dev No ERC-8004 registry is deployed on Aevum (chain 44005) at the time of writing,
///      so OncePay ships this subset: an ERC-721-style agent id, an agent URI pointing
///      to the agent card (JSON), and free-form on-chain metadata.
///      Implemented: register(string), register(), setAgentURI, tokenURI, ownerOf,
///      balanceOf, transferFrom, getMetadata/setMetadata, and the ERC-8004 events.
///      Not implemented: approvals / safeTransfer, signed agentWallet updates.
contract AgentIdentityRegistry {
    string public constant name = "OncePay Agent Identity (ERC-8004)";
    string public constant symbol = "AGENT";

    uint256 public totalAgents;
    mapping(uint256 => address) private _owner;
    mapping(address => uint256) public balanceOf;
    mapping(uint256 => string) private _uri;
    mapping(uint256 => mapping(string => bytes)) private _meta;

    event Registered(uint256 indexed agentId, string agentURI, address indexed owner);
    event URIUpdated(uint256 indexed agentId, string newURI, address indexed updatedBy);
    event MetadataSet(uint256 indexed agentId, string indexed indexedKey, string key, bytes value);
    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);

    error NotAgentOwner();
    error UnknownAgent();
    error ZeroAddress();

    function register(string memory agentURI) public returns (uint256 agentId) {
        agentId = ++totalAgents;
        _owner[agentId] = msg.sender;
        balanceOf[msg.sender] += 1;
        _uri[agentId] = agentURI;
        emit Transfer(address(0), msg.sender, agentId);
        emit Registered(agentId, agentURI, msg.sender);
    }

    function register() external returns (uint256) {
        return register("");
    }

    function ownerOf(uint256 agentId) public view returns (address o) {
        o = _owner[agentId];
        if (o == address(0)) revert UnknownAgent();
    }

    function tokenURI(uint256 agentId) external view returns (string memory) {
        ownerOf(agentId);
        return _uri[agentId];
    }

    function setAgentURI(uint256 agentId, string calldata newURI) external {
        if (ownerOf(agentId) != msg.sender) revert NotAgentOwner();
        _uri[agentId] = newURI;
        emit URIUpdated(agentId, newURI, msg.sender);
    }

    function setMetadata(uint256 agentId, string calldata key, bytes calldata value) external {
        if (ownerOf(agentId) != msg.sender) revert NotAgentOwner();
        _meta[agentId][key] = value;
        emit MetadataSet(agentId, key, key, value);
    }

    function getMetadata(uint256 agentId, string calldata key) external view returns (bytes memory) {
        return _meta[agentId][key];
    }

    /// @notice Moving the identity moves control: OncePay sessions bound to this id stop
    ///         working for the old key immediately.
    function transferFrom(address from, address to, uint256 agentId) external {
        if (to == address(0)) revert ZeroAddress();
        if (ownerOf(agentId) != from || from != msg.sender) revert NotAgentOwner();
        _owner[agentId] = to;
        balanceOf[from] -= 1;
        balanceOf[to] += 1;
        emit Transfer(from, to, agentId);
    }

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 || id == 0x80ac58cd || id == 0x5b5e139f;
    }
}
