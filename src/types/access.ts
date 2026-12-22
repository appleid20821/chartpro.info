export type EffectiveTier = 'free' | 'trial' | 'premium';

export type AccessGrantReason =
  | 'admin'
  | 'manual_premium'
  | 'token_gate'
  | 'trial'
  | 'free';

export interface PublicTokenGateInfo {
  enabled: boolean;
  chainId: string;
  chainLabel: string;
  contractAddress: string;
  tokenSymbol: string;
  tokenDecimals: number;
  minAmount: number;
  checkIntervalMinutes: number;
  lastHourlyCheckAtMs: number | null;
}

export type SiteFeatureId =
  | 'deep_history_3m'
  | 'range_backtest'
  | 'dex_trending'
  | 'unlimited_scripts'
  | 'pine_editor'
  | 'indicators'
  | 'strategy_settings'
  | 'strategy_optimizer'
  | 'bar_replay'
  | 'price_alerts'
  | 'volume_alerts'
  | 'forex_markets'
  | 'wallet_nft'
  | 'chat_room'
  | 'multi_chart_pro';

export type SiteFeatureAccessMode = 'free' | 'vip';

export type UserFeatureOverride = 'allow' | 'deny';
export type UserFeatureOverrideInput = 'inherit' | 'allow' | 'deny';
export type UserFeatureOverridesMap = Partial<Record<SiteFeatureId, UserFeatureOverride>>;

export type SiteFeatureCategory = 'backtest' | 'chart' | 'markets' | 'alerts' | 'community';

export interface SiteFeatureGateItem {
  id: SiteFeatureId;
  label: string;
  description: string;
  category: SiteFeatureCategory;
  defaultAccess: SiteFeatureAccessMode;
  manualAccess: SiteFeatureAccessMode;
  timedAccess: SiteFeatureAccessMode | null;
  timedEndsAtMs: number | null;
  effectiveAccess: SiteFeatureAccessMode;
  updatedAtMs: number | null;
}

export interface WorkspaceTabLimitsConfig {
  freeMaxTabs: number;
  vipMaxTabs: number;
}

export interface SiteFeaturePolicyPayload {
  chatMenuEnabled: boolean;
  tabLimits: WorkspaceTabLimitsConfig;
  features: SiteFeatureGateItem[];
}

export interface UserAccessStatus {
  email: string | null;
  walletAddress: string | null;
  isAdmin: boolean;
  isOwnerAdmin: boolean;
  adminVia: 'owner' | 'email' | 'wallet' | null;
  walletCanVerifyAdmin: boolean;
  effectiveTier: EffectiveTier;
  hasPremium: boolean;
  reason: AccessGrantReason;
  trialStartedAtMs: number | null;
  trialEndsAtMs: number | null;
  trialDaysRemaining: number;
  manualTier: 'auto' | 'free' | 'premium';
  manualPremiumEndsAtMs: number | null;
  walletTokenBalance: number | null;
  walletMeetsTokenGate: boolean;
  walletLastCheckedAtMs: number | null;
  tokenGate: PublicTokenGateInfo;
  chatMenuEnabled: boolean;
  tabLimits?: WorkspaceTabLimitsConfig;
  featureGates: Record<SiteFeatureId, SiteFeatureAccessMode>;
  featureOverrides?: UserFeatureOverridesMap;
}

export interface AdminUserRecord {
  email: string;
  displayName: string;
  source: 'server' | 'firebase' | 'admin';
  firstSeenAtMs: number;
  lastSeenAtMs: number;
  trialEndsAtMs: number;
  trialDaysRemaining: number;
  manualTier: 'auto' | 'free' | 'premium';
  manualPremiumEndsAtMs: number | null;
  effectiveTier: EffectiveTier;
  reason: AccessGrantReason;
  linkedWallets: string[];
  walletMeetsTokenGate: boolean;
  note: string;
  hasServerPassword?: boolean;
  emailVerified?: boolean;
  passwordUpdatedAtMs?: number | null;
  featureOverrides?: UserFeatureOverridesMap;
}

export interface AuthMailSupportSettingsView {
  registrationEnabled: boolean;
  registrationClosedMessage: string;
  requireEmailVerification: boolean;
  gmailOnlyRegistration: boolean;
  smtpConfigured: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpFrom: string;
  hasSmtpPassword: boolean;
  smtpFromEnv: boolean;
  supportBotEnabled: boolean;
  supportBotConfigured: boolean;
  supportBotChatId: string;
  supportBotFromEnv: boolean;
  lastSupportNotifyAtMs: number | null;
  lastSupportNotifyError: string | null;
  updatedAtMs: number | null;
}

export interface AuthMailSupportPatch {
  registrationEnabled?: boolean;
  registrationClosedMessage?: string;
  requireEmailVerification?: boolean;
  gmailOnlyRegistration?: boolean;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  smtpPassword?: string;
  clearSmtpPassword?: boolean;
  smtpFrom?: string;
  supportBotEnabled?: boolean;
  supportBotToken?: string;
  clearSupportBotToken?: boolean;
  supportBotChatId?: string;
}

export interface AdminPasswordResetResult {
  email: string;
  displayName: string;
  tempPassword: string;
  emailed: boolean;
  emailError: string | null;
}

export interface AdminWalletRecord {
  address: string;
  walletName: string;
  brand: string;
  linkedEmail: string | null;
  connectedAtMs: number;
  lastSeenAtMs: number;
  tokenBalance: number | null;
  tokenBalanceRaw: string | null;
  meetsTokenGate: boolean;
  lastCheckedAtMs: number | null;
  lastCheckError: string | null;
}

export interface TokenGateChainOption {
  id: string;
  label: string;
}

export interface AdminEntryRecord {
  type: 'email' | 'wallet';
  value: string;
  label: string;
  addedBy: string;
  addedAtMs: number;
}

export interface AdminDashboardPayload {
  adminEmail: string;
  currentAdminActor: string;
  admins: {
    ownerEmail: string;
    emails: AdminEntryRecord[];
    wallets: AdminEntryRecord[];
  };
  users: AdminUserRecord[];
  wallets: AdminWalletRecord[];
  tokenGate: PublicTokenGateInfo;
  supportedChains: TokenGateChainOption[];
  nextHourlyCheckAtMs: number;
  sitePolicy: SiteFeaturePolicyPayload;
  stats: {
    totalUsers: number;
    premiumUsers: number;
    trialUsers: number;
    freeUsers: number;
    totalWallets: number;
    qualifiedWallets: number;
    totalAdmins: number;
  };
}

export type AdminApiCategory = 'forex' | 'cex' | 'dex' | 'alerts' | 'auth';

export interface AdminApiHealth {
  status: 'online' | 'offline' | 'error' | 'unconfigured';
  statusCode: number | null;
  latencyMs: number | null;
  checkedAtMs: number;
  message: string;
}

export interface AdminApiItem {
  id: string;
  name: string;
  category: AdminApiCategory;
  endpointHost: string;
  defaultBaseUrl: string;
  baseUrl: string;
  customBaseUrl: string;
  description: string;
  authMode: 'none' | 'optional_env' | 'config_file';
  envVars: string[];
  secretConfigured: boolean;
  secretStatusText: string;
  hasStoredSecret: boolean;
  secretMasked: string;
  secretSource: 'admin' | 'env' | 'none';
  accountId: string;
  envMode: 'practice' | 'live';
  authHeaderName: string;
  enabled: boolean;
  timeoutMs: number;
  cacheTtlSec: number;
  note: string;
  updatedAtMs: number | null;
  health: AdminApiHealth | null;
}

export interface AdminApiUpdatePatch {
  enabled?: boolean;
  timeoutMs?: number;
  cacheTtlSec?: number;
  note?: string;
  customBaseUrl?: string;
  resetBaseUrl?: boolean;
  apiKey?: string;
  clearApiKey?: boolean;
  accountId?: string;
  envMode?: 'practice' | 'live';
  authHeaderName?: string;
}

export interface AdminIranProxyStatus {
  enabled: boolean;
  configured: boolean;
  proxyMasked: string;
  proxyHost: string;
  proxyPort: number | null;
  hasAuth: boolean;
  note: string;
  updatedAtMs: number | null;
  lastTest: {
    ok: boolean;
    statusCode: number | null;
    latencyMs: number | null;
    usedProxy: boolean;
    testedAtMs: number;
    message: string;
  } | null;
}

export interface AdminIranProxyUpdateInput {
  enabled?: boolean;
  proxyUrl?: string;
  clearProxy?: boolean;
  note?: string;
}

export interface AdminIranProxyTestResult {
  ok: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  usedProxy: boolean;
  testedAtMs: number;
  message: string;
}

export interface AdminSavedScriptRecord {
  id: string;
  name: string;
  description: string;
  code: string;
  ownerId: string;
  ownerEmail: string;
  ownerName: string;
  source: 'server' | 'cloud';
  createdAtMs: number;
  updatedAtMs: number;
}

export interface BackupScheduleConfig {
  frequency: 'disabled' | '1h' | '6h' | '24h' | '7d';
  lastBackupAtMs: number | null;
  autoDriveSync: boolean;
  backupMode?: 'data' | 'full';
  autoTelegramSync?: boolean;
  telegramChatId?: string;
  telegramBotTokenConfigured?: boolean;
  telegramBotTokenMasked?: string;
  telegramLastSentAtMs?: number | null;
  telegramLastError?: string | null;
}

export interface BackupArchiveMeta {
  id: string;
  filename: string;
  timestamp: number;
  label: string;
  sizeBytes: number;
  type: 'data' | 'full';
  fileCount?: number;
}

export interface SiteSeoSettings {
  siteName: string;
  siteTagline: string;
  metaTitle: string;
  metaDescription: string;
  metaKeywords: string[];
  canonicalUrl: string;
  ogImageUrl: string;
  googleSiteVerification: string;
  robotsIndex: boolean;
  htmlLang: 'fa' | 'en';
  author: string;
  updatedAtMs: number | null;
}

export interface SshDeployConfigInput {
  domain: string;
  includeWww?: boolean;
  host: string;
  port: number;
  username: string;
  password?: string;
  useSavedPassword?: boolean;
  saveConfig?: boolean;
  mode?: 'install' | 'update';
  backupToRoot?: boolean;
  appPort?: number;
  installDir?: string;
  enableSsl?: boolean;
  sslEmail?: string;
  includeCurrentData?: boolean;
}

export interface SavedSshConfigView {
  configured: boolean;
  domain: string;
  includeWww: boolean;
  host: string;
  port: number;
  username: string;
  hasSavedPassword: boolean;
  appPort: number;
  installDir: string;
  enableSsl: boolean;
  sslEmail: string;
  updatedAtMs: number | null;
}

export interface SshTestResult {
  ok: boolean;
  host: string;
  port: number;
  username: string;
  osPrettyName: string;
  ramMb: number | null;
  diskFree: string;
  nodeVersion: string | null;
  nginxInstalled: boolean;
  pm2Installed: boolean;
  certbotInstalled: boolean;
  isRootOrSudo: boolean;
  dnsResolvedIps: string[];
  dnsMatchesHost: boolean;
  checkedAtMs: number;
}

export type SshDeployStepId =
  | 'package'
  | 'connect'
  | 'backup'
  | 'prereqs'
  | 'upload'
  | 'build'
  | 'pm2'
  | 'nginx'
  | 'ssl';

export interface SshDeployStepState {
  id: SshDeployStepId;
  label: string;
  status: 'pending' | 'running' | 'done' | 'warning' | 'error' | 'skipped';
  detail?: string;
}

export interface SshDeployJobStatus {
  jobId: string;
  mode?: 'install' | 'update';
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  domain: string;
  host: string;
  port: number;
  appPort: number;
  installDir: string;
  enableSsl: boolean;
  startedAtMs: number;
  finishedAtMs: number | null;
  siteUrl: string | null;
  sslActive: boolean;
  backupPath?: string | null;
  backupSizeText?: string | null;
  error: string | null;
  steps: SshDeployStepState[];
  logs: string[];
}

export type DebugLogSource = 'server' | 'http' | 'client';
export type DebugLogLevel = 'info' | 'warn' | 'error' | 'debug';

export interface DebugLogEntry {
  id: string;
  ts: number;
  source: DebugLogSource;
  level: DebugLogLevel;
  category?: string;
  message: string;
  detail?: string;
}

export interface DebugConsoleState {
  enabled: boolean;
  entries: DebugLogEntry[];
}

export type PineScriptVersion = 2 | 3 | 4 | 5 | 6;
export type PineScriptKind = 'strategy' | 'indicator';
export type PineCatalogStatus = 'draft' | 'published';
export type PineAccessTier = 'free' | 'vip';

export interface PineCatalogScript {
  id: string;
  name: string;
  description: string;
  category: string;
  kind: PineScriptKind;
  pineVersion: PineScriptVersion;
  status: PineCatalogStatus;
  accessTier: PineAccessTier;
  code: string;
  author: string;
  sourceLabel?: string;
  sourceUrl?: string;
  recommendedTimeframe?: string;
  lastTestOk?: boolean | null;
  lastTestError?: string | null;
  lastTestSummary?: string | null;
  lastTestedAtMs?: number | null;
  locked?: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PineLibraryRecord {
  id: string;
  importPath: string; // e.g. "TradingView/ta/8" or "ETHLab/SMC/1"
  name: string;
  description: string;
  pineVersion: PineScriptVersion;
  author: string;
  code: string;
  enabled: boolean;
  builtIn?: boolean;
  exportedFunctions?: string[];
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PineCatalogAdminPayload {
  scripts: PineCatalogScript[];
  libraries: PineLibraryRecord[];
}

export type OptimizerObjective =
  | 'netProfit'
  | 'winRate'
  | 'profitFactor'
  | 'payoffRatio'
  | 'recoveryFactor';

export interface OptimizerParamInput {
  id: string;
  label: string;
  varName: string;
  kind: 'int' | 'float' | 'bool' | 'string' | 'source' | 'color';
  options?: string[];
  min: number;
  max: number;
  step: number;
}

export interface OptimizerTrialResult {
  trialIndex: number;
  params: Record<string, number | boolean | string>;
  netProfit: number;
  netProfitPct: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  winRate: number;
  profitFactor: number;
  payoffRatio: number;
  recoveryFactor: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  grossProfit: number;
  grossLoss: number;
  score: number;
}

export interface OptimizerServerHardwareInfo {
  logicalCores: number;
  cgroupCpuLimit: number | null;
  effectiveCores: number;
  recommendedWorkers: number;
  maxWorkers: number;
  cpuModel: string;
  totalMemoryMb: number;
  availableMemoryMb: number;
  sharedMemorySupported: boolean;
}

export interface OptimizerJobStatus {
  jobId: string;
  status: 'fetching' | 'running' | 'completed' | 'cancelled' | 'failed';
  symbol: string;
  interval: string;
  candleCount: number;
  requestedCandles: number;
  objective: OptimizerObjective;
  minTrades: number;
  unlimited: boolean;
  totalPlannedTrials: number;
  completedTrials: number;
  remainingTrials: number;
  uniqueSpaceSize: number;
  trialsPerSec: number;
  etaSec: number | null;
  startedAtMs: number;
  finishedAtMs: number | null;
  durationMs: number;
  error: string | null;
  bestResult: OptimizerTrialResult | null;
  bestCode?: string | null;
  topResults: OptimizerTrialResult[];
  selectedParamMeta: Array<{
    id: string;
    label: string;
    varName: string;
    kind: 'int' | 'float' | 'bool' | 'string' | 'source' | 'color';
  }>;
  totalStoredResults: number;
  workerThreadsUsed?: number;
  detectedCpuCores?: number;
  executionMode?: 'multi_core' | 'single_core';
  telegramStatus?: {
    enabled: boolean;
    sent: boolean;
    ok?: boolean;
    error?: string;
  };
}

