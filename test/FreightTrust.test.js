const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

const Status = { Posted: 0, Booked: 1, PickedUp: 2, Delivered: 3, Paid: 4, Cancelled: 5 };
const CarrierStatus = { None: 0, Pending: 1, Verified: 2, Suspended: 3 };
const RATE = ethers.parseEther("1.5");
const POD = ethers.id("BOL-1001 signed by receiver");

describe("FreightTrust", function () {
  async function deployFixture() {
    const [verifier, broker, shipper, carrier, doubleBroker, realHauler, outsider] = await ethers.getSigners();
    const ft = await (await ethers.getContractFactory("FreightTrust")).deploy();
    await ft.setBroker(broker.address, true);
    await ft.connect(carrier).registerCarrier("Honest Hauling LLC", "MC-123456", "DOT-7654321");
    await ft.verifyCarrier(carrier.address);
    return { ft, verifier, broker, shipper, carrier, doubleBroker, realHauler, outsider };
  }

  async function bookedLoadFixture() {
    const ctx = await deployFixture();
    await ctx.ft.connect(ctx.broker).postLoad(ctx.shipper.address, "Dallas, TX", "Atlanta, GA", { value: RATE });
    await ctx.ft.connect(ctx.carrier).bookLoad(1);
    return ctx;
  }

  describe("carriers", function () {
    it("should register and verify carrier", async function () {
      const { ft, outsider } = await loadFixture(deployFixture);
      await expect(ft.connect(outsider).registerCarrier("New Co", "MC-999", "DOT-999"))
        .to.emit(ft, "CarrierRegistered")
        .withArgs(outsider.address, "MC-999", "DOT-999", "New Co");
      expect((await ft.getCarrier(outsider.address)).status).to.equal(CarrierStatus.Pending);

      await expect(ft.verifyCarrier(outsider.address)).to.emit(ft, "CarrierVerified");
      expect((await ft.getCarrier(outsider.address)).status).to.equal(CarrierStatus.Verified);
    });

    it("should not allow same MC twice", async function () {
      const { ft, carrier, doubleBroker } = await loadFixture(deployFixture);
      await expect(ft.connect(doubleBroker).registerCarrier("Fake Honest Hauling", "MC-123456", "DOT-7654321"))
        .to.be.revertedWithCustomError(ft, "MCAlreadyClaimed")
        .withArgs(carrier.address);
    });

    it("only verifier can verify", async function () {
      const { ft, outsider, doubleBroker } = await loadFixture(deployFixture);
      await ft.connect(doubleBroker).registerCarrier("Shady LLC", "MC-555", "DOT-555");
      await expect(ft.connect(outsider).verifyCarrier(doubleBroker.address)).to.be.revertedWithCustomError(ft, "NotVerifier");
    });

    it("should reject duplicate and empty registration", async function () {
      const { ft, carrier, outsider } = await loadFixture(deployFixture);
      await expect(ft.connect(carrier).registerCarrier("Again", "MC-1", "DOT-1")).to.be.revertedWithCustomError(ft, "AlreadyRegistered");
      await expect(ft.connect(outsider).registerCarrier("", "MC-2", "DOT-2")).to.be.revertedWithCustomError(ft, "EmptyField");
    });

    it("should find carrier by MC", async function () {
      const { ft, carrier } = await loadFixture(deployFixture);
      const [wallet, verified, info] = await ft.verifyByMC("MC-123456");
      expect(wallet).to.equal(carrier.address);
      expect(verified).to.equal(true);
      expect(info.companyName).to.equal("Honest Hauling LLC");
    });

    it("suspended carrier cant book", async function () {
      const { ft, broker, shipper, carrier } = await loadFixture(deployFixture);
      await ft.suspendCarrier(carrier.address, "Confirmed fraud report");
      await ft.connect(broker).postLoad(shipper.address, "A", "B", { value: RATE });
      await expect(ft.connect(carrier).bookLoad(1)).to.be.revertedWithCustomError(ft, "NotVerifiedCarrier");
    });
  });

  describe("loads", function () {
    it("should post load and hold money", async function () {
      const { ft, broker, shipper } = await loadFixture(deployFixture);
      await expect(ft.connect(broker).postLoad(shipper.address, "Dallas, TX", "Atlanta, GA", { value: RATE }))
        .to.emit(ft, "LoadPosted")
        .withArgs(1, broker.address, shipper.address, RATE, "Dallas, TX", "Atlanta, GA");
      expect(await ethers.provider.getBalance(await ft.getAddress())).to.equal(RATE);
      expect((await ft.getLoad(1)).status).to.equal(Status.Posted);
    });

    it("only broker can post and must pay", async function () {
      const { ft, broker, shipper, outsider } = await loadFixture(deployFixture);
      await expect(ft.connect(outsider).postLoad(shipper.address, "A", "B", { value: RATE })).to.be.revertedWithCustomError(ft, "NotBroker");
      await expect(ft.connect(broker).postLoad(shipper.address, "A", "B")).to.be.revertedWithCustomError(ft, "PaymentRequired");
    });

    it("unverified wallet cant book", async function () {
      const { ft, broker, shipper, doubleBroker } = await loadFixture(deployFixture);
      await ft.connect(broker).postLoad(shipper.address, "A", "B", { value: RATE });
      await expect(ft.connect(doubleBroker).bookLoad(1)).to.be.revertedWithCustomError(ft, "NotVerifiedCarrier");
    });

    it("load can be booked once", async function () {
      const { ft, verifier, outsider } = await loadFixture(bookedLoadFixture);
      await ft.connect(outsider).registerCarrier("Second Co", "MC-222", "DOT-222");
      await ft.connect(verifier).verifyCarrier(outsider.address);
      await expect(ft.connect(outsider).bookLoad(1)).to.be.revertedWithCustomError(ft, "WrongStatus");
    });
  });

  describe("normal load", function () {
    it("should complete load and pay carrier", async function () {
      const { ft, shipper, carrier } = await loadFixture(bookedLoadFixture);

      await expect(ft.connect(carrier).confirmPickup(1)).to.emit(ft, "LoadPickedUp").withArgs(1, carrier.address);
      await expect(ft.connect(carrier).submitDelivery(1, POD)).to.emit(ft, "DeliverySubmitted").withArgs(1, carrier.address, POD);

      const tx = ft.connect(shipper).confirmDelivery(1, POD);
      await expect(tx).to.emit(ft, "PaymentReleased").withArgs(1, carrier.address, RATE);
      await expect(tx).to.changeEtherBalances([ft, carrier], [-RATE, RATE]);

      const load = await ft.getLoad(1);
      expect(load.status).to.equal(Status.Paid);
      expect(load.fraudAttempts).to.equal(0);
      expect((await ft.getCarrier(carrier.address)).completedLoads).to.equal(1);
    });
  });

  describe("double brokering", function () {
    it("should flag other carrier on pickup and delivery", async function () {
      const { ft, verifier, shipper, carrier, realHauler } = await loadFixture(bookedLoadFixture);
      // quickbook gives the load to another carrier
      await ft.connect(realHauler).registerCarrier("Real Hauler Inc", "MC-777", "DOT-777");
      await ft.connect(verifier).verifyCarrier(realHauler.address);

      await expect(ft.connect(realHauler).confirmPickup(1))
        .to.emit(ft, "FraudAttempt")
        .withArgs(1, realHauler.address, "PICKUP_BY_UNAUTHORIZED_WALLET");
      await expect(ft.connect(realHauler).submitDelivery(1, POD))
        .to.emit(ft, "FraudAttempt")
        .withArgs(1, realHauler.address, "DELIVERY_BY_UNAUTHORIZED_WALLET");

      const load = await ft.getLoad(1);
      expect(load.status).to.equal(Status.Booked); // nothing advanced
      expect(load.fraudAttempts).to.equal(2);
      expect((await ft.getCarrier(realHauler.address)).fraudFlags).to.equal(2);

      await expect(ft.connect(shipper).confirmDelivery(1, POD)).to.be.revertedWithCustomError(ft, "WrongStatus");
      expect(await ethers.provider.getBalance(await ft.getAddress())).to.equal(RATE);
      expect(load.carrier).to.equal(carrier.address);
    });

    it("should flag unknown wallet", async function () {
      const { ft, outsider } = await loadFixture(bookedLoadFixture);
      await expect(ft.connect(outsider).submitDelivery(1, POD)).to.emit(ft, "FraudAttempt");
      expect((await ft.getLoad(1)).fraudAttempts).to.equal(1);
    });
  });

  describe("delivery and payment", function () {
    it("only shipper can confirm", async function () {
      const { ft, carrier, outsider } = await loadFixture(bookedLoadFixture);
      await ft.connect(carrier).confirmPickup(1);
      await ft.connect(carrier).submitDelivery(1, POD);
      await expect(ft.connect(outsider).confirmDelivery(1, POD)).to.be.revertedWithCustomError(ft, "NotLoadShipper");
      await expect(ft.connect(carrier).confirmDelivery(1, POD)).to.be.revertedWithCustomError(ft, "NotLoadShipper");
    });

    it("pod hash must match", async function () {
      const { ft, shipper, carrier } = await loadFixture(bookedLoadFixture);
      await ft.connect(carrier).confirmPickup(1);
      await ft.connect(carrier).submitDelivery(1, POD);
      await expect(ft.connect(shipper).confirmDelivery(1, ethers.id("a different document"))).to.be.revertedWithCustomError(ft, "PODMismatch");
    });

    it("steps must be in order", async function () {
      const { ft, shipper, carrier } = await loadFixture(bookedLoadFixture);
      await expect(ft.connect(carrier).submitDelivery(1, POD)).to.be.revertedWithCustomError(ft, "WrongStatus");
      await expect(ft.connect(shipper).confirmDelivery(1, POD)).to.be.revertedWithCustomError(ft, "WrongStatus");
    });

    it("cant pay twice", async function () {
      const { ft, shipper, carrier } = await loadFixture(bookedLoadFixture);
      await ft.connect(carrier).confirmPickup(1);
      await ft.connect(carrier).submitDelivery(1, POD);
      await ft.connect(shipper).confirmDelivery(1, POD);
      await expect(ft.connect(shipper).confirmDelivery(1, POD)).to.be.revertedWithCustomError(ft, "WrongStatus");
    });
  });

  describe("cancel", function () {
    it("broker can cancel and get refund", async function () {
      const { ft, broker } = await loadFixture(bookedLoadFixture);
      await expect(ft.connect(broker).cancelLoad(1)).to.changeEtherBalances([ft, broker], [-RATE, RATE]);
      expect((await ft.getLoad(1)).status).to.equal(Status.Cancelled);
    });

    it("cant cancel after pickup", async function () {
      const { ft, broker, carrier, outsider } = await loadFixture(bookedLoadFixture);
      await expect(ft.connect(outsider).cancelLoad(1)).to.be.revertedWithCustomError(ft, "NotLoadBroker");
      await ft.connect(carrier).confirmPickup(1);
      await expect(ft.connect(broker).cancelLoad(1)).to.be.revertedWithCustomError(ft, "WrongStatus");
    });

    it("should reject wrong load id", async function () {
      const { ft } = await loadFixture(deployFixture);
      await expect(ft.getLoad(99)).to.be.revertedWithCustomError(ft, "InvalidLoad");
    });
  });
});
