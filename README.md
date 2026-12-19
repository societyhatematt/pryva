# Pryva

**Pay @anyone. Nobody sees amounts.**

Live: https://pryva-production.up.railway.app

## Look

![Pryva logo: lime ribbon P and Pryva wordmark](assets/pryva-logo.jpg)

Private payments by @handle and team payroll with the amounts encrypted
onchain. Pryva runs on BNB Smart Chain testnet with Zama Protocol FHE
(fully homomorphic encryption) and an ERC-7984 confidential token. The
sender types a handle and an amount; the amount is encrypted in the
browser before it is sent. Only the receiver can reveal what they were
paid. Employees get private payslips. Employers keep an encrypted payroll
total they can disclose to an auditor without exposing individual
salaries.

This is a testnet build for the BNB Privacy Hackathon, Zama track
(Confidential Onchain Finance). It is not audited and holds no real
funds. Amounts and balances are encrypted; addresses, handles and timing
stay public. Pryva does not claim anonymity.

The website in `web/` is a Vite app. The landing page explains the
product. **Start paying privately** opens a separate pay page (`#/pay`)
wired to the live contract. Without a wallet, the pay page runs in a
clearly labelled demo mode and sends nothing.

## Try it as a judge

1. Open https://pryva-production.up.railway.app/#/pay
2. Sign up with email or Google (Privy is underneath, it creates your
   wallet) or connect MetaMask. Gas is sponsored: a new wallet with no
   tBNB automatically claims 0.005 tBNB from the in-app faucet.
3. Claim a handle.
4. Mint and wrap test USDC, then approve Pryva as operator.
5. Pay a handle, for example `@mattdreams`. The amount is encrypted in
   your browser. Open the transaction on BscScan and confirm no amount
   is visible.
6. Reveal the payslip as the receiver, then try revealing someone
   else's payment ID. It refuses.
7. Run payroll for two or three handles in one transaction and reveal
   only your own salary and the employer run total.

## Screenshots

![Pryva landing page](docs/screenshots/landing.png)

![Pryva pay page](docs/screenshots/pay-page.png)

![Receiver reveals a payslip amount of 10.0 cUSDC test](docs/screenshots/payslip-revealed.png)

<img src="docs/screenshots/mobile-landing.png" alt="Pryva landing page on mobile" width="360" />

## Live on BSC testnet

Deployed on 19 December 2026 on BNB Smart Chain testnet, chain ID 97,
from deployer `0xDde53F19af545CD2bBe4aBdbb2cfF59928a6e332`.

| What | Address |
| --- | --- |
| PryvaPay | [`0xeD5447432Fd0Ede5d7eB07A9ef5584C89f30aDac`](https://testnet.bscscan.com/address/0xeD5447432Fd0Ede5d7eB07A9ef5584C89f30aDac) |
| cUSDCMock (ERC-7984 settlement token) | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) |
| USDCMock (wrap underlying) | [`0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`](https://testnet.bscscan.com/address/0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC) |
| Deployer | [`0xDde53F19af545CD2bBe4aBdbb2cfF59928a6e332`](https://testnet.bscscan.com/address/0xDde53F19af545CD2bBe4aBdbb2cfF59928a6e332) |

PryvaPay source is verified on Sourcify (creation and runtime match,
solc 0.8.27): https://sourcify.dev/server/v2/contract/97/0xeD5447432Fd0Ede5d7eB07A9ef5584C89f30aDac

cUSDCMock and USDCMock are Zama's official mocks on BSC testnet. There
is no official cUSDT mock on BSC testnet, so settlement uses cUSDCMock
and the demo says so. The FHE relayer is
`https://relayer.testnet.zama.org`.

## Live demo transactions

Broadcast on 19 December 2026 on BSC testnet by `scripts/e2e.mjs`. Every
check passed. Amounts below are test cUSDCMock (6 decimals). The full
list, including registration, mint, wrap and approval transactions, is in
`e2e-results.json`.

| Step | Result | Transaction |
| --- | --- | --- |
| Pay `@mattdreams` 250, sealed | Receiver decrypted payslip, balance and lifetime earnings: 250 each. An outsider's decrypt was rejected as not authorized. | [`0xc0b2ea53d314ecbf57c3559f601b9bf96c6016ca6113009b68651c74ac6eedb0`](https://testnet.bscscan.com/tx/0xc0b2ea53d314ecbf57c3559f601b9bf96c6016ca6113009b68651c74ac6eedb0) |
| Pay unclaimed `@pryva-ghost` 75, sealed | Funds escrowed in PryvaPay under the handle hash. | [`0x0296ef9b0ebf65739d2a8919c823a835aa86b9c22cf3804495332f7727b0539d`](https://testnet.bscscan.com/tx/0x0296ef9b0ebf65739d2a8919c823a835aa86b9c22cf3804495332f7727b0539d) |
| `@pryva-ghost` registers and claims | `claimPending()` paid out the escrow; balance decrypted to 75. | [`0xecadbd6f2b948fa697706b6e0c5712fba3e5622d00330631ea586266c45b5485`](https://testnet.bscscan.com/tx/0xecadbd6f2b948fa697706b6e0c5712fba3e5622d00330631ea586266c45b5485) |
| Payroll: designer 300, editor 200, dev 450 | One transaction, one input proof. Each employee decrypted only their own salary. The employer decrypted the run total: 950. A coworker decrypting another salary was rejected. | [`0x009d7f3da645e1c31535b284aa291e880de849fc77f747c0bb7ab9f16d095013`](https://testnet.bscscan.com/tx/0x009d7f3da645e1c31535b284aa291e880de849fc77f747c0bb7ab9f16d095013) |
| Browser wallet payment to `@mattdreams`, 10 sealed | Paid from the live pay page in headless Chromium with an injected EIP-1193 wallet on 2026-12-19. Receiver revealed the payslip as 10.0 cUSDC test and revealed the confidential balance. Zero console errors. | [`0xbcab6592a7e93f31db2fa2dbdbaf03b592773990ee531380fc56c3a0c842ac99`](https://testnet.bscscan.com/tx/0xbcab6592a7e93f31db2fa2dbdbaf03b592773990ee531380fc56c3a0c842ac99) |

Total gas burned across the end-to-end run: 0.000521 tBNB.

## Quickstart

Node.js is required. Install with `--legacy-peer-deps`; the dependency
tree has a peer conflict without it.

```bash
npm install --legacy-peer-deps
npm run compile
```

That compiles `contracts/PryvaPay.sol` with solc 0.8.27. It does not call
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
   [BscScan testnet](https://testnet.bscscan.com/address/0xeD5447432Fd0Ede5d7eB07A9ef5584C89f30aDac).
   Confirm the contract exists on chain 97. Read-only, no spend.

3. Open the four demo transactions in the table above. Confirm each
   succeeded and that no event or input exposes a plaintext amount.
   Read-only, no spend.

4. `cd web && npm install --legacy-peer-deps && npm run dev`, then open
   the printed URL. Confirm the hero reads **Pay @anyone. Nobody sees
   amounts.** and that the landing page explains the product, how it
   works, teams, income proof, security and pricing. No wallet needed,
   no spend.

5. Click **Start paying privately**. Confirm it opens a separate pay
   page, not a scroll on the landing page, and that without a wallet it
   is clearly labelled demo mode. No spend.

6. Confirm `web/src/config.js` points at the live addresses in the table
   above: PryvaPay `0xeD5447432Fd0Ede5d7eB07A9ef5584C89f30aDac`,
   cUSDCMock `0xbD875FBC6048461f703691793049Da082CeF9e78`, USDCMock
   `0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC`, chain 97. No spend.

7. Read `e2e-results.json`. Confirm every check is `"ok": true`,
   including the two rejected decrypts: an outsider cannot decrypt a
   payslip, and an employee cannot decrypt a coworker's salary. No
   spend.

8. Optional, spends testnet tBNB: connect a browser wallet holding
   tBNB, claim a handle, mint and wrap test USDC, approve Pryva as
   operator, then pay a handle. Encryption takes roughly 10–30 seconds
   (FHE key fetch plus relayer input proof); the UI shows progress. The
   receiver reveals the amount from the same pay page.

9. Optional, spends testnet tBNB: `npm run e2e` re-runs the full loop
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
  to your handle. They stay encrypted.
- `grantPaymentDisclosure(id, auditor)`, reveal one payslip to one
  auditor. Nothing else leaks.
- `grantIncomeProof(auditor)`, disclose a snapshot of lifetime
  earnings to one address. Future earnings stay private.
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
    Pryva -->|ACL grants| Auditor["Auditor sees one payslip,<br/>income snapshot, or run total"]
```

| Piece | What it does | Where |
| --- | --- | --- |
| PryvaPay contract | Handle registry, sealed payments, escrow, batch payroll, selective disclosure | `contracts/PryvaPay.sol` |
| Confidential token | ERC-7984 cUSDCMock settlement; USDCMock wraps into it 1:1 | Zama mocks on BSC testnet |
| FHE encryption | Browser-side input encryption and EIP-712 user decryption, `@fhevm/sdk` 0.14.10 | `web/src/fhe.js` |
| Landing page | Explains the product; scroll motion, sealed-salary dashboard | `web/index.html`, `web/src/main.js` |
| Pay page | Wallet connect, claim handle, mint/wrap, approve, pay, payroll, claim, reveal | `web/src/app.js` |
| Config | Contract, token and RPC addresses in one file | `web/src/config.js` |
| End-to-end proof | Full FHE loop against the live contract, all checks recorded | `scripts/e2e.mjs`, `e2e-results.json` |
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
- **Income proof.** A receiver can disclose lifetime earnings to one
  address, for example a landlord or lender, without publishing exact
  pay to everyone. Today this is a snapshot disclosure, not a threshold
  proof; see Known limitations.
- **Selective audit.** One payslip, one income snapshot or one payroll
  total can be revealed to one auditor. Public-ledger privacy does not
  mean no records.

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
npm run e2e                  # full FHE loop; spends testnet tBNB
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
faucet below sends testnet gas straight to your wallet, funded from
our own claimed tBNB. One claim covers roughly 50 Pryva transactions,
enough to claim a handle, mint and wrap test USDC, pay, run payroll,
and reveal payslips.

## In-app tBNB faucet

Judges and testers with empty wallets can claim gas inside the app.
On the pay page, paste a wallet address (or connect first) and press
**Claim 0.005 tBNB**. The server sends 0.005 tBNB on BSC testnet
from the dispenser wallet
[`0x59AB82282cc8F6af4CB9dD597a04c33Aa718Dcff`](https://testnet.bscscan.com/address/0x59AB82282cc8F6af4CB9dD597a04c33Aa718Dcff).
Limits: once per address per 24 hours and once per IP per 24 hours.
Rate limits are in memory and reset on server restart, and the
dispenser holds a small testnet-only balance, so the worst case is
the faucet runs dry. Testnet only, tBNB has no value. When it is
empty, use the [BNB Chain faucet](https://www.bnbchain.org/en/testnet-faucet).

The FHE WASM runtime works best with cross-origin isolation, so set
these response headers on the host if it allows (`vite.config.js`
sets them for dev and preview, `web/server.mjs` sets them in
production):

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

The public BSC testnet RPC is slow between transactions. For a demo,
put a dedicated RPC endpoint in `web/src/config.js`. Gas is sponsored
through the in-app faucet above.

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

## Project layout

```
contracts/PryvaPay.sol   Handle registry, sealed payments, payroll, disclosure
scripts/compile.mjs      Compile with solc 0.8.27
scripts/deploy.mjs       Deploy to BSC testnet (chain 97)
scripts/e2e.mjs          End-to-end FHE proof against the live contract
e2e-results.json         Recorded transactions and checks from 2026-12-19
SPIKE-REPORT.md          Research notes, SDK lessons, deployment record
web/index.html           Landing page
web/src/main.js          Landing motion and interactions
web/src/app.js           Pay page: wallet, pay, payroll, claim, reveal
web/src/privy.jsx        Privy email sign up island, lazy loaded
web/src/fhe.js           @fhevm/sdk encryption and decryption wrapper
web/src/config.js        Addresses and RPC in one place
web/src/abi.js           Contract ABIs
assets/pryva-logo.jpg    Logo
docs/screenshots/        README screenshots
LICENSE                  MIT
```

## Known limitations

- **Handle claims are first-come.** `registerHandle` does not yet prove
  control of the matching social account. A signed claim code posted
  from the account is the planned fix. Until then, a handle in Pryva is
  a name someone claimed, not a verified identity.
- **No escrow refund or expiry.** Payments to unclaimed handles wait in
  the contract until claimed. There is no path yet for a sender to take
  back a payment nobody claims.
- **Income proof is a snapshot, not a threshold.** `grantIncomeProof`
  discloses lifetime earnings to one address. Proving "earned over
  $1,000" without revealing the exact figure needs an encrypted
  comparison and public decryption, which is not built yet.
- **Mock settlement token.** Settlement uses Zama's cUSDCMock because no
  official cUSDT mock exists on BSC testnet. Amounts are test tokens
  with no value.
- **Browser click-through done, Privy reveal still to confirm.** The
  full wallet flow was run in headless Chromium against the live site
  on 2026-12-19: connect, claim handle, mint and wrap, set operator,
  pay `@mattdreams` 10 sealed
  ([`0xbcab6592a7e93f31db2fa2dbdbaf03b592773990ee531380fc56c3a0c842ac99`](https://testnet.bscscan.com/tx/0xbcab6592a7e93f31db2fa2dbdbaf03b592773990ee531380fc56c0c842ac99)),
  reveal payslip as 10.0 cUSDC test, reveal balance, zero console
  errors. Email sign up through Privy is live; a reveal signed by a
  Privy embedded wallet still needs one confirmation pass.
- **Slow public RPC and slow encryption.** The public BSC testnet RPC
  lags between transactions, and each encryption takes roughly 10–30
  seconds. Both are survivable in a demo and neither is hidden in the
  UI.
- **Unaudited, testnet only.** No audit, no mainnet deployment, no real
  funds. Addresses, handles and timing remain public by design.
