// Human-readable ABI subsets, only what the frontend calls.

export const PRYVA_ABI = [
  "function registerHandle(string handle)",
  "function resolveHandle(string handle) view returns (address)",
  "function ownerHandle(address owner) view returns (bytes32)",
  "function payHandle(string handle, bytes32 encryptedAmount, bytes inputProof, bytes32 memoHash) returns (uint256)",
  "function runPayroll(string[] handles, bytes32[] encryptedAmounts, bytes inputProof, bytes32 memoHash) returns (uint256)",
  "function claimPending()",
  "function grantIncomeProof(address auditor)",
  "function grantPaymentDisclosure(uint256 paymentId, address auditor)",
  "function grantRunAudit(uint256 runId, address auditor)",
  "function proveIncomeAtLeast(uint64 threshold, address auditor) returns (uint256)",
  "function refundEscrow(uint256 paymentId)",
  "function paymentAmount(uint256 paymentId) view returns (bytes32)",
  "function lifetimeEarned(address receiver) view returns (bytes32)",
  "function runTotal(uint256 runId) view returns (bytes32)",
  "function pendingFor(bytes32 handleHash) view returns (bytes32)",
  "function paymentCount() view returns (uint256)",
  "function payrollRunCount() view returns (uint256)",
  "function thresholdProofResult(uint256 proofId) view returns (bytes32)",
  "function thresholdProofs(uint256 proofId) view returns (address earner, address auditor, uint64 threshold, bytes32 result, uint64 timestamp)",
  "function thresholdProofCount() view returns (uint256)",
  "event HandleRegistered(bytes32 indexed handleHash, address indexed owner, string handle)",
  "event PaymentSealed(uint256 indexed paymentId, address indexed sender, bytes32 indexed handleHash, address receiver, bytes32 memoHash, uint256 runId)",
  "event PayrollRunSealed(uint256 indexed runId, address indexed employer, uint256 headcount)",
  "event PendingClaimed(bytes32 indexed handleHash, address indexed receiver)",
  "event IncomeProofGranted(address indexed earner, address indexed auditor)",
  "event DisclosureGranted(uint256 indexed paymentId, address indexed auditor)",
  "event RunAuditGranted(uint256 indexed runId, address indexed auditor)",
  "event ThresholdProofCreated(uint256 indexed proofId, address indexed earner, address indexed auditor, uint64 threshold)",
  "event EscrowRefunded(uint256 indexed paymentId, address indexed sender)",
];

export const USDC_ABI = [
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
  "function decimals() view returns (uint8)",
];

export const C_USDC_ABI = [
  "function wrap(address to, uint256 amount) returns (bytes32)",
  "function setOperator(address operator, uint48 until)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
];
