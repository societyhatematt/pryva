# Pryva

Pay @anyone. Nobody sees amounts.

Private payments by @handle and team payroll with amounts encrypted onchain
(Zama Protocol FHE, ERC-7984 confidential token) on BNB Smart Chain testnet.

- Landing explains the product; the pay page is the app.
- Amounts and balances are encrypted (`euint64` handles). Only the receiver
  can reveal their amount. Addresses, handles and timing stay public.
- Employees get private payslips and can share income proof without exact pay.
- Employers keep auditor access to payroll-run totals for records.

## Contracts

`contracts/PryvaPay.sol` (inherits `ZamaBscConfig`, `@fhevm/solidity` 0.14.9)

- `registerHandle(handle)` — claim a handle
- `payHandle(handle, encryptedAmount, inputProof, memoHash)` — pay anyone;
  unclaimed handles escrow until claimed
- `runPayroll(handles[], encryptedAmounts[], inputProof, memoHash)` — batch payroll (max 10)
- `claimPending()` — pull escrowed payments after registering
- `grantPaymentDisclosure / grantIncomeProof / grantRunAudit` — selective disclosure

Settlement token: Zama cUSDCMock (ERC-7984) `0xbD875FBC6048461f703691793049Da082CeF9e78`
on BSC testnet (chain 97). Senders first call `setOperator(pryvaPay, until)` on the token.
Frontend encryption/decryption: `@fhevm/sdk` with the BSC testnet preset,
relayer `https://relayer.testnet.zama.org`.

## Develop

```bash
npm install --legacy-peer-deps
npm run compile
npm run deploy:bsc-testnet   # needs tBNB in the local deployer wallet
npm run e2e                  # full FHE loop on BSC testnet (see SPIKE-REPORT.md)
```

Deployed: PryvaPay `0xeD5447432Fd0Ede5d7eB07A9ef5584C89f30aDac` on BSC testnet.
E2E proven 2026-12-19: pay by handle, escrow + claim, payroll batch,
receiver-only decrypt, outsider decrypt rejected.

## Web app (`web/`)

Vite + vanilla JS, ethers 6, `@fhevm/sdk` 0.14.10 (pinned). Landing page
explains the product; **Start paying privately** opens the pay app (`#/pay`)
wired to the live contract: connect wallet (adds/switches BSC testnet),
claim handle, mint + wrap test cUSDC, approve Pryva, encrypt amounts in the
browser, pay by handle, run payroll (max 10), claim escrow, reveal
payslips/balance/run total, grant income proof. No wallet = clearly labelled
demo mode. Addresses/RPC live in `web/src/config.js`. No private keys in the
frontend.

```bash
cd web
npm install --legacy-peer-deps
npm run dev        # local dev server
npm run build      # production build -> web/dist/
npm run preview    # preview the production build
```

Deploy notes (not deployed yet — Matthew approves the target first):
`web/dist/` is a static site, deployable to Vercel/Netlify/Railway/GitHub
Pages. The FHE WASM runtime works best with cross-origin isolation, so set
these response headers on the host if it allows:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

(`vite.config.js` already sets them for dev/preview.) Users need a browser
wallet (e.g. MetaMask) and free tBNB for gas from the BNB Chain faucet.
Encryption takes ~10–30s per payment (FHE key fetch + relayer proof); the
UI shows progress. Chain 97 has no KMSGeneration contract, so the SDK
verifies FHE keys against a Sepolia read RPC (see `web/src/fhe.js`).

Testnet only. No real funds.
