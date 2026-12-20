export interface NftTrait {
  traitType: string;
  value: string;
}

export interface WalletNftItem {
  uid: string;
  chainId: string;
  chainLabel: string;
  contractAddress: string;
  tokenId: string;
  standard: 'ERC-721' | 'ERC-1155';
  balance: string;
  name: string;
  collectionName: string;
  symbol: string;
  description: string;
  imageUrl: string | null;
  explorerUrl: string;
  attributes: NftTrait[];
}

export interface WalletNftChainStatus {
  id: string;
  label: string;
  count: number;
  ok: boolean;
}

export interface WalletNftsResponse {
  address: string;
  chain: string;
  total: number;
  nfts: WalletNftItem[];
  chains: WalletNftChainStatus[];
  supportedChains: { id: string; label: string }[];
  fetchedAtMs: number;
}
