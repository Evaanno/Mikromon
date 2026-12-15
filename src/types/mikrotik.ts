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
  type: string;
  macAddress: string;
  running: boolean;
  disabled: boolean;
  comment?: string;
  rxByte: number;
  txByte: number;
  rxPacket: number;
  txPacket: number;
  rxBitsPerSecond: number;
  txBitsPerSecond: number;
  linkDowns: number;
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
  maxLimit: string;
  burstLimit: string;
  rate: string;
  bytes: string;
  packets: string;
  disabled: boolean;
  comment?: string;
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

