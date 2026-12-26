// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20, IERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract DemoToken is ERC20 {
    constructor(string memory name_, string memory symbol_, uint256 initialSupply)
        ERC20(name_, symbol_)
    {
        _mint(msg.sender, initialSupply);
    }
}

contract Marketplace is ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum State { Open, Sold, Cancelled, Recovered }

    struct Offer {
        uint256 id;
        address seller;
        uint256 quantity;
        uint256 unitPrice;
        uint256 total;
        uint64 deadline;
        bool escrow;
        State state;
    }

    error InvalidTerms();
    error UnknownOffer();
    error NotOpen();
    error Expired();
    error NotSeller();
    error SelfPurchase();
    error NoRecoverableDeposit();
    error InsufficientBalance(address token);
    error InsufficientAllowance(address token);
    error InvalidPageSize();

    event Published(uint256 indexed id, address indexed seller, bool escrow);
    event Purchased(uint256 indexed id, address indexed buyer);
    event Cancelled(uint256 indexed id);
    event Recovered(uint256 indexed id);

    uint256 private constant UNIT = 1e18;
    IERC20 public immutable titles;
    IERC20 public immutable credits;
    Offer[] private offers;

    constructor(IERC20 titles_, IERC20 credits_) {
        titles = titles_;
        credits = credits_;
    }

    function publish(uint256 quantity, uint256 unitPrice, uint64 deadline, bool escrow)
        external nonReentrant returns (uint256 id)
    {
        if (quantity == 0 || unitPrice == 0 || deadline <= block.timestamp) {
            revert InvalidTerms();
        }

        // Decompose quantity so valid totals do not require a 256-bit intermediate product.
        uint256 whole = (quantity / UNIT) * unitPrice;
        uint256 fraction = quantity % UNIT;
        uint256 numerator = fraction * (unitPrice % UNIT);
        if (numerator % UNIT != 0) revert InvalidTerms();
        uint256 total = whole + fraction * (unitPrice / UNIT) + numerator / UNIT;

        id = offers.length + 1;
        offers.push(Offer(id, msg.sender, quantity, unitPrice, total, deadline, escrow, State.Open));
        if (escrow) {
            checkSpend(titles, msg.sender, quantity);
            titles.safeTransferFrom(msg.sender, address(this), quantity);
        }
        emit Published(id, msg.sender, escrow);
    }

    function buy(uint256 id) external nonReentrant {
        Offer storage offer = openOffer(id);
        if (block.timestamp >= offer.deadline) revert Expired();

        if (msg.sender == offer.seller) revert SelfPurchase();
        checkSpend(credits, msg.sender, offer.total);
        if (!offer.escrow) checkSpend(titles, offer.seller, offer.quantity);

        offer.state = State.Sold;
        credits.safeTransferFrom(msg.sender, offer.seller, offer.total);
        if (offer.escrow) {
            titles.safeTransfer(msg.sender, offer.quantity);
        } else {
            titles.safeTransferFrom(offer.seller, msg.sender, offer.quantity);
        }
        emit Purchased(id, msg.sender);
    }

    function cancel(uint256 id) external nonReentrant {
        Offer storage offer = openOffer(id);
        if (offer.seller != msg.sender) revert NotSeller();
        if (block.timestamp >= offer.deadline) revert Expired();
        offer.state = State.Cancelled;
        if (offer.escrow) titles.safeTransfer(offer.seller, offer.quantity);
        emit Cancelled(id);
    }

    function recover(uint256 id) external nonReentrant {
        Offer storage offer = openOffer(id);
        if (offer.seller != msg.sender) revert NotSeller();
        if (!offer.escrow || block.timestamp < offer.deadline) revert NoRecoverableDeposit();
        offer.state = State.Recovered;
        titles.safeTransfer(offer.seller, offer.quantity);
        emit Recovered(id);
    }

    function page(uint256 offset, uint256 limit)
        external view returns (Offer[] memory items, uint256 count, uint256 timestamp)
    {
        if (limit == 0 || limit > 20) revert InvalidPageSize();
        count = offers.length;
        timestamp = block.timestamp;
        uint256 remaining = offset < count ? count - offset : 0;
        uint256 size = remaining < limit ? remaining : limit;
        items = new Offer[](size);
        for (uint256 i = 0; i < size; i++) items[i] = offers[count - 1 - offset - i];
    }

    function getOffer(uint256 id) external view returns (Offer memory) {
        if (id == 0 || id > offers.length) revert UnknownOffer();
        return offers[id - 1];
    }

    function openOffer(uint256 id) private view returns (Offer storage offer) {
        if (id == 0 || id > offers.length) revert UnknownOffer();
        offer = offers[id - 1];
        if (offer.state != State.Open) revert NotOpen();
    }

    function checkSpend(IERC20 token, address owner, uint256 amount) private view {
        if (token.balanceOf(owner) < amount) revert InsufficientBalance(address(token));
        if (token.allowance(owner, address(this)) < amount) revert InsufficientAllowance(address(token));
    }
}
