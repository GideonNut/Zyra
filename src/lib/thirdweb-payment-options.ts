import {
  arbitrum,
  avalanche,
  base,
  celo,
  ethereum,
  optimism,
  polygon,
} from "thirdweb/chains";

export const THIRDWEB_PAYMENT_NETWORKS = [
  {
    chain: ethereum,
    name: "Ethereum",
    explorerUrl: "https://etherscan.io",
    currencies: [
      { symbol: "USDC", name: "USD Coin", address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6 },
      { symbol: "ETH", name: "Ether", address: undefined, decimals: 18 },
    ],
  },
  {
    chain: optimism,
    name: "Optimism",
    explorerUrl: "https://optimistic.etherscan.io",
    currencies: [
      { symbol: "USDC", name: "USD Coin", address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", decimals: 6 },
      { symbol: "ETH", name: "Ether", address: undefined, decimals: 18 },
    ],
  },
  {
    chain: polygon,
    name: "Polygon",
    explorerUrl: "https://polygonscan.com",
    currencies: [
      { symbol: "USDC", name: "USD Coin", address: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", decimals: 6 },
      { symbol: "POL", name: "POL", address: undefined, decimals: 18 },
    ],
  },
  {
    chain: base,
    name: "Base",
    explorerUrl: "https://basescan.org",
    currencies: [
      { symbol: "USDC", name: "USD Coin", address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 },
      { symbol: "ETH", name: "Ether", address: undefined, decimals: 18 },
    ],
  },
  {
    chain: celo,
    name: "Celo Mainnet",
    explorerUrl: "https://celoscan.io",
    currencies: [
      { symbol: "USDC", name: "USD Coin", address: "0xcebA9300f2b948710d2653dD7B07f33A8B32118C", decimals: 6 },
      { symbol: "CELO", name: "Celo", address: undefined, decimals: 18 },
    ],
  },
  {
    chain: arbitrum,
    name: "Arbitrum",
    explorerUrl: "https://arbiscan.io",
    currencies: [
      { symbol: "USDC", name: "USD Coin", address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", decimals: 6 },
      { symbol: "ETH", name: "Ether", address: undefined, decimals: 18 },
    ],
  },
  {
    chain: avalanche,
    name: "Avalanche",
    explorerUrl: "https://snowtrace.io",
    currencies: [
      { symbol: "USDC", name: "USD Coin", address: "0xB97EF9Ef8734C71904D8002F8b6Bc66d9c48a6E", decimals: 6 },
      { symbol: "AVAX", name: "AVAX", address: undefined, decimals: 18 },
    ],
  },
] as const;

export function getThirdwebNetwork(chainId: number) {
  return THIRDWEB_PAYMENT_NETWORKS.find(({ chain }) => chain.id === chainId);
}

export function getThirdwebCurrency(chainId: number, symbol: string) {
  return getThirdwebNetwork(chainId)?.currencies.find((currency) => currency.symbol === symbol);
}
