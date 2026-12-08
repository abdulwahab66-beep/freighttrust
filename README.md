# FreightTrust

**Blockchain-Based Carrier Verification and Double-Brokering Fraud Prevention System for Freight Logistics**

Domain: Logistics and Supply Chain Management (Freight Brokerage) · Section D1

| Name | Student ID |
| --- | --- |
| Abdul Wahab | F2023376106 |
| Ali Hassan | F2023376395 |
| Saad Ali | F2023376412 |

![FreightTrust live demo](docs/screenshots/04-scenario2-double-brokering.png)

## About the project

In freight brokerage there is no shared, trusted record of who a carrier really is or who actually hauled a load. This allows two common frauds:

- **Identity theft:** a scammer uses a real carrier's MC/DOT number, books a load, and steals the cargo or the payment.
- **Double brokering:** a fake carrier books a load, secretly gives it to a real carrier for less money, collects the payment and disappears.

FreightTrust solves this with a Solidity smart contract. Each MC number is linked to one verified wallet, every load is locked to the wallet that booked it, and payment goes only to that wallet after the shipper confirms delivery.

## Objectives

1. Give verified carriers and brokers a tamper-proof identity linked to their MC/DOT number and a wallet.
2. Record every load step (posted, booked, picked up, delivered, paid) as a signed, time-stamped transaction.
3. Allow only the carrier who booked the load to submit delivery and get paid.
4. Let a broker check a carrier's identity and a load's full history in seconds.

## Features

- An MC number can belong to only one wallet, and only a verifier can approve it
- Broker's payment is held in the contract (escrow) until delivery is confirmed
- Any other wallet trying to pick up or deliver a booked load is rejected and flagged as fraud
- Only the hash of the bill of lading is stored; the shipper's hash must match the carrier's
- Verifier can approve brokers and verify or suspend carriers
- Lookup by MC number or load ID
- Web app with login, roles (broker, carrier, shipper, verifier), wallet signing, guided demo scenarios, validator nodes, block explorer and a tamper test

## Technologies used

| Part | Technology |
| --- | --- |
| Smart contract | Solidity 0.8.24 |
| Local blockchain and testing | Hardhat 2.22, Mocha, Chai |
| Blockchain library | ethers.js v6 |
| Web front end | HTML, CSS, JavaScript, MetaMask (optional) |
| Prototype app | HTML, CSS, JavaScript, Web Crypto API (SHA-256, ECDSA) |
| Runtime | Node.js 18 or newer |

## Project structure

```
contracts/FreightTrust.sol     smart contract
test/FreightTrust.test.js      20 tests
scripts/deploy.js              deploys the contract to the local blockchain
scripts/demo.js                runs the demo scenarios in the terminal
frontend/index.html            web page connected to the local blockchain
frontend/ethers.umd.min.js     ethers.js library
app/index.html                 prototype web app (no install needed)
docs/screenshots/              screenshots
hardhat.config.js
package.json
package-lock.json
```

## Dependencies

Installed with `npm install`:

| Package | Version |
| --- | --- |
| hardhat | 2.22.17 |
| @nomicfoundation/hardhat-ethers | 3.0.8 |
| @nomicfoundation/hardhat-chai-matchers | 2.0.8 |
| @nomicfoundation/hardhat-network-helpers | 1.0.12 |
| ethers | 6.13.4 |
| chai | 4.5.0 |
| solc | 0.8.24 |

## Installation

1. Install Node.js (LTS version) from https://nodejs.org
2. Download or clone this repository and open a terminal in the project folder
3. Run:

```
npm install
```

## How to run

**Prototype app (no install):** open `app/index.html` in Chrome or Edge and sign in with `admin` / `demo123`. Go to **Live demo** and click scenarios 1 to 4.

**Run the tests:**

```
npm test
```

Expected result: `20 passing`

**Terminal demo:**

```
npm run demo
```

**Web page on the local blockchain:** in one terminal run `npm run node` and leave it open. In a second terminal run `npm run deploy`. Then open `frontend/index.html` in the browser and switch accounts from the dropdown.

| Account | Role |
| --- | --- |
| #0 | Verifier |
| #1 | Broker |
| #2 | Shipper |
| #3 | Honest Hauling LLC (carrier, MC-123456) |
| #4 | Real Hauler Inc (carrier, MC-777888) |
| #5 | Unregistered wallet (scammer) |
| #6 | QuickBook Freight LLC (carrier, MC-555000) |

## Demo scenarios

1. **Normal load:** broker posts a load, Honest Hauling books, picks up and delivers, shipper confirms, and the carrier is paid automatically.
2. **Double brokering:** QuickBook books a load and secretly gives it to Real Hauler. Real Hauler's pickup and delivery are rejected and flagged, payment can't be released, QuickBook is suspended and the broker gets a refund.
3. **Fake carrier:** a scammer tries to register Honest Hauling's MC number and is rejected.
4. **Tamper test:** one node edits an old block and the other nodes detect it.

## Load lifecycle

```mermaid
stateDiagram-v2
    [*] --> Posted: postLoad
    Posted --> Booked: bookLoad
    Posted --> Cancelled: cancelLoad
    Booked --> Cancelled: cancelLoad
    Booked --> PickedUp: confirmPickup
    PickedUp --> Delivered: submitDelivery
    Delivered --> Paid: confirmDelivery
    Paid --> [*]
    Cancelled --> [*]
```

## Screenshots

| | |
| --- | --- |
| ![Login](docs/screenshots/01-login.png) Login | ![Overview](docs/screenshots/02-overview.png) Overview |
| ![Scenario 1](docs/screenshots/03-scenario1-normal-load.png) Normal load paid | ![Scenario 2](docs/screenshots/04-scenario2-double-brokering.png) Double brokering blocked |
| ![Scenario 3](docs/screenshots/05-scenario3-fake-carrier.png) Fake carrier rejected | ![Wallet](docs/screenshots/06-wallet-signature.png) Wallet signature |
| ![History](docs/screenshots/07-load-history.png) Load history | ![Tamper](docs/screenshots/08-network-tamper-detected.png) Tampering detected |
| ![Design](docs/screenshots/09-system-design.png) System design | ![Contract](docs/screenshots/13-smart-contract.png) Smart contract |
| ![Tests](docs/screenshots/10-hardhat-tests.png) 20 tests passing | ![Demo](docs/screenshots/11-hardhat-demo.png) Terminal demo |
| ![Hardhat UI](docs/screenshots/12-hardhat-frontend-metamask-ui.png) Web page on local blockchain | |

## Limitations

Payments use test ETH on a local network. Real money, FMCSA database integration, GPS tracking and production deployment are out of scope.
