export interface AuthUser {
  username: string;
  displayName?: string;
  email?: string;
  roleTitle?: string;
  envManaged?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AuthStatus {
  configured: boolean;
  envPasscodeActive: boolean;
  allowSignUp?: boolean;
  usernameHint?: string;
}

export type ConnectionMode = 'api' | 'rest';

export type ExpiredMode = 'rem' | 'ntf' | 'remc' | 'ntfc';

export type VoucherUserMode = 'up' | 'vc'; // up = Username & Password, vc = Username = Password

export type VoucherCharset = 'abcd' | 'ABCD' | 'aBcD' | '1234' | 'a1b2' | 'A1B2';

export type VoucherTemplateStyle =
  | 'qr'
  | 'classic'
  | 'compact'
  | 'thermal'
  | 'banner'
  | 'ticket'
  | 'minimal'
  | 'hospitality';

export type VoucherLayoutType =
  | 'card-qr'
  | 'classic-box'
  | 'header-banner'
  | 'ticket-stub'
  | 'thermal-roll'
  | 'compact-grid'
  | 'minimal-mono'
  | 'hospitality-pass';

export type VoucherHeaderStyle = 'plain' | 'tinted' | 'solid';
export type VoucherBorderStyle = 'solid' | 'dashed' | 'dotted' | 'double';
export type VoucherRadiusStyle = 'sharp' | 'subtle' | 'rounded';
export type VoucherDensity = 'compact' | 'normal' | 'spacious';

export interface CustomVoucherTemplate {
  id: string;
  name: string;
  description: string;
  isBuiltin?: boolean;
  layout: VoucherLayoutType;
  columns: 1 | 2 | 3 | 4;
  accentColor: string;
  headerStyle: VoucherHeaderStyle;
  borderStyle: VoucherBorderStyle;
  radius: VoucherRadiusStyle;
  density: VoucherDensity;
  qrSize: number;
  codeSize: 'sm' | 'md' | 'lg';
  ssidLabel: string;
  brandTitle: string;
  headerNote: string;
  footerNote: string;
  logoDataUrl?: string;
  showLogo?: boolean;
  logoSize?: number;
  showQr: boolean;
  showPrice: boolean;
  showRateLimit: boolean;
  showValidity: boolean;
  showProfile: boolean;
  showSerial: boolean;
}

export type IpBindingType = 'regular' | 'bypassed' | 'blocked';

export interface RouterSession {
  id: string;
  sessionName: string;
  mode: ConnectionMode;
  host: string;
  port: number;
  username: string;
  password?: string;
  hasPassword?: boolean;
  useTls: boolean;
  hotspotName: string;
  dnsName: string;
  currency: string;
  trafficInterface: string;
  liveReport: boolean;
  boardHint?: string;
  versionHint?: string;
  lastConnectedAt?: string;
}

export interface SystemResource {
  identity: string;
  boardName: string;
  version: string;
  architecture: string;
  cpuCount: number;
  cpuFrequency: number;
  cpuLoad: number;
  freeMemory: number;
  totalMemory: number;
  freeHddSpace: number;
  totalHddSpace: number;
  uptime: string;
  voltage?: string;
  temperature?: string;
}

export interface RouterInterface {
  id: string;
  name: string;
  defaultName?: string;
  type: string;
  macAddress: string;
  running: boolean;
  disabled: boolean;
  slave?: boolean;
  bridge?: string;
  mtu?: number;
  actualMtu?: number;
  l2mtu?: number;
  comment?: string;
  rxByte: number;
  txByte: number;
  rxPacket: number;
  txPacket: number;
  rxBitsPerSecond: number;
  txBitsPerSecond: number;
  rxErrors?: number;
  txErrors?: number;
  rxDrops?: number;
  txDrops?: number;
  linkDowns: number;
  lastLinkUpTime?: string;
  lastLinkDownTime?: string;
  isEthernet?: boolean;
  linkStatus?: string;
  cableStatus?: 'connected' | 'unplugged' | 'disabled' | 'virtual' | 'degraded';
  speed?: string;
  fullDuplex?: boolean;
  autoNegotiation?: string;
  advertising?: string;
  linkPartnerAdvertising?: string;
  poeOut?: string;
  sfpModulePresent?: boolean;
  sfpType?: string;
  sfpVendorName?: string;
  sfpTemperature?: string;
  sfpRxPower?: string;
  sfpTxPower?: string;
}

export interface CablePairStatus {
  pair: string;
  status: string;
  distanceMeters?: number;
}

export interface CableTestResult {
  interfaceName: string;
  supported: boolean;
  status: string;
  cablePairsRaw: string;
  pairs: CablePairStatus[];
  rate?: string;
  fullDuplex?: boolean;
  autoNegotiation?: string;
  linkPartnerAdvertising?: string;
  sfpModulePresent?: boolean;
  sfpType?: string;
  sfpVendorName?: string;
  sfpTemperature?: string;
  sfpRxPower?: string;
  sfpTxPower?: string;
  checkedAt: string;
  note?: string;
}

export interface WanCandidate {
  name: string;
  type: string;
  running: boolean;
  reason: string;
}

export interface TrafficSample {
  timestamp: number;
  timeLabel: string;
  interfaceName: string;
  rxBps: number;
  txBps: number;
  rxPps: number;
  txPps: number;
}

export interface HotspotProfile {
  id: string;
  name: string;
  addressPool: string;
  sharedUsers: number;
  rateLimit: string;
  parentQueue: string;
  expiredMode: ExpiredMode;
  validity: string;
  price: number;
  sellingPrice: number;
  lockUser: boolean;
  lockServer: boolean;
  onLoginScript: string;
  onLogoutScript: string;
  userCount: number;
  activeCount: number;
}

export interface HotspotUser {
  id: string;
  server: string;
  name: string;
  password: string;
  profile: string;
  macAddress: string;
  uptime: string;
  limitUptime: string;
  limitBytesTotal: number;
  bytesIn: number;
  bytesOut: number;
  comment: string;
  disabled: boolean;
  createdAt: string;
  activatedAt?: string;
  expiresAt?: string;
}

export interface ActiveSession {
  id: string;
  server: string;
  user: string;
  address: string;
  macAddress: string;
  uptime: string;
  sessionTimeLeft: string;
  idleTime: string;
  bytesIn: number;
  bytesOut: number;
  rxRate: number;
  txRate: number;
  loginBy: string;
  profile: string;
  startedAt?: string;
  expiresAt?: string;
}

export interface SimpleQueue {
  id: string;
  name: string;
  target: string;
  dst?: string;
  parent?: string;
  maxLimit: string;
  burstLimit: string;
  burstThreshold?: string;
  burstTime?: string;
  limitAt?: string;
  priority?: string;
  queueType?: string;
  packetMarks?: string;
  time?: string;
  rate: string;
  rxRateBps?: number;
  txRateBps?: number;
  bytes: string;
  packets: string;
  queuedBytes?: string;
  dropped?: string;
  dynamic?: boolean;
  invalid?: boolean;
  disabled: boolean;
  comment?: string;
}

export interface QueueTreeEntry {
  id: string;
  name: string;
  parent: string;
  packetMark: string;
  queueType: string;
  priority: number;
  limitAt: string;
  maxLimit: string;
  burstLimit: string;
  burstThreshold: string;
  burstTime: string;
  rate: string;
  rateBps?: number;
  bytes: string;
  packets: string;
  queuedBytes?: string;
  dropped: string;
  invalid?: boolean;
  disabled: boolean;
  comment?: string;
}

export interface QueueTypeEntry {
  id: string;
  name: string;
  kind: string;
  pcqRate?: string;
  pcqLimit?: string;
  pcqTotalLimit?: string;
  pcqClassifier?: string;
  pcqBurstRate?: string;
  pcqBurstThreshold?: string;
  pcqBurstTime?: string;
  pfifoLimit?: string;
  bfifoLimit?: string;
  sfqPerturb?: string;
  sfqAllot?: string;
  isDefault?: boolean;
}

export interface FullQueuesPayload {
  simpleQueues: SimpleQueue[];
  queueTrees: QueueTreeEntry[];
  queueTypes: QueueTypeEntry[];
}

export interface IpBinding {
  id: string;
  macAddress: string;
  address: string;
  toAddress: string;
  server: string;
  type: IpBindingType;
  comment: string;
  disabled: boolean;
}

export interface ArpEntry {
  id: string;
  address: string;
  macAddress: string;
  interfaceName: string;
  dynamic: boolean;
  complete: boolean;
  disabled: boolean;
  comment: string;
}

export interface DhcpLease {
  id: string;
  address: string;
  macAddress: string;
  clientId: string;
  hostName: string;
  server: string;
  status: string;
  expiresAfter: string;
  lastSeen: string;
  dynamic: boolean;
  disabled: boolean;
  comment: string;
}

export interface SalesReportEntry {
  id: string;
  date: string;
  time: string;
  username: string;
  profile: string;
  price: number;
  sellingPrice: number;
  comment: string;
  serverName: string;
  source?: 'script' | 'used-voucher' | 'saved';
}

export interface GeneratedVoucherEntry {
  id: string;
  username: string;
  profile: string;
  price: number;
  sellingPrice: number;
  comment: string;
  serverName: string;
  generatedDate: string;
  generatedTime: string;
  used?: boolean;
  usedDate?: string;
  usedTime?: string;
}

export interface SalesReportSummary {
  todayDate: string;
  monthKey: string;
  todayRevenue: number;
  todayCount: number;
  monthRevenue: number;
  monthCount: number;
  totalRevenue: number;
  totalCost: number;
  netMargin: number;
  totalCount: number;
  generatedRevenue: number;
  generatedCost: number;
  generatedCount: number;
  todayGeneratedRevenue: number;
  todayGeneratedCount: number;
  monthGeneratedRevenue: number;
  monthGeneratedCount: number;
  unusedRevenue: number;
  unusedCount: number;
}

export interface RouterLogEntry {
  id: string;
  time: string;
  topics: string;
  message: string;
}

export interface GenerateUsersPayload {
  qty: number;
  server: string;
  userMode: VoucherUserMode;
  nameLength: number;
  prefix: string;
  charset: VoucherCharset;
  profile: string;
  timeLimit: string;
  dataLimitMb: number;
  comment: string;
}

export interface VoucherTemplateConfig {
  activeTemplateId: string;
  brandTitle: string;
  ssidLabel: string;
  headerNote: string;
  footerNote: string;
  templateStyle: VoucherTemplateStyle;
  showQr: boolean;
  showPrice: boolean;
  showRateLimit: boolean;
  showValidity: boolean;
  showProfile: boolean;
  showSerial: boolean;
}

export interface PppoeProfile {
  id: string;
  name: string;
  localAddress: string;
  remoteAddress: string;
  dnsServer: string;
  rateLimit: string;
  onlyOne: string;
  useEncryption: string;
  changeTcpMss: string;
  parentQueue: string;
  comment: string;
}

export interface PppoeSecret {
  id: string;
  name: string;
  password: string;
  service: string;
  profile: string;
  callerId: string;
  localAddress: string;
  remoteAddress: string;
  routes: string;
  limitBytesIn: number;
  limitBytesOut: number;
  lastLoggedOut: string;
  lastCallerId: string;
  comment: string;
  disabled: boolean;
}

export interface PppoeActiveSession {
  id: string;
  name: string;
  service: string;
  callerId: string;
  address: string;
  uptime: string;
  encoding: string;
  sessionId: string;
  limitBytesIn: number;
  limitBytesOut: number;
  rxByte: number;
  txByte: number;
  rxBitsPerSecond: number;
  txBitsPerSecond: number;
  radius: boolean;
  comment: string;
}

export interface PppoeServer {
  id: string;
  serviceName: string;
  interfaceName: string;
  maxMtu: number;
  maxMru: number;
  keepaliveTimeout: string;
  defaultProfile: string;
  oneSessionPerHost: boolean;
  authentication: string;
  disabled: boolean;
}

export interface IpPool {
  id: string;
  name: string;
  ranges: string;
  nextPool?: string;
}

export interface IpPoolConsumer {
  kind: 'dhcp' | 'hotspot' | 'hotspot-profile' | 'ppp-profile';
  name: string;
  detail?: string;
}

export interface IpPoolRangeSegment {
  raw: string;
  startIp: string;
  endIp: string;
  startInt: number;
  endInt: number;
  size: number;
}

export interface TrackedIpPool {
  id: string;
  name: string;
  ranges: string;
  nextPool: string;
  segments: IpPoolRangeSegment[];
  totalCapacity: number;
  usedCount: number;
  availableCount: number;
  utilizationPct: number;
  dhcpBoundCount: number;
  dhcpStaticCount: number;
  dhcpWaitingCount: number;
  hotspotActiveCount: number;
  hotspotBypassedCount: number;
  poolUsedCount: number;
  conflictCount: number;
  consumers: IpPoolConsumer[];
  status: 'healthy' | 'warning' | 'critical' | 'empty';
}

export interface DhcpServerInfo {
  id: string;
  name: string;
  interfaceName: string;
  addressPool: string;
  leaseTime: string;
  disabled: boolean;
  authoritative: string;
}

export interface HotspotServerInfo {
  id: string;
  name: string;
  interfaceName: string;
  addressPool: string;
  profile: string;
  disabled: boolean;
}

export interface IpPoolAllocationEntry {
  id: string;
  address: string;
  ipInt: number;
  poolName: string;
  source: 'dhcp' | 'hotspot' | 'dhcp+hotspot' | 'pool-used';
  macAddress: string;
  hostName: string;
  username: string;
  ownerInfo: string;
  dhcpServer: string;
  dhcpStatus: string;
  leaseId: string;
  dynamic: boolean;
  disabled: boolean;
  blocked: boolean;
  hotspotServer: string;
  hotspotHostId: string;
  hotspotActiveId: string;
  hotspotState: 'authorized' | 'bypassed' | 'pending' | '';
  expiresAfter: string;
  uptime: string;
  lastSeen: string;
  bytesIn: number;
  bytesOut: number;
  comment: string;
}

export interface IpPoolTrackerData {
  pools: TrackedIpPool[];
  allocations: IpPoolAllocationEntry[];
  dhcpServers: DhcpServerInfo[];
  hotspotServers: HotspotServerInfo[];
  summary: {
    totalPools: number;
    totalCapacity: number;
    totalUsed: number;
    totalAvailable: number;
    overallUtilizationPct: number;
    dhcpBoundCount: number;
    dhcpStaticCount: number;
    hotspotActiveCount: number;
    hotspotHostCount: number;
    conflictCount: number;
    warningPoolsCount: number;
    criticalPoolsCount: number;
  };
  sampledAt: string;
}

export interface HotspotServerProfile {
  id: string;
  name: string;
  hotspotAddress: string;
  dnsName: string;
  htmlDirectory: string;
  loginBy: string[];
  httpCookieLifetime: string;
  macCookieEnabled: boolean;
  cookieEnabled: boolean;
  useRadius: boolean;
  serverNames: string[];
}

export interface HotspotCookie {
  id: string;
  user: string;
  macAddress: string;
  domain: string;
  expiresIn: string;
  macCookie: boolean;
}

export interface RouterOverview {
  resource: SystemResource;
  interfaces: RouterInterface[];
  activeCount: number;
  userCount: number;
  profileCount: number;
  pppoeActiveCount?: number;
  pppoeSecretCount?: number;
  macCookieCount?: number;
  detectedDnsName?: string;
  detectedWanInterface?: string;
  wanMethod?: string;
  wanCandidates?: WanCandidate[];
  hotspotServerProfiles?: HotspotServerProfile[];
  todayRevenue: number;
  monthRevenue: number;
  generatedRevenue?: number;
  generatedCount?: number;
  logs: RouterLogEntry[];
  mode: ConnectionMode;
}

export interface PingReplyRow {
  seq: number;
  host: string;
  size: number;
  ttl: number | null;
  time: string;
  rttMs: number | null;
  status: string;
}

export interface PingDiagnosticResult {
  target: string;
  interfaceName?: string;
  sent: number;
  received: number;
  packetLossPct: number;
  minRttMs: number | null;
  avgRttMs: number | null;
  maxRttMs: number | null;
  replies: PingReplyRow[];
  durationMs: number;
}

export interface TracerouteHopRow {
  hop: number;
  address: string;
  loss: string;
  sent: number;
  last: string;
  avg: string;
  best: string;
  worst: string;
  avgMs: number | null;
  status: string;
}

export interface TracerouteDiagnosticResult {
  target: string;
  interfaceName?: string;
  reachedTarget: boolean;
  hopCount: number;
  hops: TracerouteHopRow[];
  durationMs: number;
}

export type OvpnMode = 'ip' | 'ethernet';
export type OvpnProtocol = 'tcp' | 'udp';

export interface OvpnServerConfig {
  enabled: boolean;
  port: number;
  mode: OvpnMode;
  protocol: OvpnProtocol;
  defaultProfile: string;
  certificate: string;
  requireClientCertificate: boolean;
  auth: string;
  cipher: string;
  netmask: number;
  macAddress: string;
  keepaliveTimeout: string;
  maxMtu: number;
  tlsVersion: string;
  redirectGateway?: string;
  pushRoutes?: string;
  dnsServer?: string;
}

export interface OvpnServerBinding {
  id: string;
  name: string;
  user: string;
  clientAddress: string;
  mtu: number;
  running: boolean;
  disabled: boolean;
  dynamic: boolean;
  comment: string;
  rxByte: number;
  txByte: number;
  rxBitsPerSecond: number;
  txBitsPerSecond: number;
}

export interface OvpnClientInterface {
  id: string;
  name: string;
  connectTo: string;
  port: number;
  mode: OvpnMode;
  protocol: OvpnProtocol;
  user: string;
  password: string;
  profile: string;
  certificate: string;
  verifyServerCertificate: boolean;
  auth: string;
  cipher: string;
  addDefaultRoute: boolean;
  routeNopull: boolean;
  usePeerDns: boolean;
  running: boolean;
  disabled: boolean;
  comment: string;
  rxByte: number;
  txByte: number;
  rxBitsPerSecond: number;
  txBitsPerSecond: number;
}

export interface OvpnActiveSession {
  id: string;
  name: string;
  service: string;
  callerId: string;
  address: string;
  uptime: string;
  encoding: string;
  sessionId: string;
  limitBytesIn: number;
  limitBytesOut: number;
  rxByte: number;
  txByte: number;
  rxBitsPerSecond: number;
  txBitsPerSecond: number;
  radius: boolean;
  comment: string;
}

export interface RouterCertificate {
  id: string;
  name: string;
  commonName: string;
  fingerprint: string;
  keySize: string;
  daysValid: number;
  invalidAfter: string;
  trusted: boolean;
  ca: boolean;
  privateKey: boolean;
  keyUsage: string;
}

export interface OvpnOverviewData {
  server: OvpnServerConfig;
  bindings: OvpnServerBinding[];
  clients: OvpnClientInterface[];
  secrets: PppoeSecret[];
  active: OvpnActiveSession[];
  profiles: PppoeProfile[];
  pools: IpPool[];
  certificates: RouterCertificate[];
}
