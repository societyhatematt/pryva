# Pryva contract spike report, 2026-12-19

> Status update, 2026-12-19: this report is the original research and
> feasibility record. Pryva has since been deployed and proven end to
> end on BSC testnet. Where this report conflicts with README.md, the
> README wins. In particular: PryvaPay is live at
> 0xeD5447432Fd0Ede5d7eB07A9ef5584C89f30aDac, the browser wallet flow
> has been run against the live site, gas is sponsored through the
> in-app tBNB faucet, and email sign up runs on Privy underneath.
> Income proof today is an exact lifetime snapshot shared with one
> chosen verifier, not a threshold proof. Sender addresses, handles
> and timing stay public.

BNB Privacy Hackathon, Zama track (Confidential Onchain Finance).
Matthew registered on HackQuest 2026-12-19. Submission deadline 2027-01-15.

## Verdict: feasible, real FHE, compiles today

Zama Protocol went live on BSC testnet 2026-12-15, explicitly for this
hackathon, and "confidential stablecoin payments and payroll" is a named
suggested direction. PryvaPay is written against the real fhEVM library
(`ZamaBscConfig`, `euint64`, `externalEuint64` + input proof, ACL grants)
and compiles clean. Not deployed yet: deployer wallet has 0 tBNB and the
official faucet needs a human claim (see Blockers).

## What Zama on BSC testnet actually supports (checked 2026-12-19)

- **Network:** BNB Smart Chain testnet, chain ID **97** (0x61), gas tBNB,
  explorer https://testnet.bscscan.com. Public RPC
  `https://bsc-testnet-dataseed.bnbchain.org` (also
  `https://data-seed-prebsc-1-s1.bnbchain.org:8545`). Verified live from this
  machine: chainId 97, block 149,380,369 at check time. Public RPC is slow;
  use a dedicated endpoint for the demo if it lags.
- **Faucet:** https://www.bnbchain.org/en/testnet-faucet, up to 0.3 tBNB/day.
  Sources checked say the receiving wallet may need 0.002 BNB on BSC mainnet
  and a CAPTCHA, so it cannot be claimed programmatically from here.
- **Solidity library:** `@fhevm/solidity` **0.14.9** (exists on npm but is not
  the `latest` tag, which is 0.13.4, pin 0.14.9 explicitly).
  `import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol"`,
  contract inherits `ZamaBscConfig` from `@fhevm/solidity/config/ZamaConfig.sol`
  (confirmed in the installed package; docs list `ZamaBscConfig` for BNB Chain
  + testnet).
- **Frontend SDK:** `@fhevm/sdk` **0.14.10**, BSC testnet preset, relayer
  `https://relayer.testnet.zama.org` (testnet group relayer per Zama docs).
  Browser-side input encryption + EIP-712 user decryption, no API key.
- **Confidential token:** ERC-7984. Zama shipped mocks on BSC testnet:
  - cUSDCMock `0xbD875FBC6048461f703691793049Da082CeF9e78` (confidential transfers)
  - USDCMock `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC` (wrap/unwrap underlying)
  - Confidential token registry `0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43`
  - No official cUSDT mock found on BSC testnet; cUSDT is the prize currency.
    Use cUSDCMock for settlement and say so honestly in the demo.
  - All three verified to have on-chain code via RPC on 2026-12-19.
- **Protocol contracts (BSC testnet, from Zama docs):**
  ACL `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36`,
  FHEVM executor/coprocessor `0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08`,
  input verifier `0xDd378841F0125656b97818d9d371e1027Df4c424`,
  KMS verifier `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB`,
  protocol config `0xC320dd3d4e15D8E4c20dff42fE09Aa936A88b3ED`.
  Handled for us by `ZamaBscConfig`; listed for the README/judges.
- **Privacy boundary (do not oversell):** amounts and balances encrypted;
  addresses, token contract and timing remain public. Selective disclosure
  via ACL is the auditor story.
- **Tooling:** Hardhat template + `@fhevm/hardhat-plugin-v3` 0.14.2 and
  Foundry template + `@fhevm/forge` exist. This spike compiles with solc-js
  directly (fewer moving parts); Hardhat 3.25 is what shipped competitors use.
- **Workshop:** Zama hands-on workshop 2026-12-22 11:00 CET, worth attending.

## Contract design (`contracts/PryvaPay.sol`)

Settlement is real: `confidentialTransferFrom` on cUSDCMock (sender first
calls `setOperator(pryvaPay, until)`), and the *actual transferred* encrypted
amount is what gets recorded, no plaintext amount anywhere, events carry
only ids, addresses, handle hash and memo hash.

- `registerHandle(handle)`, first-come claim (spike). Production needs proof
  of social-account control (signed claim code posted from the account).
- `payHandle(handle, externalEuint64, inputProof, memoHash)`, registered
  handle: funds go straight to receiver. Unregistered: escrow in contract
  under the handle hash until claimed. Payslip ACL: sender + receiver only.
- `runPayroll(handles[], amounts[], oneInputProof, memoHash)`, batch ≤10,
  encrypted run total decryptable by employer only.
- `claimPending()`, new registrant pulls escrowed funds, still encrypted.
- `grantPaymentDisclosure(id, auditor)`, reveal one payslip to one auditor;
  per-handle ACL means nothing else leaks.
- `grantIncomeProof(auditor)`, snapshot handle of lifetime earnings;
  future earnings stay private.
- `grantRunAudit(runId, auditor)`, auditor sees run total, not salaries.

Known design gaps to close next: handle-claim proof, refund/expiry for
never-claimed escrow, threshold income proof ("over $1,000" as ebool +
public decryption), tests with `@fhevm/forge` cleartext stack or Hardhat plugin.

## Compile result

`npm run compile`, **success, no warnings** after cleanup.
solc 0.8.27, optimizer 200, cancun. Bytecode 6,828 bytes, deployed 6,059 bytes
(well under the 24KB limit). Deps: `@fhevm/solidity` 0.14.9,
`@openzeppelin/confidential-contracts` 0.5.3 (IERC7984), ethers 6.
Note: `npm install` needs `--legacy-peer-deps` (peer conflict in the tree).

## Deployment readiness

- Fresh testnet-only deployer generated locally, key in gitignored
  `.deployer.json` (mode 600, never printed). Public address:
  `0xDde53F19af545CD2bBe4aBdbb2cfF59928a6e332`. Balance: **0 tBNB**.
- `scripts/deploy.mjs` ready; refuses to run with 0 balance.
- Nothing deployed, nothing spent, nothing pushed, nothing posted.

## Blockers

1. **tBNB for deployer**, Matthew claims faucet to the address above
   (or sends tBNB from a wallet that already has some). One claim (0.3)
   covers deploy + many test txs.
2. **cUSDCMock funding for demo wallets**, wrap USDCMock (faucet/mint path
   to confirm on the mock) so sender wallets hold confidential balance.
3. **Handle-claim proof** design decision (X post code vs signed link).
4. Frontend wiring: wallet connect (BSC testnet), `@fhevm/sdk` encrypt/decrypt,
   setOperator step in UX. Landing + demo pay page already exist as artifact.

## Next steps to 2027-01-15

- Dec 19–22: faucet tBNB, deploy PryvaPay, end-to-end testnet loop
  (register, wrap, setOperator, pay, decrypt as receiver, payroll batch).
  Attend Zama workshop Dec 22.
- Dec 23–31: wire pay page to contract + SDK; claim flow; payslip reveal;
  income-proof share; deploy public website; public GitHub repo.
- Jan 1–7: polish, tests, README/docs, honest security copy.
- Jan 8–12: 3-minute demo video, X thread draft (Matthew approves/posts).
- Jan 13–15: buffer, submit on HackQuest before Jan 15 23:59 UTC.
  Submission needs: functioning app on BSC testnet, codebase, live website,
  documentation, 3-min video, X thread.

## Sources (checked 2026-12-19)

- Zama Season 6 / BNB hackathon: https://www.zama.org/post/zama-developer-program-mainnet-season-6-build-confidential-finance-on-bnb-chain
- Zama multichain BNB launch: https://www.zama.org/post/zama-is-now-multichain-bringing-confidentiality-to-the-bnb-chain-ecosystem
- Zama docs, chains/addresses/relayer: https://docs.zama.org/protocol/solidity-guides/foundry/reference/chains-and-rpc
- BNB Chain wallet config (chain 97, RPC, explorer): https://docs.bnbchain.org/bnb-smart-chain/developers/wallet-configuration/
- Faucet terms summary: https://heliosdx.com/bnb-testnet-faucet
- Competitor stacks already live on chain 97 (proof the path works):
  https://github.com/kangpenyet3/sealedbid-bsc ,
  https://github.com/atahucu-ctrl/confidential-creator-payroll ,
  https://www.hackquest.io/projects/CipherOdds
- npm registry version checks for `@fhevm/solidity`, `@fhevm/sdk`,
  `@fhevm/hardhat-plugin-v3`, `@openzeppelin/confidential-contracts`.

## Update 2026-12-19 13:17 WAT
Matthew claimed 0.1 tBNB to deployer. PryvaPay deployed to BSC testnet:
0xeD5447432Fd0Ede5d7eB07A9ef5584C89f30aDac
Explorer: https://testnet.bscscan.com/address/0xeD5447432Fd0Ede5d7eB07A9ef5584C89f30aDac

## E2E test, 2026-12-19 (BSC testnet, real FHE) ✅ ALL CHECKS PASS

Script: `scripts/e2e.mjs` (`npm run e2e`), raw results in `e2e-results.json`.
PryvaPay `0xeD5447432Fd0Ede5d7eB07A9ef5584C89f30aDac`. Gas price 0.1 gwei.
Test wallets (keys in gitignored `.e2e-wallets.json`, mode 600): sender
`0x42458279f404091a863Eaa280550B317dD66c9B8`, receiver @mattdreams
`0xDf510cde7549c587342bA11C0ebbF478F89EE546`, designer/editor/dev/ghost funded
0.003 tBNB each, sender 0.01 (0.025 tBNB moved from deployer, mostly unspent
in test wallets). Deployer after: 0.07484 tBNB. Total gas burned in E2E run:
0.000521 tBNB (+0.0000126 funding-tx gas in the first aborted run).

Proven loop (amounts are test cUSDCMock, 6dp):
1. Handles registered: @mattdreams, @pryva-designer, @pryva-editor, @pryva-dev.
2. USDCMock has public `mint(address,uint256)`, minted 2,000, approved,
   wrapped to cUSDCMock (rate 1). Sender confidential balance decrypted >=2,000.
3. `setOperator(PryvaPay)` then `payHandle("mattdreams", enc(250))` paymentId 0.
   Receiver decrypted payslip = 250, confidential balance = 250,
   lifetimeEarned = 250. Outsider (designer) decrypt attempt rejected:
   "not authorized to decrypt handle".
4. Escrow: `payHandle("pryva-ghost", enc(75))` while unclaimed (paymentId 1,
   receiver = address(0)), ghost registered @pryva-ghost, `claimPending()`,
   ghost confidential balance decrypted = 75.
5. Payroll runId 1: `runPayroll` designer 300 / editor 200 / dev 450 in one
   tx, one input proof (paymentIds 2,3,4). Each employee decrypted only their
   own salary correctly; employer decrypted run total = 950; designer
   decrypting editor's payslip rejected as not authorized.

Key txs (https://testnet.bscscan.com/tx/<hash>):
- wrap: 0xfe74e770d208ebb76f89424d4aef0736d8c771a82edcdd2e9bec3913e2b4c6c5 (374,961 gas)
- payHandle 250: 0xc0b2ea53d314ecbf57c3559f601b9bf96c6016ca6113009b68651c74ac6eedb0 (841,188 gas)
- escrow pay 75: 0x0296ef9b0ebf65739d2a8919c823a835aa86b9c22cf3804495332f7727b0539d (768,169 gas)
- claimPending: 0xecadbd6f2b948fa697706b6e0c5712fba3e5622d00330631ea586266c45b5485 (496,987 gas)
- runPayroll x3: 0x009d7f3da645e1c31535b284aa291e880de849fc77f747c0bb7ab9f16d095013 (2,231,525 gas)
- Full list incl. funding/registration/mint/approve/setOperator: e2e-results.json
  (funding hashes from first run: sender 0xb9bf41e5…, receiver 0xaf3447a1…,
  designer 0xd4f96696…, editor 0x8a822f10…, dev 0x9fe6edda…, ghost 0x81fb8d85…)

SDK lessons (important for frontend):
- `@fhevm/sdk` 0.14.10 in Node: must call `setFhevmRuntimeConfig({})` before
  `initFhevmRuntime()`; `singleThread:true` hangs WASM encryption (>240s).
- Chain 97 has no KMSGeneration contract: client creation throws unless
  `options.keyVerification = { chain: sepolia, client: <Sepolia provider> }`
  is passed, FHE key/CRS are verified against Sepolia. Frontend needs a
  Sepolia read RPC too (publicnode worked).
- Encrypt flow: `encryptValues({values:[{type:"uint64",value}], contractAddress,
  userAddress})` -> `{encryptedValues, inputProof}`; ~10-30s incl. key fetch +
  relayer input-proof job (relayer.testnet.zama.org). One transient socket
  error auto-retried by SDK.
- Decrypt flow: `generateTransportKeyPair()` + `signLegacyDecryptionPermit({
  contractAddresses, startTimestamp, durationSeconds, signerAddress, signer,
  transportKeyPair})` + `decryptValue({encryptedValue, contractAddress,
  transportKeyPair, signedPermit})` -> `{value}`. Permit is per contract
  address: payslips decrypt under PryvaPay address, balances under cUSDCMock.
- Public RPC is slow between txs; use a dedicated BSC testnet RPC for demo.

Still open: handle-claim proof, escrow refund/expiry, threshold income proof,
frontend wiring (wallet connect + SDK as above), public site/repo, video/X.
