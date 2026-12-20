# Pryva HackQuest submission draft

Project name: Pryva
Tagline: Pay @anyone. Nobody sees amounts.
Track: Zama, Confidential Onchain Finance
Live app: https://pryva-production.up.railway.app
Pay page: https://pryva-production.up.railway.app/#/pay
Code: https://github.com/societyhatematt/pryva
X article: https://x.com/mattdreams/status/2134661895315456225
Pitch video: https://x.com/mattdreams/status/2134663547766407307
Contract (BSC testnet): 0xa0D88c87CddFA9f6C631196E1f065F274a750Fba
Sourcify: https://sourcify.dev/server/v2/contract/97/0xa0D88c87CddFA9f6C631196E1f065F274a750Fba

## Description
Pryva is private payments and team payroll by @handle on BNB Smart Chain testnet. Amounts and balances are encrypted with Zama Protocol FHE and settled through an ERC-7984 confidential token. Sign up with email, no seed phrase, gas sponsored. Pay a handle, run payroll in one transaction, employees reveal only their own payslip, employers disclose an encrypted run total to an auditor, and earners prove gross inflows through Pryva passed a threshold without revealing exact pay. Unclaimed handles receive escrow they claim on signup. Addresses, handles and timing stay public; Pryva does not claim anonymity. Testnet, unaudited, no real funds.

## Judge steps
Open pay page, sign up with email, claim handle, mint/wrap test USDC, approve, pay @0xwale, check BscScan for no amount, reveal payslip, run payroll, create threshold proof.

## Proof transactions
Sealed payment: https://testnet.bscscan.com/tx/0x74a133dc43bb313eef324e4f3099cd3ac9b1f142502e38f8b9c150cc578a4a98
Payroll: https://testnet.bscscan.com/tx/0x9785d655a1cbcfd627846662c55370ad853d84c66e6e17f0f42d7fd2db9f8000
Threshold proof: https://testnet.bscscan.com/tx/0xb1466dcf0db89d30d23f4a554f21594dca59e4f511b946d3d3786c8781146777
