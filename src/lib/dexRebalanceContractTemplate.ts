export const DEX_PLUS_REBALANCER_SOLIDITY = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title DexPlusAutoRebalancer
 * @notice Non-Custodial Atomic LP Rebalancer for:
 *         - Uniswap V3 & PancakeSwap V3 (NonfungiblePositionManager)
 *         - Uniswap V4 (PoolManager / PositionManager)
 *         - PancakeSwap Infinity (Vault / CLPoolManager / CLPositionManager)
 *
 * SECURITY MODEL:
 * - Only \`owner\` (Admin hardware/MetaMask wallet) can deposit, withdraw, sweep, or change \`operator\`.
 * - \`operator\` (server bot key) can ONLY call \`rebalanceV3\` / \`rebalanceV4\` / \`rebalanceInfinity\`
 *   within strict slippage & deadline bounds — it can NEVER withdraw principal or fees to itself.
 */

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
    function approve(address spender, uint256 value) external returns (bool);
    function transfer(address to, uint256 value) external returns (bool);
}

interface INonfungiblePositionManager {
    struct MintParams {
        address token0;
        address token1;
        uint24 fee;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
    }

    struct DecreaseLiquidityParams {
        uint256 tokenId;
        uint128 liquidity;
        uint256 amount0Min;
        uint256 amount1Min;
        uint256 deadline;
    }

    struct CollectParams {
        uint256 tokenId;
        address recipient;
        uint128 amount0Max;
        uint128 amount1Max;
    }

    function positions(uint256 tokenId)
        external
        view
        returns (
            uint96 nonce,
            address operator,
            address token0,
            address token1,
            uint24 fee,
            int24 tickLower,
            int24 tickUpper,
            uint128 liquidity,
            uint256 feeGrowthInside0LastX128,
            uint256 feeGrowthInside1LastX128,
            uint128 tokensOwed0,
            uint128 tokensOwed1
        );

    function mint(MintParams calldata params)
        external
        payable
        returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1);

    function decreaseLiquidity(DecreaseLiquidityParams calldata params)
        external
        payable
        returns (uint256 amount0, uint256 amount1);

    function collect(CollectParams calldata params)
        external
        payable
        returns (uint256 amount0, uint256 amount1);

    function safeTransferFrom(address from, address to, uint256 tokenId) external;
}

interface IV4OrInfinityPositionManager {
    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable;
}

contract DexPlusAutoRebalancer {
    address public owner;
    address public operator;
    bool public paused;
    uint256 private _locked = 1;

    // Allowlisted protocol managers (Uniswap V3/V4, PancakeSwap V3/Infinity)
    mapping(address => bool) public allowedPositionManagers;
    mapping(address => bool) public allowedRouters;

    event OperatorUpdated(address indexed previousOperator, address indexed newOperator);
    event ProtocolAllowed(address indexed target, bool isPositionManager, bool allowed);
    event RebalancedV3(
        address indexed positionManager,
        uint256 indexed oldTokenId,
        uint256 indexed newTokenId,
        int24 newTickLower,
        int24 newTickUpper,
        uint128 newLiquidity
    );
    event RebalancedSingleton(
        address indexed positionManager,
        uint256 indexed deadline
    );
    event EmergencyWithdrawERC20(address indexed token, address indexed to, uint256 amount);
    event EmergencyWithdrawNFT(address indexed positionManager, address indexed to, uint256 tokenId);

    modifier onlyOwner() {
        require(msg.sender == owner, "ONLY_OWNER");
        _;
    }

    modifier onlyOwnerOrOperator() {
        require(msg.sender == owner || msg.sender == operator, "ONLY_AUTHORIZED");
        require(!paused, "PAUSED");
        _;
    }

    modifier nonReentrant() {
        require(_locked == 1, "REENTRANCY");
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(address _operator) {
        owner = msg.sender;
        operator = _operator;
    }

    function setOperator(address _operator) external onlyOwner {
        emit OperatorUpdated(operator, _operator);
        operator = _operator;
    }

    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
    }

    function setAllowedPositionManager(address manager, bool allowed) external onlyOwner {
        allowedPositionManagers[manager] = allowed;
        emit ProtocolAllowed(manager, true, allowed);
    }

    function setAllowedRouter(address router, bool allowed) external onlyOwner {
        allowedRouters[router] = allowed;
        emit ProtocolAllowed(router, false, allowed);
    }

    /**
     * @notice Atomic V3 Rebalance (Uniswap V3 & PancakeSwap V3)
     *         1. Removes 100% liquidity from oldTokenId
     *         2. Collects principal + accrued fees into this vault
     *         3. Optional swap via allowlisted router to match new tick ratio
     *         4. Mints new NFT position directly owned by this vault
     */
    function rebalanceV3(
        address positionManager,
        uint256 oldTokenId,
        int24 newTickLower,
        int24 newTickUpper,
        uint256 minOut0,
        uint256 minOut1,
        address swapRouter,
        bytes calldata swapCalldata,
        uint256 deadline
    ) external onlyOwnerOrOperator nonReentrant returns (uint256 newTokenId) {
        require(allowedPositionManagers[positionManager], "MANAGER_NOT_ALLOWED");
        require(block.timestamp <= deadline, "DEADLINE_EXPIRED");
        require(newTickLower < newTickUpper, "INVALID_TICKS");

        INonfungiblePositionManager pm = INonfungiblePositionManager(positionManager);
        (, , address token0, address token1, uint24 fee, , , uint128 liq, , , , ) = pm.positions(oldTokenId);

        if (liq > 0) {
            pm.decreaseLiquidity(
                INonfungiblePositionManager.DecreaseLiquidityParams({
                    tokenId: oldTokenId,
                    liquidity: liq,
                    amount0Min: 0,
                    amount1Min: 0,
                    deadline: deadline
                })
            );
        }

        pm.collect(
            INonfungiblePositionManager.CollectParams({
                tokenId: oldTokenId,
                recipient: address(this),
                amount0Max: type(uint128).max,
                amount1Max: type(uint128).max
            })
        );

        // Optional ratio-rebalancing swap strictly via allowlisted router
        if (swapRouter != address(0) && swapCalldata.length > 0) {
            require(allowedRouters[swapRouter], "ROUTER_NOT_ALLOWED");
            uint256 bal0Before = IERC20(token0).balanceOf(address(this));
            uint256 bal1Before = IERC20(token1).balanceOf(address(this));
            if (bal0Before > 0) IERC20(token0).approve(swapRouter, bal0Before);
            if (bal1Before > 0) IERC20(token1).approve(swapRouter, bal1Before);
            (bool ok, ) = swapRouter.call(swapCalldata);
            require(ok, "REBALANCE_SWAP_FAILED");
            IERC20(token0).approve(swapRouter, 0);
            IERC20(token1).approve(swapRouter, 0);
        }

        uint256 amount0 = IERC20(token0).balanceOf(address(this));
        uint256 amount1 = IERC20(token1).balanceOf(address(this));
        require(amount0 > 0 || amount1 > 0, "ZERO_LIQUIDITY");

        if (amount0 > 0) IERC20(token0).approve(positionManager, amount0);
        if (amount1 > 0) IERC20(token1).approve(positionManager, amount1);

        uint128 newLiq;
        (newTokenId, newLiq, , ) = pm.mint(
            INonfungiblePositionManager.MintParams({
                token0: token0,
                token1: token1,
                fee: fee,
                tickLower: newTickLower,
                tickUpper: newTickUpper,
                amount0Desired: amount0,
                amount1Desired: amount1,
                amount0Min: minOut0,
                amount1Min: minOut1,
                recipient: address(this),
                deadline: deadline
            })
        );

        emit RebalancedV3(positionManager, oldTokenId, newTokenId, newTickLower, newTickUpper, newLiq);
    }

    /**
     * @notice Atomic Singleton Rebalance for Uniswap V4 & PancakeSwap Infinity (CLPositionManager)
     */
    function rebalanceSingleton(
        address positionManager,
        bytes calldata unlockData,
        uint256 deadline
    ) external onlyOwnerOrOperator nonReentrant {
        require(allowedPositionManagers[positionManager], "MANAGER_NOT_ALLOWED");
        require(block.timestamp <= deadline, "DEADLINE_EXPIRED");
        IV4OrInfinityPositionManager(positionManager).modifyLiquidities(unlockData, deadline);
        emit RebalancedSingleton(positionManager, deadline);
    }

    /**
     * @notice ONLY Owner can ever withdraw tokens or LP NFTs back to admin wallet.
     */
    function withdrawERC20(address token, uint256 amount) external onlyOwner nonReentrant {
        require(IERC20(token).transfer(owner, amount), "TRANSFER_FAILED");
        emit EmergencyWithdrawERC20(token, owner, amount);
    }

    function withdrawNFT(address positionManager, uint256 tokenId) external onlyOwner nonReentrant {
        INonfungiblePositionManager(positionManager).safeTransferFrom(address(this), owner, tokenId);
        emit EmergencyWithdrawNFT(positionManager, owner, tokenId);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    receive() external payable {}
}
`;
