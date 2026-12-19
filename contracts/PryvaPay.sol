// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

/// @title PryvaPay v2, pay @anyone, nobody sees amounts.
/// @notice Private handle payments + team payroll on BSC testnet.
///         Amounts move as ERC-7984 confidential tokens (Zama cUSDCMock)
///         and every amount stored here is an FHE ciphertext handle (euint64).
///         Addresses, handles and timing are public; amounts and balances are not.
/// @dev Sender must first call `token.setOperator(address(this), until)` so this
///      contract can pull confidential funds with confidentialTransferFrom.
contract PryvaPay is ZamaBscConfig {
    IERC7984 public immutable token;

    uint256 public constant MAX_PAYROLL_BATCH = 10;
    uint64 public constant ESCROW_REFUND_DELAY = 30 days;

    // ---- Handle registry -------------------------------------------------
    mapping(bytes32 handleHash => address owner) public handleOwner;
    mapping(address owner => bytes32 handleHash) public ownerHandle;

    // ---- Encrypted state --------------------------------------------------
    /// Funds paid to a handle nobody has claimed yet, held by this contract.
    mapping(bytes32 handleHash => euint64 amount) private _pending;
    /// Lifetime encrypted earnings per receiver (income-proof source).
    mapping(address receiver => euint64 total) private _lifetimeEarned;
    /// Encrypted total per payroll run (auditor-export source).
    mapping(uint256 runId => euint64 total) private _runTotal;
    mapping(uint256 runId => address employer) public runEmployer;
    /// Escrowed payment IDs per unclaimed handle, for claim and refund.
    mapping(bytes32 handleHash => uint256[] paymentIds) private _pendingPaymentIds;

    struct Payment {
        address sender;
        address receiver; // address(0) while escrowed to an unclaimed handle
        bytes32 handleHash;
        euint64 amount; // actual transferred amount, encrypted
        bytes32 memoHash; // memo stays offchain, only its hash is public
        uint64 timestamp;
        uint256 runId; // 0 = one-off payment
        bool escrowClaimed;
        bool refunded;
    }

    struct ThresholdProof {
        address earner;
        address auditor;
        uint64 threshold; // token base units, public by design
        ebool result; // encrypted: lifetimeEarned >= threshold at creation
        uint64 timestamp;
    }

    Payment[] public payments;
    ThresholdProof[] public thresholdProofs;
    uint256 public payrollRunCount;

    // ---- Events (never carry amounts) ------------------------------------
    event HandleRegistered(bytes32 indexed handleHash, address indexed owner, string handle);
    event PaymentSealed(
        uint256 indexed paymentId,
        address indexed sender,
        bytes32 indexed handleHash,
        address receiver,
        bytes32 memoHash,
        uint256 runId
    );
    event PayrollRunSealed(uint256 indexed runId, address indexed employer, uint256 headcount);
    event PendingClaimed(bytes32 indexed handleHash, address indexed receiver);
    event DisclosureGranted(uint256 indexed paymentId, address indexed auditor);
    event IncomeProofGranted(address indexed earner, address indexed auditor);
    event RunAuditGranted(uint256 indexed runId, address indexed auditor);
    event ThresholdProofCreated(
        uint256 indexed proofId, address indexed earner, address indexed auditor, uint64 threshold
    );
    event EscrowRefunded(uint256 indexed paymentId, address indexed sender);

    error HandleTaken();
    error AlreadyHasHandle();
    error EmptyHandle();
    error NothingPending();
    error BatchTooLarge();
    error LengthMismatch();
    error NotPaymentParty();
    error NotRunEmployer();
    error NotEscrowSender();
    error EscrowNotRefundable();
    error EscrowRefundTooEarly(uint64 refundableAt);

    constructor(address confidentialToken) {
        token = IERC7984(confidentialToken);
    }

    // ---- Handles ----------------------------------------------------------

    /// @notice Claim a handle (frontend normalizes: lowercase, no leading @).
    /// @dev In production this must be gated by proof of control of the social
    ///      account (signed claim code posted from the account). Spike: first-come.
    function registerHandle(string calldata handle) external {
        if (bytes(handle).length == 0) revert EmptyHandle();
        bytes32 handleHash = keccak256(bytes(handle));
        if (handleOwner[handleHash] != address(0)) revert HandleTaken();
        if (ownerHandle[msg.sender] != bytes32(0)) revert AlreadyHasHandle();
        handleOwner[handleHash] = msg.sender;
        ownerHandle[msg.sender] = handleHash;
        emit HandleRegistered(handleHash, msg.sender, handle);
    }

    function resolveHandle(string calldata handle) external view returns (address) {
        return handleOwner[keccak256(bytes(handle))];
    }

    // ---- One-off payment ----------------------------------------------------

    /// @notice Pay a handle an encrypted amount. If the handle is unclaimed the
    ///         funds escrow here until its owner registers and claims.
    function payHandle(
        string calldata handle,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof,
        bytes32 memoHash
    ) external returns (uint256 paymentId) {
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);
        return _pay(handle, amount, memoHash, 0);
    }

    // ---- Team payroll --------------------------------------------------------

    /// @notice Batch-pay a team. One input proof covers all encrypted amounts
    ///         (the Zama SDK batches inputs into a single proof).
    function runPayroll(
        string[] calldata handles,
        externalEuint64[] calldata encryptedAmounts,
        bytes calldata inputProof,
        bytes32 memoHash
    ) external returns (uint256 runId) {
        if (handles.length != encryptedAmounts.length) revert LengthMismatch();
        if (handles.length == 0 || handles.length > MAX_PAYROLL_BATCH) revert BatchTooLarge();

        runId = ++payrollRunCount;
        runEmployer[runId] = msg.sender;

        euint64 total = FHE.asEuint64(0);
        for (uint256 i = 0; i < handles.length; i++) {
            euint64 amount = FHE.fromExternal(encryptedAmounts[i], inputProof);
            uint256 paymentId = _pay(handles[i], amount, memoHash, runId);
            total = FHE.add(total, payments[paymentId].amount);
        }
        _runTotal[runId] = total;
        FHE.allowThis(total);
        FHE.allow(total, msg.sender); // employer can decrypt own run total

        emit PayrollRunSealed(runId, msg.sender, handles.length);
    }

    // ---- Claim escrowed funds -------------------------------------------------

    /// @notice After registering your handle, pull everything paid to it while
    ///         it was unclaimed. Amount stays encrypted end to end.
    function claimPending() external {
        bytes32 handleHash = ownerHandle[msg.sender];
        euint64 pending = _pending[handleHash];
        if (!FHE.isInitialized(pending)) revert NothingPending();

        // Grant the receiver decrypt rights on every escrowed payslip, so
        // each original payment can be revealed after claiming, not just
        // the aggregate balance. Refunded payments are skipped.
        uint256[] storage ids = _pendingPaymentIds[handleHash];
        for (uint256 i = 0; i < ids.length; i++) {
            Payment storage p = payments[ids[i]];
            if (!p.refunded && !p.escrowClaimed) {
                p.receiver = msg.sender;
                p.escrowClaimed = true;
                FHE.allow(p.amount, msg.sender);
            }
        }
        delete _pendingPaymentIds[handleHash];

        _pending[handleHash] = FHE.asEuint64(0);
        FHE.allowThis(_pending[handleHash]);
        FHE.allowTransient(pending, address(token));
        euint64 transferred = token.confidentialTransfer(msg.sender, pending);

        _creditEarned(msg.sender, transferred);
        emit PendingClaimed(handleHash, msg.sender);
    }

    /// @notice Sender reclaims one escrowed payment if the handle is still
    ///         unclaimed after ESCROW_REFUND_DELAY. The amount stays
    ///         encrypted and returns to the sender confidential balance.
    function refundEscrow(uint256 paymentId) external {
        Payment storage p = payments[paymentId];
        if (msg.sender != p.sender) revert NotEscrowSender();
        if (p.receiver != address(0) || p.escrowClaimed || p.refunded) revert EscrowNotRefundable();
        if (handleOwner[p.handleHash] != address(0)) revert EscrowNotRefundable();
        uint64 refundableAt = p.timestamp + ESCROW_REFUND_DELAY;
        if (block.timestamp < refundableAt) revert EscrowRefundTooEarly(refundableAt);

        p.refunded = true;
        euint64 pending = _pending[p.handleHash];
        pending = FHE.sub(pending, p.amount);
        _pending[p.handleHash] = pending;
        FHE.allowThis(pending);

        FHE.allowTransient(p.amount, address(token));
        token.confidentialTransfer(msg.sender, p.amount);
        emit EscrowRefunded(paymentId, msg.sender);
    }

    // ---- Selective disclosure ---------------------------------------------------

    /// @notice Reveal one payslip amount to one auditor. ACL grants are
    ///         per-handle, so this never exposes other payments or balances.
    function grantPaymentDisclosure(uint256 paymentId, address auditor) external {
        Payment storage p = payments[paymentId];
        if (msg.sender != p.sender && msg.sender != p.receiver) revert NotPaymentParty();
        FHE.allow(p.amount, auditor);
        emit DisclosureGranted(paymentId, auditor);
    }

    /// @notice Share a snapshot of lifetime earnings (income proof). The
    ///         snapshot is a fresh handle, so future earnings stay private.
    function grantIncomeProof(address auditor) external {
        euint64 total = _lifetimeEarned[msg.sender];
        if (!FHE.isInitialized(total)) total = FHE.asEuint64(0);
        euint64 snapshot = FHE.add(total, FHE.asEuint64(0));
        FHE.allowThis(snapshot);
        FHE.allow(snapshot, msg.sender);
        FHE.allow(snapshot, auditor);
        emit IncomeProofGranted(msg.sender, auditor);
    }

    /// @notice Prove lifetime earnings are at least a threshold, without
    ///         revealing the exact total. The comparison runs on ciphertext
    ///         (FHE.ge) and only the chosen auditor, plus the earner, can
    ///         decrypt the resulting ebool. It is a snapshot: later
    ///         earnings do not change this proof.
    function proveIncomeAtLeast(uint64 threshold, address auditor) external returns (uint256 proofId) {
        euint64 total = _lifetimeEarned[msg.sender];
        if (!FHE.isInitialized(total)) total = FHE.asEuint64(0);
        ebool result = FHE.ge(total, threshold);
        FHE.allowThis(result);
        FHE.allow(result, msg.sender);
        FHE.allow(result, auditor);
        proofId = thresholdProofs.length;
        thresholdProofs.push(
            ThresholdProof({
                earner: msg.sender,
                auditor: auditor,
                threshold: threshold,
                result: result,
                timestamp: uint64(block.timestamp)
            })
        );
        emit ThresholdProofCreated(proofId, msg.sender, auditor, threshold);
    }

    /// @notice Employer grants an auditor the encrypted total of one run,
    ///         records for tax/audit without exposing individual salaries.
    function grantRunAudit(uint256 runId, address auditor) external {
        if (msg.sender != runEmployer[runId]) revert NotRunEmployer();
        FHE.allow(_runTotal[runId], auditor);
        emit RunAuditGranted(runId, auditor);
    }

    // ---- Encrypted getters (handles only; decrypt via Zama SDK + permit) -------

    function paymentAmount(uint256 paymentId) external view returns (euint64) {
        return payments[paymentId].amount;
    }

    function lifetimeEarned(address receiver) external view returns (euint64) {
        return _lifetimeEarned[receiver];
    }

    function runTotal(uint256 runId) external view returns (euint64) {
        return _runTotal[runId];
    }

    function pendingFor(bytes32 handleHash) external view returns (euint64) {
        return _pending[handleHash];
    }

    function thresholdProofResult(uint256 proofId) external view returns (ebool) {
        return thresholdProofs[proofId].result;
    }

    function thresholdProofCount() external view returns (uint256) {
        return thresholdProofs.length;
    }

    function paymentCount() external view returns (uint256) {
        return payments.length;
    }

    // ---- Internals ----------------------------------------------------------------

    function _pay(
        string calldata handle,
        euint64 amount,
        bytes32 memoHash,
        uint256 runId
    ) internal returns (uint256 paymentId) {
        bytes32 handleHash = keccak256(bytes(handle));
        address receiver = handleOwner[handleHash];
        address destination = receiver == address(0) ? address(this) : receiver;

        // Let the token contract compute on the amount handle for this call.
        FHE.allowTransient(amount, address(token));
        euint64 transferred = token.confidentialTransferFrom(msg.sender, destination, amount);

        // Payslip ACL: only sender and receiver can decrypt this amount.
        FHE.allowThis(transferred);
        FHE.allow(transferred, msg.sender);
        if (receiver != address(0)) {
            FHE.allow(transferred, receiver);
            _creditEarned(receiver, transferred);
        } else {
            euint64 pending = _pending[handleHash];
            pending = FHE.isInitialized(pending) ? FHE.add(pending, transferred) : transferred;
            _pending[handleHash] = pending;
            FHE.allowThis(pending);
        }

        paymentId = payments.length;
        payments.push(
            Payment({
                sender: msg.sender,
                receiver: receiver,
                handleHash: handleHash,
                amount: transferred,
                memoHash: memoHash,
                timestamp: uint64(block.timestamp),
                runId: runId,
                escrowClaimed: false,
                refunded: false
            })
        );
        if (receiver == address(0)) _pendingPaymentIds[handleHash].push(paymentId);
        emit PaymentSealed(paymentId, msg.sender, handleHash, receiver, memoHash, runId);
    }

    function _creditEarned(address receiver, euint64 amount) internal {
        euint64 total = _lifetimeEarned[receiver];
        total = FHE.isInitialized(total) ? FHE.add(total, amount) : amount;
        _lifetimeEarned[receiver] = total;
        FHE.allowThis(total);
        FHE.allow(total, receiver);
    }
}
