// deploy: npx hardhat run scripts/deploy.js --network localhost
const fs = require("fs");
const path = require("path");
const { ethers, artifacts, network } = require("hardhat");

async function main() {
  const [verifier, broker, shipper, carrier, realHauler, , middleman] = await ethers.getSigners();

  const ft = await (await ethers.getContractFactory("FreightTrust")).deploy();
  await ft.waitForDeployment();
  const address = await ft.getAddress();

  await (await ft.setBroker(broker.address, true)).wait();
  await (await ft.connect(carrier).registerCarrier("Honest Hauling LLC", "MC-123456", "DOT-7654321")).wait();
  await (await ft.verifyCarrier(carrier.address)).wait();
  await (await ft.connect(realHauler).registerCarrier("Real Hauler Inc", "MC-777888", "DOT-1112223")).wait();
  await (await ft.verifyCarrier(realHauler.address)).wait();
  await (await ft.connect(middleman).registerCarrier("QuickBook Freight LLC", "MC-555000", "DOT-5550001")).wait();
  await (await ft.verifyCarrier(middleman.address)).wait();

  const artifact = await artifacts.readArtifact("FreightTrust");
  const out = {
    network: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    address,
    abi: artifact.abi,
    accounts: {
      verifier: verifier.address,
      broker: broker.address,
      shipper: shipper.address,
      carrier: carrier.address,
      realHauler: realHauler.address,
      middleman: middleman.address,
    },
  };
  const file = path.join(__dirname, "..", "frontend", "deployment.js");
  fs.writeFileSync(file, "window.DEPLOYMENT = " + JSON.stringify(out, null, 2) + ";\n");

  console.log("FreightTrust deployed to:", address);
  console.log("Verifier (account #0):  ", verifier.address);
  console.log("Broker   (account #1):  ", broker.address);
  console.log("Shipper  (account #2):  ", shipper.address);
  console.log("Carrier  (account #3):  ", carrier.address, "- Honest Hauling LLC, MC-123456 (verified)");
  console.log("Hauler   (account #4):  ", realHauler.address, "- Real Hauler Inc, MC-777888 (verified)");
  console.log("Carrier  (account #6):  ", middleman.address, "- QuickBook Freight LLC, MC-555000 (verified)");
  console.log("Account #5 is left unregistered (use it as a scammer)");
  console.log("Saved frontend/deployment.js");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
