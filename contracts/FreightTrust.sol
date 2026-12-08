// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

contract FreightTrust {
    enum CarrierStatus { None, Pending, Verified, Suspended }

    enum LoadStatus { Posted, Booked, PickedUp, Delivered, Paid, Cancelled }

    struct Carrier {
        string companyName;
        string mcNumber;
        string dotNumber;
        CarrierStatus status;
        uint256 completedLoads;
        uint256 fraudFlags;
    }

    struct Load {
        uint256 id;
        address broker;
        address shipper;
        address carrier;
        string origin;
        string destination;
        uint256 rate;
        LoadStatus status;
        bytes32 podHash; // bol hash
        uint256 fraudAttempts;
        uint256 postedAt;
        uint256 updatedAt;
    }

    address public owner;
    mapping(address => bool) public isVerifier;
    mapping(address => bool) public isBroker;

    mapping(address => Carrier) private carriers;
    mapping(string => address) public mcToWallet;
    address[] private carrierList;

    mapping(uint256 => Load) private loads;
    uint256 public loadCount;

    bool private locked; // reentrancy guard

    event VerifierUpdated(address indexed account, bool enabled);
    event BrokerUpdated(address indexed account, bool enabled);
    event CarrierRegistered(address indexed wallet, string mcNumber, string dotNumber, string companyName);
    event CarrierVerified(address indexed wallet, address indexed verifier);
    event CarrierSuspended(address indexed wallet, address indexed verifier, string reason);
    event LoadPosted(uint256 indexed loadId, address indexed broker, address indexed shipper, uint256 rate, string origin, string destination);
    event LoadBooked(uint256 indexed loadId, address indexed carrier);
    event LoadPickedUp(uint256 indexed loadId, address indexed carrier);
    event DeliverySubmitted(uint256 indexed loadId, address indexed carrier, bytes32 podHash);
    event DeliveryConfirmed(uint256 indexed loadId, address indexed shipper);
    event PaymentReleased(uint256 indexed loadId, address indexed carrier, uint256 amount);
    event LoadCancelled(uint256 indexed loadId, address indexed broker);
    event FraudAttempt(uint256 indexed loadId, address indexed offender, string action);

    error NotOwner();
    error NotVerifier();
    error NotBroker();
    error NotVerifiedCarrier();
    error AlreadyRegistered();
    error MCAlreadyClaimed(address existingWallet);
    error EmptyField();
    error InvalidAddress();
    error InvalidLoad();
    error WrongStatus(LoadStatus current);
    error NotLoadBroker();
    error NotLoadShipper();
    error PaymentRequired();
    error TransferFailed();
    error Reentrancy();
    error PODMismatch();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyVerifier() {
        if (!isVerifier[msg.sender]) revert NotVerifier();
        _;
    }

    modifier onlyBroker() {
        if (!isBroker[msg.sender]) revert NotBroker();
        _;
    }

    modifier loadExists(uint256 loadId) {
        if (loadId == 0 || loadId > loadCount) revert InvalidLoad();
        _;
    }

    modifier nonReentrant() {
        if (locked) revert Reentrancy();
        locked = true;
        _;
        locked = false;
    }

    constructor() {
        owner = msg.sender;
        isVerifier[msg.sender] = true;
        emit VerifierUpdated(msg.sender, true);
    }

    function setVerifier(address account, bool enabled) external onlyOwner {
        if (account == address(0)) revert InvalidAddress();
        isVerifier[account] = enabled;
        emit VerifierUpdated(account, enabled);
    }

    function setBroker(address account, bool enabled) external onlyVerifier {
        if (account == address(0)) revert InvalidAddress();
        isBroker[account] = enabled;
        emit BrokerUpdated(account, enabled);
    }

    // carrier signs up with mc and dot, verifier approves later
    function registerCarrier(string calldata companyName, string calldata mcNumber, string calldata dotNumber) external {
        if (bytes(companyName).length == 0 || bytes(mcNumber).length == 0 || bytes(dotNumber).length == 0) {
            revert EmptyField();
        }
        if (carriers[msg.sender].status != CarrierStatus.None) revert AlreadyRegistered();
        address existing = mcToWallet[mcNumber];
        if (existing != address(0)) revert MCAlreadyClaimed(existing);

        carriers[msg.sender] = Carrier(companyName, mcNumber, dotNumber, CarrierStatus.Pending, 0, 0);
        mcToWallet[mcNumber] = msg.sender;
        carrierList.push(msg.sender);
        emit CarrierRegistered(msg.sender, mcNumber, dotNumber, companyName);
    }

    function verifyCarrier(address wallet) external onlyVerifier {
        Carrier storage c = carriers[wallet];
        if (c.status == CarrierStatus.None) revert NotVerifiedCarrier();
        c.status = CarrierStatus.Verified;
        emit CarrierVerified(wallet, msg.sender);
    }

    function suspendCarrier(address wallet, string calldata reason) external onlyVerifier {
        Carrier storage c = carriers[wallet];
        if (c.status == CarrierStatus.None) revert NotVerifiedCarrier();
        c.status = CarrierStatus.Suspended;
        emit CarrierSuspended(wallet, msg.sender, reason);
    }

    // money stays in the contract until delivery
    function postLoad(address shipper, string calldata origin, string calldata destination)
        external
        payable
        onlyBroker
        returns (uint256 loadId)
    {
        if (shipper == address(0)) revert InvalidAddress();
        if (bytes(origin).length == 0 || bytes(destination).length == 0) revert EmptyField();
        if (msg.value == 0) revert PaymentRequired();

        loadId = ++loadCount;
        Load storage l = loads[loadId];
        l.id = loadId;
        l.broker = msg.sender;
        l.shipper = shipper;
        l.origin = origin;
        l.destination = destination;
        l.rate = msg.value;
        l.status = LoadStatus.Posted;
        l.postedAt = block.timestamp;
        l.updatedAt = block.timestamp;

        emit LoadPosted(loadId, msg.sender, shipper, msg.value, origin, destination);
    }

    function bookLoad(uint256 loadId) external loadExists(loadId) {
        if (carriers[msg.sender].status != CarrierStatus.Verified) revert NotVerifiedCarrier();
        Load storage l = loads[loadId];
        if (l.status != LoadStatus.Posted) revert WrongStatus(l.status);

        l.carrier = msg.sender;
        l.status = LoadStatus.Booked;
        l.updatedAt = block.timestamp;
        emit LoadBooked(loadId, msg.sender);
    }

    // only booked carrier can do this
    function confirmPickup(uint256 loadId) external loadExists(loadId) returns (bool accepted) {
        Load storage l = loads[loadId];
        if (msg.sender != l.carrier) {
            _flagFraud(l, "PICKUP_BY_UNAUTHORIZED_WALLET");
            return false;
        }
        if (l.status != LoadStatus.Booked) revert WrongStatus(l.status);

        l.status = LoadStatus.PickedUp;
        l.updatedAt = block.timestamp;
        emit LoadPickedUp(loadId, msg.sender);
        return true;
    }

    // same check, this is what stops double brokering
    function submitDelivery(uint256 loadId, bytes32 podHash) external loadExists(loadId) returns (bool accepted) {
        Load storage l = loads[loadId];
        if (msg.sender != l.carrier) {
            _flagFraud(l, "DELIVERY_BY_UNAUTHORIZED_WALLET");
            return false;
        }
        if (l.status != LoadStatus.PickedUp) revert WrongStatus(l.status);
        if (podHash == bytes32(0)) revert EmptyField();

        l.podHash = podHash;
        l.status = LoadStatus.Delivered;
        l.updatedAt = block.timestamp;
        emit DeliverySubmitted(loadId, msg.sender, podHash);
        return true;
    }

    // shipper confirms, carrier gets paid
    function confirmDelivery(uint256 loadId, bytes32 podHash) external loadExists(loadId) nonReentrant {
        Load storage l = loads[loadId];
        if (msg.sender != l.shipper) revert NotLoadShipper();
        if (l.status != LoadStatus.Delivered) revert WrongStatus(l.status);
        if (podHash != l.podHash) revert PODMismatch();

        // update first then pay
        l.status = LoadStatus.Paid;
        l.updatedAt = block.timestamp;
        uint256 amount = l.rate;
        address payee = l.carrier;
        carriers[payee].completedLoads += 1;

        emit DeliveryConfirmed(loadId, msg.sender);

        (bool ok, ) = payable(payee).call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit PaymentReleased(loadId, payee, amount);
    }

    function cancelLoad(uint256 loadId) external loadExists(loadId) nonReentrant {
        Load storage l = loads[loadId];
        if (msg.sender != l.broker) revert NotLoadBroker();
        if (l.status != LoadStatus.Posted && l.status != LoadStatus.Booked) revert WrongStatus(l.status);

        l.status = LoadStatus.Cancelled;
        l.updatedAt = block.timestamp;
        uint256 amount = l.rate;
        emit LoadCancelled(loadId, msg.sender);

        (bool ok, ) = payable(l.broker).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function _flagFraud(Load storage l, string memory action) internal {
        l.fraudAttempts += 1;
        if (carriers[msg.sender].status != CarrierStatus.None) {
            carriers[msg.sender].fraudFlags += 1;
        }
        emit FraudAttempt(l.id, msg.sender, action);
    }

    function getCarrier(address wallet) external view returns (Carrier memory) {
        return carriers[wallet];
    }

    function verifyByMC(string calldata mcNumber)
        external
        view
        returns (address wallet, bool verified, Carrier memory info)
    {
        wallet = mcToWallet[mcNumber];
        info = carriers[wallet];
        verified = info.status == CarrierStatus.Verified;
    }

    function getLoad(uint256 loadId) external view loadExists(loadId) returns (Load memory) {
        return loads[loadId];
    }

    function getCarrierCount() external view returns (uint256) {
        return carrierList.length;
    }

    function getCarrierAt(uint256 index) external view returns (address) {
        return carrierList[index];
    }
}
