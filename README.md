# Pryva

[![CI](https://github.com/societyhatematt/pryva/actions/workflows/ci.yml/badge.svg)](https://github.com/societyhatematt/pryva/actions/workflows/ci.yml)


**Pay @anyone. Nobody else sees amounts.**

Live: https://pryva.xyz

X article: https://x.com/usepryva/status/2136419578087383438

Pitch video: https://x.com/usepryva/status/2136445852860260474

X teaser: https://x.com/mattdreams/status/2136430868587831804


## Look

![Pryva logo: lavender ribbon P and Pryva wordmark](assets/pryva-logo.jpg)

Private payments by @handle and team payroll with the amounts encrypted
onchain. Pryva runs on BNB Smart Chain testnet with Zama Protocol FHE
(fully homomorphic encryption) and an ERC-7984 confidential token. The
sender types a handle and an amount; the amount is encrypted in the
browser before it is sent. Only the sender, the receiver and an auditor
they explicitly grant can reveal a payslip. Employees get private
payslips. Employers keep an encrypted payroll
total they can disclose to an auditor without exposing individual
salaries.

This is a testnet build for the BNB Privacy Hackathon, Zama track
(Confidential Onchain Finance). It is not audited and holds no real
funds. Amounts and balances are encrypted; addresses, handles and timing
stay public. Pryva does not claim anonymity.

The current look is a pale lavender and mauve design with soft
black-violet text and pill buttons. The ribbon P logo shape is unchanged
and recolored for the new palette. The landing page uses a
floating Products, About and Contact pill, a separate Launch app button,
a word-by-word hero reveal, a scroll-lit statement and a user-controlled
Public chain or With Pryva toggle. The app keeps one job per tab:
Setup, Pay, Payroll, History and Proof.

## Try it as a judge

1. Open https://pryva.xyz/#/pay
2. Sign up with email or Google (Privy is underneath, it creates your
   wallet) or connect MetaMask. Gas is sponsored: a new wallet with no
   tBNB automatically claims 0.005 tBNB from the in-app faucet.
3. You land on the Setup tab. Claim a handle.
4. Mint and wrap test USDC, then approve Pryva as operator. Setup
   complete moves you to the Pay tab.
5. Pay a handle, for example `@0xwale`. The amount is encrypted in
   your browser. Open the transaction on BscScan and confirm no amount
   is visible.
6. Reveal the payslip as the receiver, then try revealing someone
   else's payment ID. It refuses.
7. Run payroll for two or three handles in one transaction and reveal
   only your own salary and the employer run total.
8. Open the Proof tab. Share one payslip or the run total with an
   auditor address, or create a threshold income proof and reveal it
   as the auditor. Only true or false shows.
9. Open the History tab. Transactions are grouped by date like a
   wallet. Tap a row for details, copy the hash, or open BscScan.
   History backfills from onchain Pryva events on connect, so it
   survives a new browser.

The app uses a Markets-style shell: a left icon rail for **Setup**,
**Pay**, **Payroll**, **History** and **Proof**, a Ctrl K search topbar,
and a bottom tab bar on mobile. Pay opens with a sealed-balance readiness
card beside the real pay form. Wallet, confidential balance and the
sponsored gas faucet is a Faucet button pinned at the bottom of the
side rail above Docs, opening the claim panel.

## Screenshots

![Pryva landing page in the lavender redesign](docs/screenshots/landing.png)

![Public chain and With Pryva toggle with a sealed amount](docs/screenshots/toggle.png)

![Pryva products and use case cards](docs/screenshots/products.png)

![Pryva Markets-style app shell with icon rail, search topbar and sealed pay form](docs/screenshots/pay-page.png)

![Threshold income proof in the Pryva app](docs/screenshots/auditor-threshold.png)

<img src="docs/screenshots/mobile-landing.png" alt="Pryva landing page on mobile" width="360" />

## Live on BSC testnet

Deployed on 19 December 2026 on BNB Smart Chain testnet, chain ID 97,
from deployer `0xDde53F19af545CD2bBe4aBdbb2cfF59928a6e332`.

| What | Address |
| --- | --- |
| PryvaPay v2 (live) | [`0xa0D88c87CddFA9f6C631196E1f065F274a750Fba`](https://testnet.bscscan.com/address/0xa0D88c87CddFA9f6C631196E1f065F274a750Fba) |
| PryvaPay v1 (superseded) | [`0xeD5447432Fd0Ede5d7eB07A9ef5584C89f30aDac`](https://testnet.bscscan.com/address/0xeD5447432Fd0Ede5d7eB07A9ef5584C89f30aDac) |
| cUSDCMock (ERC-7984 settlement token) | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) |
| USDCMock (wrap underlying) | [`0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`](https://testnet.bscscan.com/address/0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC) |
| Deployer | [`0xDde53F19af545CD2bBe4aBdbb2cfF59928a6e332`](https://testnet.bscscan.com/address/0xDde53F19af545CD2bBe4aBdbb2cfF59928a6e332) |

PryvaPay v2 source is verified on Sourcify with an exact creation and
runtime match (solc 0.8.28, pinned in `package.json`):
https://sourcify.dev/server/v2/contract/97/0xa0D88c87CddFA9f6C631196E1f065F274a750Fba

cUSDCMock and USDCMock are Zama's official mocks on BSC testnet. There
is no official cUSDT mock on BSC testnet, so settlement uses cUSDCMock
and the demo says so. The FHE relayer is
`https://relayer.testnet.zama.org`.

## Live demo transactions

Broadcast on 19 December 2026 on BSC testnet by `scripts/e2e-v2.mjs`
against PryvaPay v2. Every check passed. Amounts are test cUSDCMock
(6 decimals). The full list is in `e2e-results-v2.json`. The v1 demo
transactions remain in `e2e-results.json`.

| Step | Result | Transaction |
| --- | --- | --- |
| Pay receiver 250, sealed | Receiver decrypted payslip and gross inflows through Pryva: 250 each. An outsider decrypt was rejected. | [`0x74a133dc43bb313eef324e4f3099cd3ac9b1f142502e38f8b9c150cc578a4a98`](https://testnet.bscscan.com/tx/0x74a133dc43bb313eef324e4f3099cd3ac9b1f142502e38f8b9c150cc578a4a98) |
| Pay unclaimed handle 75, sealed, then claim | Escrowed under the handle hash. After registering and claiming, the receiver decrypted the balance increase and the original escrowed payslip: 75. | [`0x892cb6ee792ca4bb37dd67a5075cbc71641e9c3111f36179787fd52f8ce35d1b`](https://testnet.bscscan.com/tx/0x892cb6ee792ca4bb37dd67a5075cbc71641e9c3111f36179787fd52f8ce35d1b) |
| Payroll: designer 300, editor 200, dev 450 | One transaction, one input proof. Each employee decrypted only their own salary. Employer decrypted run total 950. Coworker decrypt rejected. | [`0x9785d655a1cbcfd627846662c55370ad853d84c66e6e17f0f42d7fd2db9f8000`](https://testnet.bscscan.com/tx/0x9785d655a1cbcfd627846662c55370ad853d84c66e6e17f0f42d7fd2db9f8000) |
| Auditor disclosure | Auditor decrypted the one disclosed payslip, 250, and the payroll run total, 950. The same auditor could not decrypt an individual salary. | [`0x086ef92203b81d1ac98bdcc16867c36a50e5cce50e7128270cb3b9e0d10ec3d4`](https://testnet.bscscan.com/tx/0x086ef92203b81d1ac98bdcc16867c36a50e5cce50e7128270cb3b9e0d10ec3d4) |
| Threshold proof, at least 200 | Receiver gross inflows through Pryva were 250. Auditor decrypted the encrypted comparison result: true. Exact total hidden. | [`0xb1466dcf0db89d30d23f4a554f21594dca59e4f511b946d3d3786c8781146777`](https://testnet.bscscan.com/tx/0xb1466dcf0db89d30d23f4a554f21594dca59e4f511b946d3d3786c8781146777) |
| Threshold proof, at least 300 | Auditor decrypted false. An outsider decrypt of the threshold proof was rejected. | [`0xe901444aee581af07a51dc01e4340fdb68318e442749fd9f080a112875d90477`](https://testnet.bscscan.com/tx/0xe901444aee581af07a51dc01e4340fdb68318e442749fd9f080a112875d90477) |
| Escrow refund guard | A payment to an unclaimed handle cannot be refunded before 30 days. The guard check passed onchain. | [`0x6b2f344cdd9e82d03c1d60f5a60c2e50bc4a68bd1a09cc5382516ca17a16e479`](https://testnet.bscscan.com/tx/0x6b2f344cdd9e82d03c1d60f5a60c2e50bc4a68bd1a09cc5382516ca17a16e479) |

Total gas burned across the v2 end-to-end run: 0.0006688122 tBNB.

## Quickstart

Node.js is required. Install with `--legacy-peer-deps`; the dependency
tree has a peer conflict without it.

```bash
npm install --legacy-peer-deps
npm run compile
```

That compiles `contracts/PryvaPay.sol` with solc 0.8.28. It does not call
a chain and does not spend anything.

For the website:

```bash
cd web
npm install --legacy-peer-deps
npm run dev
```

Open the printed URL. `/` is the landing page. **Start paying privately**
opens the pay page at `#/pay`. Without a connected wallet the pay page
is a labelled demo. Connecting a wallet adds or switches to BSC testnet
(chain 97); sending a payment from there spends testnet tBNB for gas.

## What a judge runs

From a checkout:

1. `npm install --legacy-peer-deps && npm run compile`. Confirm the
   contract compiles clean. No chain call, no spend.

2. Open the PryvaPay address on
   [BscScan testnet](https://testnet.bscscan.com/address/0xa0D88c87CddFA9f6C631196E1f065F274a750Fba).
   Confirm the contract exists on chain 97. Read-only, no spend.

3. Open the four demo transactions in the table above. Confirm each
   succeeded and that no event or input exposes a plaintext amount.
   Read-only, no spend.

4. `cd web && npm install --legacy-peer-deps && npm run dev`, then open
   the printed URL. Confirm the hero reads **Pay @anyone. Nobody else sees
   amounts.** and that the landing page explains the product, how it
   works, teams, income proof, security and pricing. No wallet needed,
   no spend.

5. Click **Start paying privately**. Confirm it opens a separate pay
   page, not a scroll on the landing page, and that without a wallet it
   is clearly labelled demo mode. No spend.

6. Confirm `web/src/config.js` points at the live addresses in the table
   above: PryvaPay v2 `0xa0D88c87CddFA9f6C631196E1f065F274a750Fba`,
   cUSDCMock `0xbD875FBC6048461f703691793049Da082CeF9e78`, USDCMock
   `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`, chain 97. No spend.

7. Read `e2e-results-v2.json`. Confirm every check is `"ok": true`,
   including the rejected decrypts: an outsider cannot decrypt a
   payslip or a threshold proof, an employee cannot decrypt a
   coworker's salary, and an auditor with the run total cannot
   decrypt an individual salary. No
   spend.

8. Optional, spends testnet tBNB: connect a browser wallet holding
   tBNB, claim a handle, mint and wrap test USDC, approve Pryva as
   operator, then pay a handle. Encryption takes roughly 10–30 seconds
   (FHE key fetch plus relayer input proof); the UI shows progress. The
   receiver reveals the amount from the same pay page.

9. Optional, spends testnet tBNB: `npm run e2e:v2` re-runs the full v2 loop
   against the live contract with fresh test wallets. It needs a funded
   local deployer wallet, which is not in this repo.

Steps 1–7 do not sign a transaction or spend tBNB.

## The problem

Stablecoin payments are public by default. A salary, a creator payout, a
freelancer invoice or a tip shows its amount and both addresses to
anyone who looks. Coworkers can compare pay. Competitors can read a
team's payroll. Scammers can rank targets by balance. The usual fix,
asking for a wallet address over chat, also leaks the link between a
person's handle and their money.

Privacy alone does not fix this; the payment has to stay as easy as
typing a handle. Pryva keeps the handle and seals the amount.

## What Pryva does

`contracts/PryvaPay.sol` inherits `ZamaBscConfig` from
`@fhevm/solidity` 0.14.9 (pinned; npm `latest` is older). Amounts are
`euint64` ciphertext handles. Settlement is real:
`confidentialTransferFrom` on cUSDCMock moves the encrypted amount, and
the actual transferred amount is what gets recorded as the payslip.
Events carry only IDs, addresses, a handle hash and a memo hash, never
an amount.

- `registerHandle(handle)`, claim a handle for your address.
- `payHandle(handle, encryptedAmount, inputProof, memoHash)`, pay a
  handle. Registered handles are paid directly. Unregistered handles
  escrow in the contract until claimed. The payslip is decryptable by
  sender and receiver only.
- `runPayroll(handles[], encryptedAmounts[], inputProof, memoHash)` ,
  batch payroll for up to 10 people in one transaction with one input
  proof. The encrypted run total is decryptable by the employer only.
- `claimPending()`, after registering, pull payments that were escrowed
  to your handle. They stay encrypted, and the receiver is granted
  decrypt rights on each escrowed payslip.
- `refundEscrow(paymentId)`, the sender reclaims one escrowed payment
  if the handle is still unclaimed after 30 days. The amount returns
  encrypted to the sender confidential balance.
- `grantPaymentDisclosure(id, auditor)`, reveal one payslip to one
  auditor. Nothing else leaks.
- `proveIncomeAtLeast(threshold, auditor)`, encrypted comparison
  `FHE.ge(lifetimeEarned, threshold)` stored as an `ebool`, where
  `lifetimeEarned` is gross inflows through Pryva, not all income. Only the
  earner and the chosen auditor can decrypt it, so the auditor learns
  true or false and never the exact total. It is a snapshot.
- `grantIncomeProof(auditor)`, optionally disclose an exact snapshot
  of gross inflows through Pryva to one address. Future inflows stay
  private.
- `grantRunAudit(runId, auditor)`, an auditor sees the payroll run
  total, not individual salaries.

Senders first call `setOperator(pryvaPay, until)` on cUSDCMock so PryvaPay
can move their confidential balance. The pay page walks through mint,
wrap and approval in order.

## Architecture

```mermaid
flowchart TB
    Sender["Sender browser<br/>@fhevm/sdk encrypts amount"] --> Relayer["Zama relayer<br/>relayer.testnet.zama.org"]
    Relayer -->|input proof| Sender
    Sender -->|payHandle / runPayroll| Pryva["PryvaPay<br/>BSC testnet, chain 97"]
    Pryva -->|confidentialTransferFrom| Token["cUSDCMock<br/>ERC-7984"]
    Token --> Receiver["Receiver confidential balance"]
    Pryva -->|escrow if handle unclaimed| Escrow["Escrow under handle hash"]
    Escrow -->|claimPending| Receiver
    Receiver -->|EIP-712 permit + user decryption| Reveal["Receiver reveals own amount"]
    Pryva -->|ACL grants| Auditor["Auditor sees one payslip,<br/>threshold result, or run total"]
```

| Piece | What it does | Where |
| --- | --- | --- |
| PryvaPay contract | Handle registry, sealed payments, escrow, batch payroll, selective disclosure | `contracts/PryvaPay.sol` |
| Confidential token | ERC-7984 cUSDCMock settlement; USDCMock wraps into it 1:1 | Zama mocks on BSC testnet |
| FHE encryption | Browser-side input encryption and EIP-712 user decryption, `@fhevm/sdk` 0.14.10 | `web/src/fhe.js` |
| Landing page | Lavender redesign; Products, About and Contact pill, scroll-lit statement, Public chain or With Pryva toggle, sealed payroll card | `web/index.html`, `web/src/main.js` |
| Pay page | Setup, Pay, Payroll, History and Proof tabs; wallet, faucet, claim handle, mint/wrap, approve, pay, payroll, reveal | `web/src/app.js` |
| Config | Contract, token and RPC addresses in one file | `web/src/config.js` |
| End-to-end proof | Full FHE loop against live v2, all checks recorded | `scripts/e2e-v2.mjs`, `e2e-results-v2.json` |
| Unit tests and CI | ABI surface, handle validation, faucet rate limits, compile and web build | `test/pryva.test.mjs`, `.github/workflows/ci.yml` |
| Compile / deploy | solc compile; deploy script refuses to run unfunded | `scripts/compile.mjs`, `scripts/deploy.mjs` |

Two SDK details worth knowing. Chain 97 has no KMSGeneration contract,
so the SDK verifies FHE keys against a Sepolia read RPC (the
`keyVerification` workaround in `web/src/fhe.js`). Decrypt permits are
per contract: payslips decrypt under the PryvaPay address, balances
under cUSDCMock. Encryption takes roughly 10–30 seconds per payment
because of the key fetch and the relayer input-proof job.

## Use cases

- **Team payroll.** A remote team is paid in one batch. Salaries are
  sealed from coworkers, competitors and the public. Each employee
  reveals only their own payslip. The employer keeps the run total for
  records and can grant an auditor access to it.
- **Paying a person by handle.** Tips, invoices, creator payments and
  contributor payouts without asking for a wallet address, and without
  publishing the amount. Paying someone who has not joined yet escrows
  the funds until they claim their handle.
- **Threshold income proof.** A receiver proves gross inflows through
  Pryva are at least a threshold to a landlord or lender. The
  comparison runs on ciphertext and the verifier decrypts only true or
  false.
- **Selective audit.** One payslip, one threshold result or one payroll
  total can be revealed to one auditor. Public-ledger privacy does not
  mean no records.

## What stays encrypted, and who can decrypt it

| Data | Encrypted? | Who can decrypt |
| --- | --- | --- |
| Payment/payroll amounts, payslips, balances, run totals | Yes, FHE ciphertext | Sender, receiver, employer for run total, auditor only if explicitly granted |
| Threshold income result | Yes, encrypted true/false | Earner and chosen auditor only |
| Addresses, handles, timing, token, gas | No, public | Anyone |

## Security boundary

Encrypted: payment amounts, payslips, confidential balances, payroll
salaries and run totals. Decryption is controlled by Zama ACL grants;
the demo transactions show an outsider and a coworker both rejected.

Not hidden: sender and receiver addresses, handles, the token contract,
transaction timing and gas. Anyone can see that a payment happened and
between which addresses. They cannot see how much.

Keys stay with users. The frontend holds no private keys; signing
happens in the user's wallet. Decryption permits are signed by the
receiver and scoped per contract.

This is unaudited testnet code settling in a mock token. Do not use it
with real funds.

## Running it yourself

Contracts and proof:

```bash
npm install --legacy-peer-deps
npm run compile
npm run deploy:bsc-testnet   # needs tBNB in a local deployer wallet
npm test                     # unit tests, no chain spend
npm run e2e:v2               # full v2 FHE loop; spends testnet tBNB
```

The deployer and test wallet keys used for the demo are local files,
gitignored, and not in this repo. To deploy your own copy, create your
own testnet wallet, fund it with tBNB from the
[BNB Chain faucet](https://www.bnbchain.org/en/testnet-faucet), and point
the scripts at it.

Website:

```bash
cd web
npm install --legacy-peer-deps
npm run dev        # local dev server
npm run build      # production build -> web/dist/
npm run preview    # preview the production build
```

Production runs `web/server.mjs`, a small Node server that serves
`web/dist/`, sets the cross-origin isolation headers below, and runs
the in-app tBNB faucet at `/api/faucet`. Start it with `npm start`
in `web/` after building. It reads the dispenser key from the
`FAUCET_PRIVATE_KEY` environment variable only. The key is not in
this repo.

## Gas is sponsored

We sponsor gas for testers and judges. You do not need to visit an
external faucet or hold any tBNB before trying Pryva. The in-app
faucet button at the bottom of the app side rail opens a claim panel
that sends testnet gas straight to your wallet, funded from
our own claimed tBNB. One claim covers roughly 50 Pryva transactions,
enough to claim a handle, mint and wrap test USDC, pay, run payroll,
and reveal payslips.

## In-app tBNB faucet

Judges and testers with empty wallets can claim gas inside the app.
First-time email signups open this panel automatically as a signup step
(claim gas, then mint and wrap test cUSDC) before claiming a handle;
returning users are not interrupted. Otherwise press the **Faucet**
button pinned at the bottom of the app side rail
above Docs, paste a wallet address (or connect first) and press
**Claim 0.005 tBNB**. The server sends 0.005 tBNB on BSC testnet
from the dispenser wallet
[`0x59AB82282cc8F6af4CB9dD597a04c33Aa718Dcff`](https://testnet.bscscan.com/address/0x59AB82282cc8F6af4CB9dD597a04c33Aa718Dcff).
Limits: once per address per 24 hours, 20 claims per IP per 24 hours
and 200 claims globally per 24 hours.
Rate limits are in memory and reset on server restart, and the
dispenser holds a small testnet-only balance, so the worst case is
the faucet runs dry. Testnet only, tBNB has no value. When it is
empty, use the [BNB Chain faucet](https://www.bnbchain.org/en/testnet-faucet).

Do not set a Cross-Origin-Embedder-Policy header. Privy's embedded
wallet iframe (auth.privy.io) sends no CORP or COEP of its own, so
COEP require-corp or credentialless blocks it and email wallet
creation fails with "Failed to connect to your wallet". The FHE WASM
runtime degrades to single-threaded without cross-origin isolation,
which works. The only isolation header Pryva sets is:

```
Cross-Origin-Opener-Policy: same-origin-allow-popups
```

`vite.config.js` sets it for dev and preview, `web/server.mjs` sets
it in production. Allow-popups keeps the Google OAuth popup working.

Cache headers matter after a deploy. `index.html` is served with
`no-store` because it names the hashed JavaScript chunks. Hashed files
under `/assets/` are immutable for a year, unhashed public files
revalidate, and a missing asset returns 404 instead of the HTML
fallback. If a browser still holds a stale index and a dynamic import
fails, `web/src/chunk-retry.js` reloads once per stage with a session
guard. This fixed stale chunks breaking Privy email signup after the
redesign deploy.

## Speed notes

Time to sign popup is the metric that matters. The app prewarms the
FHE client, WASM and keys on pay page load and on connect, presets
gas limits per known call, and fetches nonce and fees from the fast
read RPC in parallel with encryption, so tapping Pay goes encrypt,
then straight to the wallet sign popup with no estimateGas, nonce or
fee roundtrips through the wallet provider first. Receipt polling is
700ms instead of the ethers default 4s. Setup signs mint, approve and
wrap back to back with explicit nonces and waits once at the end.
Reads fall back across three public BSC testnet endpoints, first
answer wins. History backfill uses publicnode, the only tested
endpoint that serves eth_getLogs.

What remains slow is FHE itself: single-threaded WASM encryption
plus the Zama relayer input-proof job runs roughly 10 to 30 seconds
in a desktop browser and can approach a minute on a phone. A
COEP-isolated iframe cannot restore multithreading, cross-origin
isolation is a top-level page property and a subframe cannot be
isolated inside a non-isolated parent, and COEP on the parent breaks
Privy email signup. Prewarm removes init and key fetch from the tap,
the encrypt and relayer wait is the floor until Zama ships a faster
path. Gas is sponsored through the in-app faucet above.

## Email sign up, Privy underneath

Privy is underneath Pryva. Users just sign up with email or Google.
Under the hood, Privy creates an embedded wallet for them on BSC
testnet, so people can join without MetaMask or a seed phrase. The
in-app faucet then automatically sends 0.005 tBNB if the new wallet
has no gas, so sign up to first private payment needs no external
wallet and no external faucet. MetaMask connect stays available as
a secondary option for people who already have a wallet. Privy is
free up to 499 monthly active users, which covers the hackathon
and early launch. This is live on the production site.

The code is behind the `VITE_PRIVY_APP_ID` build variable. When it
is empty, email sign up is off and the pay page works exactly as
before with direct MetaMask connect. The App ID is public and safe
to put in the frontend bundle. Never put a Privy app secret in the
frontend or this repo.

## Analytics, privacy friendly

Pryva uses Umami for visitor analytics. No cookies, no cross-site
tracking, and Do Not Track is respected. Events are coarse product
steps only. We never send amounts, wallet addresses, handles or
emails to analytics.

Events: `landing_start_click`, `signup_open`, `wallet_connected`
(method only, privy or metamask), `handle_claimed`,
`setup_complete`, `payment_sent`, `payroll_sent`,
`payslip_revealed`, `proof_created`, `faucet_claimed`. Pageviews
use clean paths like `/` and `/pay?tab=payroll`.

The code is behind the `VITE_UMAMI_WEBSITE_ID` build variable.
When it is empty, no analytics script loads and the site is
unchanged. The Website ID is public and safe in the frontend
bundle.

This is live on the production site through Umami Cloud, EU
region, on the free Hobby plan (100k events per month). For your
own deployment, create an Umami account, add your website, set
`VITE_UMAMI_WEBSITE_ID` to its Website ID, then redeploy. Vite
bakes the variable in at build time.

## Project layout

```
contracts/PryvaPay.sol   Handle registry, sealed payments, payroll, disclosure
scripts/compile.mjs      Compile with solc 0.8.28
scripts/deploy.mjs       Deploy to BSC testnet (chain 97)
scripts/e2e-v2.mjs       End-to-end FHE proof against live v2
scripts/verify-sourcify.mjs  Sourcify source verification
e2e-results-v2.json      Recorded v2 transactions and checks
test/pryva.test.mjs      Unit tests, no chain spend
.github/workflows/ci.yml Compile, test and web build on push
SPIKE-REPORT.md          Research notes, SDK lessons, deployment record
web/index.html           Landing page
web/src/main.js          Landing motion and interactions
web/src/app.js           Pay page: wallet, pay, payroll, claim, reveal
web/src/privy.jsx        Privy email sign up island, lazy loaded
web/src/chunk-retry.js   One guarded reload for stale deploy chunks
web/src/analytics.js     Umami analytics, off unless configured
web/src/fhe.js           @fhevm/sdk encryption and decryption wrapper
web/src/config.js        Addresses and RPC in one place
web/src/abi.js           Contract ABIs
assets/pryva-logo.jpg    Recolored ribbon P logo lockup
assets/pryva-mark.png    Recolored ribbon P mark
docs/screenshots/        README screenshots
LICENSE                  MIT
```

## Known Limitations & Road to Mainnet (v3)

- **Handle claims are first-come.** `registerHandle` does not yet prove
  control of the matching social account. A signed claim code posted
  from the account is the planned fix. Until then, a handle in Pryva is
  a name someone claimed, not a verified identity.
- **Escrow refund is time locked.** A sender can reclaim an unclaimed
  escrow payment only after 30 days, and only while the handle is
  still unclaimed. The refund path is guarded in e2e before expiry; a
  full 30 day wait has not been run on testnet.
- **Threshold proofs are auditor decrypted, not public.** The `ebool`
  result is decryptable only by the earner and the chosen auditor.
  Anyone else, including another verifier, needs their own proof.
  The threshold value itself is public by design.
- **Mock settlement token.** Settlement uses Zama's cUSDCMock because no
  official cUSDT mock exists on BSC testnet. Amounts are test tokens
  with no value.
- **Browser and Privy click-throughs done.** The
  full wallet flow was run in headless Chromium against the live site
  on 2026-12-19: connect, claim handle, mint and wrap, set operator,
  pay `@mattdreams` 10 sealed
  ([`0xbcab6592a7e93f31db2fa2dbdbaf03b592773990ee531380fc56c3a0c842ac99`](https://testnet.bscscan.com/tx/0xbcab6592a7e93f31db2fa2dbdbaf03b592773990ee531380fc56c3a0c842ac99)),
  reveal payslip as 10.0 cUSDC test, reveal balance, zero console
  errors. Email sign up through Privy is confirmed end to end on
  2026-12-19: sign up, embedded wallet created, gas sponsored, mint
  2,000 test USDC, wrap, approve Pryva, pay `@mattdreams` 500 sealed
  and confirmed onchain.
- **Slow public RPC and slow encryption.** The public BSC testnet RPC
  lags between transactions, and each encryption takes roughly 10–30
  seconds. Both are survivable in a demo and neither is hidden in the
  UI.
- **Unaudited, testnet only.** No audit, no mainnet deployment, no real
  funds. Addresses, handles and timing remain public by design.

- **ERC-7984 silent-zero semantics.** Insufficient confidential balance
  settles an encrypted 0 rather than reverting, standard FHE behavior
  to avoid leaking balance bounds. The UI warns where it can.
- **Aggregate and threshold leaks.** A single-employee payroll exposes
  that salary via the run total to whoever can decrypt the total, and
  repeated threshold proofs could narrow a range.
- **Approval and permit scope.** Operator approval covers the
  confidential balance for 7 days. Decryption permits last 7 days.
- **Income proof scope.** Threshold proofs cover gross inflows through
  Pryva. Self or alt-wallet inflows are not excluded on v2.
- **Road to mainnet (v3 contract).** Self-payment exclusion on earned
  credit, onchain handle normalization and empty-handle guard,
  registered-but-unclaimed escrow refund path, paginated claimPending,
  income proof snapshot IDs, signed social-proof handle verification.
