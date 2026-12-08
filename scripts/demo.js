// demo scenarios: npx hardhat run scripts/demo.js
const { ethers } = require("hardhat");

const STATUS = ["Posted", "Booked", "PickedUp", "Delivered", "Paid", "Cancelled"];
const eth = (wei) => ethers.formatEther(wei) + " ETH";
const line = () => console.log("-".repeat(70));

async function fraudEvents(ft, receipt) {
  return receipt.logs
    .map((log) => { try { return ft.interface.parseLog(log); } catch { return null; } })
    .filter((e) => e && e.name === "FraudAttempt");
}

async function main() {
  const [verifier, broker, shipper, carrier, realHauler, scammer, middleman] = await ethers.getSigners();
  const ft = await (await ethers.getContractFactory("FreightTrust")).deploy();
  const RATE = ethers.parseEther("1.5");
  const POD = ethers.id("BOL-1001 signed by receiver");

  console.log("\nFreightTrust demo");
  line();
  console.log("Setup");
  await ft.setBroker(broker.address, true);
  console.log("  Verifier registered broker", broker.address);
  await ft.connect(carrier).registerCarrier("Honest Hauling LLC", "MC-123456", "DOT-7654321");
  await ft.verifyCarrier(carrier.address);
  console.log("  Carrier 'Honest Hauling LLC' (MC-123456) registered and verified");

  line();
  console.log("Identity check: scammer tries to register Honest Hauling's MC number");
  try {
    await ft.connect(scammer).registerCarrier("Honest Hauling LLC", "MC-123456", "DOT-7654321");
  } catch (e) {
    console.log("  REJECTED:", e.message.match(/reverted with custom error '([^']+)'/)?.[1] || e.message);
  }
  const [owner, verified] = await ft.verifyByMC("MC-123456");
  console.log(`  verifyByMC("MC-123456") -> wallet ${owner}, verified: ${verified}`);

  line();
  console.log("SCENARIO 1: normal load, delivered and paid");
  await ft.connect(broker).postLoad(shipper.address, "Dallas, TX", "Atlanta, GA", { value: RATE });
  console.log("  Broker posted load #1 Dallas, TX -> Atlanta, GA, rate", eth(RATE), "locked in escrow");
  await ft.connect(carrier).bookLoad(1);
  console.log("  Honest Hauling booked load #1 (load locked to its wallet)");
  await ft.connect(carrier).confirmPickup(1);
  console.log("  Honest Hauling confirmed pickup");
  await ft.connect(carrier).submitDelivery(1, POD);
  console.log("  Honest Hauling submitted proof of delivery hash", POD.slice(0, 18) + "...");
  const before = await ethers.provider.getBalance(carrier.address);
  await ft.connect(shipper).confirmDelivery(1, POD);
  const after = await ethers.provider.getBalance(carrier.address);
  const l1 = await ft.getLoad(1);
  console.log("  Shipper co-signed delivery -> smart contract paid carrier", eth(after - before));
  console.log(`  Load #1 status: ${STATUS[l1.status]}, fraud attempts: ${l1.fraudAttempts}`);

  line();
  console.log("SCENARIO 2: double brokering attempt");
  await ft.connect(realHauler).registerCarrier("Real Hauler Inc", "MC-777888", "DOT-1112223");
  await ft.verifyCarrier(realHauler.address);
  await ft.connect(middleman).registerCarrier("QuickBook Freight LLC", "MC-555000", "DOT-5550001");
  await ft.verifyCarrier(middleman.address);
  console.log("  Two more verified carriers: QuickBook Freight LLC and Real Hauler Inc");
  await ft.connect(broker).postLoad(shipper.address, "Chicago, IL", "Denver, CO", { value: RATE });
  console.log("  Broker posted load #2 Chicago, IL -> Denver, CO, rate", eth(RATE));
  await ft.connect(middleman).bookLoad(2);
  console.log("  QuickBook Freight booked load #2...");
  console.log("  ...then secretly re-brokered it to Real Hauler Inc for less money");

  let r = await (await ft.connect(realHauler).confirmPickup(2)).wait();
  for (const e of await fraudEvents(ft, r)) console.log(`  FRAUD FLAGGED: ${e.args.action} by ${e.args.offender}`);
  r = await (await ft.connect(realHauler).submitDelivery(2, POD)).wait();
  for (const e of await fraudEvents(ft, r)) console.log(`  FRAUD FLAGGED: ${e.args.action} by ${e.args.offender}`);

  try {
    await ft.connect(shipper).confirmDelivery(2, POD);
  } catch (e) {
    console.log("  Shipper cannot release payment: delivery was never accepted from the booked carrier");
  }
  const l2 = await ft.getLoad(2);
  const rh = await ft.getCarrier(realHauler.address);
  console.log(`  Load #2 status: ${STATUS[l2.status]}, fraud attempts on load: ${l2.fraudAttempts}`);
  console.log(`  Real Hauler Inc fraud flags: ${rh.fraudFlags}`);
  console.log("  Escrow still held by contract:", eth(await ethers.provider.getBalance(await ft.getAddress())));

  await ft.suspendCarrier(middleman.address, "Double brokering load #2");
  console.log("  Verifier suspended QuickBook Freight for double brokering");
  await ft.connect(broker).cancelLoad(2);
  console.log("  Broker cancelled load #2 and got the escrow refunded");
  line();
  console.log("done\n");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
