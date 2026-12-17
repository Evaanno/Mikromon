import 'dotenv/config';
import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  buildBatchVoucherUsers,
  buildMikhmonOnLoginScript,
  computeExpiryDateTime,
  formatDateTime,
  normalizeRouterOsDateTime,
  parseDurationSeconds,
} from './server/routeros-helpers.ts';
import {
  runRouterOSBatch,
  runRouterOSCommand,
  validateRouterTarget,
} from './server/routeros-client.ts';
import {
  type StoredSession,
  addStoredAccount,
  addStoredSession,
  claimStoredAdminOnce,
  deleteStoredSession,
  findStoredAccount,
  getGeneratedVouchers,
  getSessionReports,
  getStoredAdmin,
  getStoredSession,
  getSupersededEnvPasscode,
  getVoucherCreatedDates,
  listStoredSessions,
  recordVoucherCreatedDates,
  removeUnusedGeneratedVouchers,
  setSupersededEnvPasscode,
  updateStoredAccount,
  updateStoredSession,
  upsertGeneratedVouchers,
  upsertUsedVoucherReports,
} from './server/storage.ts';
import type {
  ActiveSession,
  ArpEntry,
  CablePairStatus,
  CableTestResult,
  DhcpLease,
  DhcpServerInfo,
  GenerateUsersPayload,
  GeneratedVoucherEntry,
  HotspotCookie,
  HotspotProfile,
  HotspotServerInfo,
  HotspotServerProfile,
  HotspotUser,
  IpBinding,
  IpBindingType,
  IpPool,
  IpPoolAllocationEntry,
  IpPoolConsumer,
  IpPoolRangeSegment,
  IpPoolTrackerData,
  OvpnActiveSession,
  OvpnClientInterface,
  OvpnOverviewData,
  OvpnServerBinding,
  OvpnServerConfig,
  TrackedIpPool,
  PingDiagnosticResult,
  PingReplyRow,
  PppoeActiveSession,
  PppoeProfile,
  PppoeSecret,
  PppoeServer,
  QueueTreeEntry,
  QueueTypeEntry,
  RouterCertificate,
  RouterInterface,
  RouterLogEntry,
  RouterSession,
  SalesReportEntry,
  SalesReportSummary,
  SimpleQueue,
  SystemResource,
  TracerouteDiagnosticResult,
  TracerouteHopRow,
  WanCandidate,
} from './src/types/mikrotik.ts';

function sanitizeSession(s: StoredSession): RouterSession {
  const { password, ...rest } = s;
  return {
    ...rest,
    hasPassword: Boolean(password),
  };
}

function getConnParams(s: StoredSession) {
  return {
    host: s.host,
    port: s.port,
    username: s.username,
    password: s.password,
    useTls: s.useTls,
    mode: s.mode,
  };
}

function parseNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function parseBool(v: unknown): boolean {
  return v === true || v === 'true' || v === 'yes';
}

function parseRateTokenBps(raw: string): number {
  const clean = raw.trim().toLowerCase().replace(/bps$/, '');
  if (!clean) return 0;
  const match = clean.match(/^(-?\d+(?:\.\d+)?)\s*([kmg])?$/i);
  if (!match) return 0;
  const val = Number(match[1]);
  if (!Number.isFinite(val) || val < 0) return 0;
  const unit = (match[2] || '').toLowerCase();
  if (unit === 'k') return Math.round(val * 1_000);
  if (unit === 'm') return Math.round(val * 1_000_000);
  if (unit === 'g') return Math.round(val * 1_000_000_000);
  return Math.round(val);
}

function parseRouterOsRatePair(raw: unknown): { rxRate: number; txRate: number } {
  const text = String(raw ?? '').trim();
  if (!text) return { rxRate: 0, txRate: 0 };
  const [rxPart = '0', txPart = '0'] = text.split('/');
  return {
    rxRate: parseRateTokenBps(rxPart),
    txRate: parseRateTokenBps(txPart),
  };
}

interface ActiveByteSample {
  bytesIn: number;
  bytesOut: number;
  timestamp: number;
  rxRate: number;
  txRate: number;
}

const hotspotActiveRateCache = new Map<string, Map<string, ActiveByteSample>>();
const pppoeActiveRateCache = new Map<string, Map<string, ActiveByteSample>>();
const ovpnActiveRateCache = new Map<string, Map<string, ActiveByteSample>>();
const ovpnBindingRateCache = new Map<string, Map<string, ActiveByteSample>>();
const ovpnClientRateCache = new Map<string, Map<string, ActiveByteSample>>();

function computeCachedRates(
  cacheRoot: Map<string, Map<string, ActiveByteSample>>,
  sessionId: string,
  items: Array<{
    cacheKey: string;
    bytesIn: number;
    bytesOut: number;
    directRxBps?: number;
    directTxBps?: number;
  }>
): Map<string, { rxRate: number; txRate: number }> {
  let sessionCache = cacheRoot.get(sessionId);
  if (!sessionCache) {
    sessionCache = new Map<string, ActiveByteSample>();
    cacheRoot.set(sessionId, sessionCache);
  }
  const nowMs = Date.now();
  const seenKeys = new Set<string>();
  const out = new Map<string, { rxRate: number; txRate: number }>();

  for (const item of items) {
    seenKeys.add(item.cacheKey);
    const prev = sessionCache.get(item.cacheKey);
    const dt = prev ? (nowMs - prev.timestamp) / 1000 : 0;

    let deltaRx = 0;
    let deltaTx = 0;
    if (prev && dt >= 0.25 && dt <= 30) {
      if (item.bytesIn >= prev.bytesIn) deltaRx = Math.round(((item.bytesIn - prev.bytesIn) * 8) / dt);
      if (item.bytesOut >= prev.bytesOut) deltaTx = Math.round(((item.bytesOut - prev.bytesOut) * 8) / dt);
    }

    const dRx = item.directRxBps ?? 0;
    const dTx = item.directTxBps ?? 0;
    const rxRate = dRx > 0 ? dRx : prev && dt < 0.25 ? prev.rxRate : deltaRx;
    const txRate = dTx > 0 ? dTx : prev && dt < 0.25 ? prev.txRate : deltaTx;

    if (!prev || dt >= 0.25) {
      sessionCache.set(item.cacheKey, {
        bytesIn: item.bytesIn,
        bytesOut: item.bytesOut,
        timestamp: nowMs,
        rxRate,
        txRate,
      });
    }
    out.set(item.cacheKey, { rxRate, txRate });
  }

  for (const existingKey of Array.from(sessionCache.keys())) {
    if (!seenKeys.has(existingKey)) {
      sessionCache.delete(existingKey);
    }
  }
  return out;
}

function mapOvpnServerConfig(row?: Record<string, unknown>): OvpnServerConfig {
  const r = row || {};
  const protoRaw = String(r.protocol ?? 'tcp').trim().toLowerCase();
  const modeRaw = String(r.mode ?? 'ip').trim().toLowerCase();
  return {
    enabled: parseBool(r.enabled),
    port: parseNum(r.port, 1194),
    mode: modeRaw === 'ethernet' ? 'ethernet' : 'ip',
    protocol: protoRaw === 'udp' ? 'udp' : 'tcp',
    defaultProfile: String(r['default-profile'] ?? 'default'),
    certificate: String(r.certificate ?? 'none'),
    requireClientCertificate: parseBool(r['require-client-certificate']),
    auth: String(r.auth ?? 'sha1,md5,sha256,sha512'),
    cipher: String(r.cipher ?? 'aes128-cbc,aes192-cbc,aes256-cbc,aes128-gcm,aes256-gcm'),
    netmask: parseNum(r.netmask, 24),
    macAddress: String(r['mac-address'] ?? ''),
    keepaliveTimeout: String(r['keepalive-timeout'] ?? '60'),
    maxMtu: parseNum(r['max-mtu'], 1500),
    tlsVersion: String(r['tls-version'] ?? 'any'),
    redirectGateway: String(r['redirect-gateway'] ?? 'disabled'),
    pushRoutes: String(r['push-routes'] ?? ''),
    dnsServer: String(r['dns-server'] ?? ''),
  };
}

function buildQueueLookup(queueRows: Array<Record<string, unknown>>) {
  const byName = new Map<string, Record<string, unknown>>();
  const byIp = new Map<string, Record<string, unknown>>();
  for (const qr of queueRows) {
    if (parseBool(qr.disabled)) continue;
    const qName = String(qr.name ?? '').trim().toLowerCase();
    if (qName) byName.set(qName, qr);
    const rawTarget = String(qr.target ?? '').trim();
    if (rawTarget) {
      for (const part of rawTarget.split(',')) {
        const ipOnly = part.trim().replace(/\/32$/, '');
        if (ipOnly && !ipOnly.includes('/')) {
          byIp.set(ipOnly, qr);
        }
      }
    }
  }
  return { byName, byIp };
}

function routerOsCipherToOpenVpn(cipherList: string): string {
  const first = cipherList
    .split(',')
    .map((c) => c.trim().toLowerCase())
    .find(Boolean);
  if (!first) return 'AES-256-GCM';
  if (first.includes('aes256-gcm')) return 'AES-256-GCM';
  if (first.includes('aes192-gcm')) return 'AES-192-GCM';
  if (first.includes('aes128-gcm')) return 'AES-128-GCM';
  if (first.includes('aes256')) return 'AES-256-CBC';
  if (first.includes('aes192')) return 'AES-192-CBC';
  if (first.includes('aes128')) return 'AES-128-CBC';
  if (first.includes('blowfish')) return 'BF-CBC';
  return 'AES-256-CBC';
}

function routerOsAuthToOpenVpn(authList: string): string {
  const tokens = authList
    .split(',')
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.includes('sha256')) return 'SHA256';
  if (tokens.includes('sha512')) return 'SHA512';
  if (tokens.includes('sha1')) return 'SHA1';
  if (tokens.includes('md5')) return 'MD5';
  return 'SHA256';
}

function sanitizeOvpnDirectiveLine(val: unknown): string {
  return String(val ?? '')
    .replace(/[\r\n\0]/g, ' ')
    .trim();
}

function isPhysicalInterfaceType(type: string): boolean {
  const lower = type.trim().toLowerCase();
  return (
    lower === 'ether' ||
    lower === 'sfp' ||
    lower === 'sfp-sfpplus' ||
    lower.startsWith('wlan') ||
    lower.startsWith('wifi') ||
    lower === 'lte'
  );
}

function mapRouterOSInterfaces(rows: Array<Record<string, unknown>>): RouterInterface[] {
  return rows.map((r, idx) => {
    const type = String(r.type ?? 'ether');
    const running = parseBool(r.running);
    const disabled = parseBool(r.disabled);
    const rxErrors = parseNum(r['rx-error'] ?? r['rx-errors']);
    const txErrors = parseNum(r['tx-error'] ?? r['tx-errors']);
    const rxDrops = parseNum(r['rx-drop'] ?? r['rx-drops']);
    const txDrops = parseNum(r['tx-drop'] ?? r['tx-drops']);
    const isEthernet = type.toLowerCase() === 'ether';

    let cableStatus: RouterInterface['cableStatus'];
    if (disabled) {
      cableStatus = 'disabled';
    } else if (!isPhysicalInterfaceType(type)) {
      cableStatus = 'virtual';
    } else if (running) {
      cableStatus = rxErrors + txErrors > 100 ? 'degraded' : 'connected';
    } else {
      cableStatus = 'unplugged';
    }

    return {
      id: String(r['.id'] ?? r.id ?? `*i${idx}`),
      name: String(r.name ?? `ether${idx + 1}`),
      defaultName: String(r['default-name'] ?? '').trim() || undefined,
      type,
      macAddress: String(r['mac-address'] ?? r.macAddress ?? ''),
      running,
      disabled,
      slave: parseBool(r.slave),
      mtu: parseNum(r.mtu, 0) || undefined,
      actualMtu: parseNum(r['actual-mtu'], 0) || undefined,
      l2mtu: parseNum(r.l2mtu, 0) || undefined,
      comment: String(r.comment ?? ''),
      rxByte: parseNum(r['rx-byte']),
      txByte: parseNum(r['tx-byte']),
      rxPacket: parseNum(r['rx-packet']),
      txPacket: parseNum(r['tx-packet']),
      rxBitsPerSecond: parseNum(r['rx-bits-per-second']),
      txBitsPerSecond: parseNum(r['tx-bits-per-second']),
      rxErrors,
      txErrors,
      rxDrops,
      txDrops,
      linkDowns: parseNum(r['link-downs']),
      lastLinkUpTime: String(r['last-link-up-time'] ?? '').trim() || undefined,
      lastLinkDownTime: String(r['last-link-down-time'] ?? '').trim() || undefined,
      isEthernet,
      linkStatus: disabled ? 'disabled' : running ? 'link-ok' : 'no-link',
      cableStatus,
    };
  });
}

function parseCablePairs(raw: string): CablePairStatus[] {
  const cleaned = raw.trim();
  if (!cleaned) return [];
  const pairLabels = ['Pair A (1-2)', 'Pair B (3-6)', 'Pair C (4-5)', 'Pair D (7-8)'];
  return cleaned
    .split(',')
    .map((token, idx) => {
      const part = token.trim();
      const [rawStatus, rawDist] = part.split(':').map((s) => s.trim());
      const distMatch = rawDist ? rawDist.match(/(\d+(?:\.\d+)?)/) : null;
      return {
        pair: pairLabels[idx] || `Pair ${idx + 1}`,
        status: rawStatus || 'unknown',
        distanceMeters: distMatch ? Number(distMatch[1]) : undefined,
      };
    })
    .filter((p) => p.status && p.status !== 'undefined');
}

function validateInterfaceTargetName(raw: unknown): string {
  const name = String(raw || '').trim();
  if (!name || !/^[a-zA-Z0-9 ._:<>/-]{1,80}$/.test(name)) {
    throw new Error('Invalid interface name.');
  }
  return name;
}

function mergeInterfaceLinkDetails(
  interfaces: RouterInterface[],
  etherRows: Array<Record<string, unknown>>,
  monitorRows: Array<Record<string, unknown>>,
  bridgePortRows: Array<Record<string, unknown>>
): RouterInterface[] {
  const etherByName = new Map<string, Record<string, unknown>>();
  for (const row of etherRows) {
    const name = String(row.name ?? '').trim();
    if (name) etherByName.set(name, row);
  }
  const monitorByName = new Map<string, Record<string, unknown>>();
  for (const row of monitorRows) {
    const name = String(row.name ?? row.interface ?? '').trim();
    if (name) monitorByName.set(name, row);
  }
  const bridgeByIface = new Map<string, string>();
  for (const row of bridgePortRows) {
    const ifaceName = String(row.interface ?? '').trim();
    const bridgeName = String(row.bridge ?? '').trim();
    if (ifaceName && bridgeName) bridgeByIface.set(ifaceName, bridgeName);
  }

  return interfaces.map((item) => {
    const eth = etherByName.get(item.name);
    const mon = monitorByName.get(item.name);
    const bridge = bridgeByIface.get(item.name);
    const isEther = item.isEthernet || Boolean(eth);

    const rawLinkStatus = String(
      mon?.status ?? (item.disabled ? 'disabled' : item.running ? 'link-ok' : 'no-link')
    ).trim();
    const speed = String(mon?.rate ?? eth?.speed ?? '').trim() || undefined;
    const fullDuplex =
      mon?.['full-duplex'] !== undefined
        ? parseBool(mon['full-duplex'])
        : eth?.['full-duplex'] !== undefined
          ? parseBool(eth['full-duplex'])
          : undefined;
    const autoNegotiation =
      String(mon?.['auto-negotiation'] ?? (eth?.['auto-negotiation'] !== undefined ? (parseBool(eth['auto-negotiation']) ? 'enabled' : 'disabled') : '')).trim() ||
      undefined;
    const advertising = String(mon?.advertising ?? '').trim() || undefined;
    const linkPartnerAdvertising =
      String(mon?.['link-partner-advertising'] ?? '').trim() || undefined;
    const poeOut = String(eth?.['poe-out'] ?? '').trim() || undefined;

    const sfpModulePresent =
      mon?.['sfp-module-present'] !== undefined
        ? parseBool(mon['sfp-module-present'])
        : undefined;
    const sfpType = String(mon?.['sfp-type'] ?? '').trim() || undefined;
    const sfpVendorName = String(mon?.['sfp-vendor-name'] ?? '').trim() || undefined;
    const sfpTemperature = String(mon?.['sfp-temperature'] ?? '').trim() || undefined;
    const sfpRxPower = String(mon?.['sfp-rx-power'] ?? '').trim() || undefined;
    const sfpTxPower = String(mon?.['sfp-tx-power'] ?? '').trim() || undefined;

    const errCount = (item.rxErrors ?? 0) + (item.txErrors ?? 0);
    let cableStatus = item.cableStatus;
    if (item.disabled || rawLinkStatus === 'disabled') {
      cableStatus = 'disabled';
    } else if (!isPhysicalInterfaceType(item.type) && !eth) {
      cableStatus = 'virtual';
    } else if (rawLinkStatus === 'link-ok' || item.running) {
      if (fullDuplex === false || errCount > 100) {
        cableStatus = 'degraded';
      } else {
        cableStatus = 'connected';
      }
    } else {
      cableStatus = 'unplugged';
    }

    return {
      ...item,
      isEthernet: isEther,
      bridge: bridge || item.bridge,
      linkStatus: rawLinkStatus,
      cableStatus,
      speed,
      fullDuplex,
      autoNegotiation,
      advertising,
      linkPartnerAdvertising,
      poeOut,
      sfpModulePresent,
      sfpType,
      sfpVendorName,
      sfpTemperature,
      sfpRxPower,
      sfpTxPower,
    };
  });
}

function mapSimpleQueueRow(r: Record<string, unknown>, idx: number): SimpleQueue {
  const rateRaw = String(r.rate ?? '0/0');
  const parsedRate = parseRouterOsRatePair(rateRaw);
  return {
    id: String(r['.id'] ?? idx),
    name: String(r.name ?? ''),
    target: String(r.target ?? ''),
    dst: String(r.dst ?? '').trim() || undefined,
    parent: String(r.parent ?? 'none').trim() || 'none',
    maxLimit: String(r['max-limit'] ?? '0/0'),
    burstLimit: String(r['burst-limit'] ?? '0/0'),
    burstThreshold: String(r['burst-threshold'] ?? '0/0'),
    burstTime: String(r['burst-time'] ?? '0s/0s'),
    limitAt: String(r['limit-at'] ?? '0/0'),
    priority: String(r.priority ?? '8/8'),
    queueType: String(r.queue ?? 'default-small/default-small'),
    packetMarks: String(r['packet-marks'] ?? '').trim() || undefined,
    time: String(r.time ?? '').trim() || undefined,
    rate: rateRaw,
    rxRateBps: parsedRate.rxRate,
    txRateBps: parsedRate.txRate,
    bytes: String(r.bytes ?? '0/0'),
    packets: String(r.packets ?? '0/0'),
    queuedBytes: String(r['queued-bytes'] ?? '0/0'),
    dropped: String(r.dropped ?? '0/0'),
    dynamic: parseBool(r.dynamic),
    invalid: parseBool(r.invalid),
    disabled: parseBool(r.disabled),
    comment: String(r.comment ?? ''),
  };
}

function mapQueueTreeRow(r: Record<string, unknown>, idx: number): QueueTreeEntry {
  const rateRaw = String(r.rate ?? '0');
  return {
    id: String(r['.id'] ?? idx),
    name: String(r.name ?? ''),
    parent: String(r.parent ?? 'global'),
    packetMark: String(r['packet-mark'] ?? ''),
    queueType: String(r.queue ?? 'default-small'),
    priority: parseNum(r.priority, 8),
    limitAt: String(r['limit-at'] ?? '0'),
    maxLimit: String(r['max-limit'] ?? '0'),
    burstLimit: String(r['burst-limit'] ?? '0'),
    burstThreshold: String(r['burst-threshold'] ?? '0'),
    burstTime: String(r['burst-time'] ?? '0s'),
    rate: rateRaw,
    rateBps: parseRateTokenBps(rateRaw),
    bytes: String(r.bytes ?? '0'),
    packets: String(r.packets ?? '0'),
    queuedBytes: String(r['queued-bytes'] ?? '0'),
    dropped: String(r.dropped ?? '0'),
    invalid: parseBool(r.invalid),
    disabled: parseBool(r.disabled),
    comment: String(r.comment ?? ''),
  };
}

function mapQueueTypeRow(r: Record<string, unknown>, idx: number): QueueTypeEntry {
  const name = String(r.name ?? '');
  return {
    id: String(r['.id'] ?? idx),
    name,
    kind: String(r.kind ?? 'pfifo'),
    pcqRate: String(r['pcq-rate'] ?? '').trim() || undefined,
    pcqLimit: String(r['pcq-limit'] ?? '').trim() || undefined,
    pcqTotalLimit: String(r['pcq-total-limit'] ?? '').trim() || undefined,
    pcqClassifier: String(r['pcq-classifier'] ?? '').trim() || undefined,
    pcqBurstRate: String(r['pcq-burst-rate'] ?? '').trim() || undefined,
    pcqBurstThreshold: String(r['pcq-burst-threshold'] ?? '').trim() || undefined,
    pcqBurstTime: String(r['pcq-burst-time'] ?? '').trim() || undefined,
    pfifoLimit: String(r['pfifo-limit'] ?? '').trim() || undefined,
    bfifoLimit: String(r['bfifo-limit'] ?? '').trim() || undefined,
    sfqPerturb: String(r['sfq-perturb'] ?? '').trim() || undefined,
    sfqAllot: String(r['sfq-allot'] ?? '').trim() || undefined,
    isDefault: parseBool(r.default),
  };
}

function mapSystemResource(
  r: Record<string, unknown>,
  identity: string,
  healthRows: Array<Record<string, unknown>> = []
): SystemResource {
  let voltage = '';
  let temperature = '';

  for (const row of healthRows) {
    // RouterOS v7 returns [{ name: "voltage", value: "24.1", type: "V" }, ...]
    const metricName = String(row.name ?? '').trim().toLowerCase();
    const metricValue = String(row.value ?? '').trim();
    const metricUnit = String(row.type ?? '').trim();
    if (metricName && metricValue) {
      if (!voltage && metricName.includes('voltage')) {
        voltage = `${metricValue}${metricUnit || 'V'}`;
      }
      if (!temperature && metricName.includes('temp')) {
        temperature = `${metricValue}${metricUnit === 'C' || !metricUnit ? '°C' : metricUnit}`;
      }
    }

    // RouterOS v6 returns { voltage: "24.1", temperature: "42", "cpu-temperature": "48" }
    if (!voltage && row.voltage !== undefined && String(row.voltage).trim()) {
      const v = String(row.voltage).trim();
      voltage = v.endsWith('V') ? v : `${v}V`;
    }
    const rawTemp = row['cpu-temperature'] ?? row.temperature ?? row['board-temperature1'];
    if (!temperature && rawTemp !== undefined && String(rawTemp).trim()) {
      const t = String(rawTemp).trim();
      temperature = t.includes('°') || t.endsWith('C') ? t : `${t}°C`;
    }
  }

  return {
    identity,
    boardName: String(r['board-name'] ?? 'MikroTik'),
    version: String(r.version ?? 'RouterOS'),
    architecture: String(r['architecture-name'] ?? 'mipsbe'),
    cpuCount: parseNum(r['cpu-count'], 1),
    cpuFrequency: parseNum(r['cpu-frequency'], 1000),
    cpuLoad: parseNum(r['cpu-load'], 0),
    freeMemory: parseNum(r['free-memory'], 0),
    totalMemory: parseNum(r['total-memory'], 1),
    freeHddSpace: parseNum(r['free-hdd-space'], 0),
    totalHddSpace: parseNum(r['total-hdd-space'], 1),
    uptime: String(r.uptime ?? '00:00:00'),
    ...(voltage ? { voltage } : {}),
    ...(temperature ? { temperature } : {}),
  };
}

async function resolveRouterServerName(
  params: ReturnType<typeof getConnParams>,
  listPath: '/ip/hotspot/print' | '/ip/dhcp-server/print',
  requested: unknown
): Promise<string> {
  const clean = String(requested ?? '').trim();
  if (!clean || clean.toLowerCase() === 'all') {
    return 'all';
  }
  try {
    const rows = await runRouterOSCommand(params, listPath);
    const names = rows
      .map((r) => String(r.name ?? '').trim())
      .filter(Boolean);
    if (names.includes(clean)) {
      return clean;
    }
    const ciMatch = names.find((n) => n.toLowerCase() === clean.toLowerCase());
    if (ciMatch) {
      return ciMatch;
    }
    return 'all';
  } catch {
    return clean;
  }
}

function parseMikhmonOnLogin(script: string) {
  const match = script.match(/:put\s*\("?,([^",]*),([^",]*),([^",]*),([^",]*),/);
  const modeLabel = (match?.[1] || '').toLowerCase();
  let expiredMode: HotspotProfile['expiredMode'] = 'rem';
  if (modeLabel.includes('remove') && modeLabel.includes('record')) expiredMode = 'remc';
  else if (modeLabel.includes('notice') && modeLabel.includes('record')) expiredMode = 'ntfc';
  else if (modeLabel.includes('notice')) expiredMode = 'ntf';

  return {
    expiredMode,
    price: parseNum(match?.[2], 0),
    validity: match?.[3] || '1d',
    sellingPrice: parseNum(match?.[4], 0),
  };
}

function mapRouterOSProfiles(
  rows: Array<Record<string, unknown>>,
  userRows: Array<Record<string, unknown>> = [],
  activeRows: Array<Record<string, unknown>> = []
): HotspotProfile[] {
  const userCounts = new Map<string, number>();
  for (const u of userRows) {
    const p = String(u.profile ?? 'default');
    userCounts.set(p, (userCounts.get(p) || 0) + 1);
  }
  const activeCounts = new Map<string, number>();
  for (const a of activeRows) {
    const p = String(a.profile ?? '');
    if (p) activeCounts.set(p, (activeCounts.get(p) || 0) + 1);
  }

  return rows.map((r, idx) => {
    const onLogin = String(r['on-login'] ?? '');
    const parsed = parseMikhmonOnLogin(onLogin);
    const name = String(r.name ?? 'default');
    return {
      id: String(r['.id'] ?? idx),
      name,
      addressPool: String(r['address-pool'] ?? 'none'),
      sharedUsers: parseNum(r['shared-users'], 1),
      rateLimit: String(r['rate-limit'] ?? ''),
      parentQueue: String(r['parent-queue'] ?? 'none'),
      expiredMode: parsed.expiredMode,
      validity: parsed.validity,
      price: parsed.price,
      sellingPrice: parsed.sellingPrice,
      lockUser: onLogin.includes('mac-address'),
      lockServer: onLogin.includes('server=$interface'),
      onLoginScript: onLogin,
      onLogoutScript: String(r['on-logout'] ?? ''),
      userCount: userCounts.get(name) || 0,
      activeCount: activeCounts.get(name) || 0,
    };
  });
}

function mapHotspotServerProfiles(
  profileRows: Array<Record<string, unknown>>,
  serverRows: Array<Record<string, unknown>> = []
): { profiles: HotspotServerProfile[]; detectedDnsName: string } {
  const serversByProfile = new Map<string, string[]>();
  const activeServersByProfile = new Set<string>();
  for (const srv of serverRows) {
    const prof = String(srv.profile ?? '');
    const srvName = String(srv.name ?? '');
    if (prof && srvName) {
      const list = serversByProfile.get(prof) || [];
      list.push(srvName);
      serversByProfile.set(prof, list);
      if (!parseBool(srv.disabled)) {
        activeServersByProfile.add(prof);
      }
    }
  }

  const profiles: HotspotServerProfile[] = profileRows.map((r, idx) => {
    const name = String(r.name ?? 'default');
    const loginRaw = String(r['login-by'] ?? 'cookie,http-chap');
    const loginBy = loginRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      id: String(r['.id'] ?? idx),
      name,
      hotspotAddress: String(r['hotspot-address'] ?? ''),
      dnsName: String(r['dns-name'] ?? ''),
      htmlDirectory: String(r['html-directory'] ?? 'hotspot'),
      loginBy,
      httpCookieLifetime: String(r['http-cookie-lifetime'] ?? '3d'),
      macCookieEnabled: loginBy.includes('mac-cookie'),
      cookieEnabled: loginBy.includes('cookie'),
      useRadius: parseBool(r['use-radius']),
      serverNames: serversByProfile.get(name) || [],
    };
  });

  // Prefer DNS name from an active Hotspot server's non-default profile, then any profile with dns-name, then hotspot-address
  const activeWithDns = profiles.find(
    (p) => p.dnsName.trim() && activeServersByProfile.has(p.name)
  );
  const nonDefaultWithDns = profiles.find((p) => p.dnsName.trim() && p.name !== 'default');
  const anyWithDns = profiles.find((p) => p.dnsName.trim());
  const anyWithAddr = profiles.find((p) => p.hotspotAddress.trim() && p.hotspotAddress !== '0.0.0.0');

  const detectedDnsName = (
    activeWithDns?.dnsName ||
    nonDefaultWithDns?.dnsName ||
    anyWithDns?.dnsName ||
    anyWithAddr?.hotspotAddress ||
    ''
  ).trim();

  return { profiles, detectedDnsName };
}

function ipToUint32(ip: string): number | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const oct = Number(p);
    if (oct < 0 || oct > 255) return null;
    num = ((num << 8) | oct) >>> 0;
  }
  return num;
}

function ipMatchesCidr(ip: string, cidr: string): boolean {
  const [netStr, prefixStr] = cidr.trim().split('/');
  if (!netStr || !prefixStr) return false;
  const ipNum = ipToUint32(ip);
  const netNum = ipToUint32(netStr);
  const prefix = Number(prefixStr);
  if (ipNum === null || netNum === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return false;
  }
  if (prefix === 0) return true;
  const mask = (~0 << (32 - prefix)) >>> 0;
  return (ipNum & mask) === (netNum & mask);
}

function extractInterfaceFromRouteField(
  rawValue: string,
  ifaceNames: Set<string>,
  addressRows: Array<Record<string, unknown>>
): string {
  const parts = rawValue
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  for (const part of parts) {
    const viaMatch = part.match(/reachable\s+via\s+([^\s,;]+)/i);
    if (viaMatch?.[1]) {
      const candidate = viaMatch[1].trim();
      if (ifaceNames.has(candidate)) return candidate;
    }
    if (part.includes('%')) {
      const afterPct = part.split('%').slice(1).join('%').split(/\s+/)[0]?.trim();
      if (afterPct && ifaceNames.has(afterPct)) return afterPct;
    }
    const firstToken = part.split(/\s+/)[0]?.trim() || '';
    if (firstToken && ifaceNames.has(firstToken)) return firstToken;
    if (firstToken && ipToUint32(firstToken) !== null) {
      const matchedAddr = addressRows.find((a) => {
        if (parseBool(a.disabled)) return false;
        const cidr = String(a.address ?? '');
        return ipMatchesCidr(firstToken, cidr);
      });
      const iface = String(matchedAddr?.interface ?? '').trim();
      if (iface && ifaceNames.has(iface)) return iface;
    }
  }
  return '';
}

function detectWanInterfaceFromRows(args: {
  interfaces: RouterInterface[];
  routeRows?: Array<Record<string, unknown>>;
  addressRows?: Array<Record<string, unknown>>;
  dhcpClientRows?: Array<Record<string, unknown>>;
  pppoeClientRows?: Array<Record<string, unknown>>;
  listMemberRows?: Array<Record<string, unknown>>;
}): {
  detectedWanInterface: string;
  wanMethod: string;
  wanCandidates: WanCandidate[];
} {
  const interfaces = args.interfaces || [];
  const routeRows = args.routeRows || [];
  const addressRows = args.addressRows || [];
  const dhcpClientRows = args.dhcpClientRows || [];
  const pppoeClientRows = args.pppoeClientRows || [];
  const listMemberRows = args.listMemberRows || [];

  const ifaceMap = new Map<string, RouterInterface>();
  for (const iface of interfaces) ifaceMap.set(iface.name, iface);
  const ifaceNames = new Set(ifaceMap.keys());

  const candidates: WanCandidate[] = [];
  const seen = new Set<string>();
  const addCandidate = (name: string, reason: string) => {
    const clean = name.trim();
    if (!clean || seen.has(clean)) return;
    const meta = ifaceMap.get(clean);
    if (!meta || meta.disabled) return;
    seen.add(clean);
    candidates.push({
      name: clean,
      type: meta.type,
      running: meta.running,
      reason,
    });
  };

  // 1. Active Default Route (0.0.0.0/0)
  const defaultRoutes = routeRows
    .filter((r) => {
      if (parseBool(r.disabled)) return false;
      const dst = String(r['dst-address'] ?? '').trim();
      return dst === '0.0.0.0/0' || dst === '::/0';
    })
    .sort((a, b) => {
      const aActive = parseBool(a.active) ? 0 : 1;
      const bActive = parseBool(b.active) ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return parseNum(a.distance, 1) - parseNum(b.distance, 1);
    });

  for (const route of defaultRoutes) {
    const fields = [
      String(route['immediate-gw'] ?? ''),
      String(route['gateway-status'] ?? ''),
      String(route.gateway ?? ''),
      String(route.interface ?? ''),
    ];
    for (const f of fields) {
      if (!f.trim()) continue;
      const found = extractInterfaceFromRouteField(f, ifaceNames, addressRows);
      if (found) {
        const isActive = parseBool(route.active);
        addCandidate(found, isActive ? 'Active Default Route (0.0.0.0/0)' : 'Default Route (0.0.0.0/0)');
      }
    }
  }

  // 2. Interface List Members named WAN
  for (const m of listMemberRows) {
    if (parseBool(m.disabled)) continue;
    const listName = String(m.list ?? '').trim().toUpperCase();
    const ifaceName = String(m.interface ?? '').trim();
    if (listName === 'WAN' && ifaceName) {
      addCandidate(ifaceName, 'WAN Interface List Member');
    }
  }

  // 3. PPPoE Client Interfaces (active/running first)
  const sortedPppoe = [...pppoeClientRows]
    .filter((p) => !parseBool(p.disabled))
    .sort((a, b) => (parseBool(b.running) ? 1 : 0) - (parseBool(a.running) ? 1 : 0));
  for (const p of sortedPppoe) {
    const name = String(p.name ?? '').trim();
    if (name) {
      addCandidate(name, parseBool(p.running) ? 'Active PPPoE Client' : 'PPPoE Client');
    }
  }

  // 4. DHCP Client Interfaces (bound first)
  const sortedDhcp = [...dhcpClientRows]
    .filter((d) => !parseBool(d.disabled))
    .sort((a, b) => {
      const aBound = String(a.status ?? '').toLowerCase() === 'bound' ? 1 : 0;
      const bBound = String(b.status ?? '').toLowerCase() === 'bound' ? 1 : 0;
      return bBound - aBound;
    });
  for (const d of sortedDhcp) {
    const iface = String(d.interface ?? '').trim();
    if (iface) {
      const status = String(d.status ?? '').trim();
      addCandidate(iface, status ? `DHCP Client (${status})` : 'DHCP Client');
    }
  }

  // 5. Name / Comment Heuristic (WAN, ISP, Internet, Uplink, Fiber, LTE)
  const wanRegex = /\b(wan|isp|internet|uplink|fiber|starlink|modem|lte|pppoe-out)\b|wan/i;
  for (const iface of interfaces) {
    if (iface.disabled) continue;
    if (wanRegex.test(iface.name) || wanRegex.test(iface.comment || '')) {
      addCandidate(iface.name, 'Interface Name / Comment Match');
    }
  }

  // 6. Running non-bridge physical uplink fallback
  for (const iface of interfaces) {
    if (iface.disabled || !iface.running) continue;
    if (iface.type !== 'bridge' && iface.type !== 'loopback') {
      addCandidate(iface.name, `Running ${iface.type} Port`);
    }
  }

  // Prefer first running candidate if available
  const preferred = candidates.find((c) => c.running) || candidates[0];
  const detectedWanInterface = preferred?.name || interfaces[0]?.name || 'ether1';
  const wanMethod = preferred?.reason || 'Default Fallback';

  return {
    detectedWanInterface,
    wanMethod,
    wanCandidates: candidates.slice(0, 6),
  };
}

async function detectRouterWanInterface(params: ReturnType<typeof getConnParams>) {
  const [ifaceSettled, routeSettled, addrSettled, dhcpSettled, pppoeSettled, listSettled] =
    await runRouterOSBatch(params, [
      { path: '/interface/print' },
      { path: '/ip/route/print' },
      { path: '/ip/address/print' },
      { path: '/ip/dhcp-client/print' },
      { path: '/interface/pppoe-client/print' },
      { path: '/interface/list/member/print' },
    ]);

  if (ifaceSettled.status === 'rejected') {
    throw ifaceSettled.reason;
  }

  const interfaces = mapRouterOSInterfaces(ifaceSettled.value);
  const wan = detectWanInterfaceFromRows({
    interfaces,
    routeRows: routeSettled.status === 'fulfilled' ? routeSettled.value : [],
    addressRows: addrSettled.status === 'fulfilled' ? addrSettled.value : [],
    dhcpClientRows: dhcpSettled.status === 'fulfilled' ? dhcpSettled.value : [],
    pppoeClientRows: pppoeSettled.status === 'fulfilled' ? pppoeSettled.value : [],
    listMemberRows: listSettled.status === 'fulfilled' ? listSettled.value : [],
  });

  return {
    ...wan,
    interfaces,
  };
}

function formatLocalDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatLocalTime(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function resolveVoucherCreatedDate(
  row: Record<string, unknown>,
  storedDate: string | undefined,
  generatedDate: string | undefined,
  fallbackDate: string
): string {
  if (storedDate && /^\d{4}-\d{2}-\d{2}$/.test(storedDate)) {
    return storedDate;
  }
  if (generatedDate && /^\d{4}-\d{2}-\d{2}$/.test(generatedDate)) {
    return generatedDate;
  }
  const creationTime = String(row['creation-time'] ?? '').trim();
  if (creationTime) {
    return normalizeRouterOsDateTime(creationTime).date;
  }
  const comment = String(row.comment ?? '').trim();
  const isoComment = comment.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoComment) {
    return isoComment[1];
  }
  // Mikhmon batch comments embed mm.dd.yy (e.g. vc-252-12.14.26-...)
  const mikhmonDate = comment.match(/(?:^|[-_\s])(\d{2})\.(\d{2})\.(\d{2})(?:[-_\s]|$)/);
  if (mikhmonDate) {
    const [, mm, dd, yy] = mikhmonDate;
    const mNum = Number(mm);
    const dNum = Number(dd);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      return `20${yy}-${mm}-${dd}`;
    }
  }
  // MikroMon default batch comment embeds vc-MM-DD-xxx
  const batchDate = comment.match(/(?:vc|up)-(\d{2})-(\d{2})-/i);
  if (batchDate) {
    const [, mm, dd] = batchDate;
    const mNum = Number(mm);
    const dNum = Number(dd);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      return `${fallbackDate.slice(0, 4)}-${mm}-${dd}`;
    }
  }
  return fallbackDate;
}

function summarizeSalesReports(
  reports: SalesReportEntry[],
  generatedVouchers: GeneratedVoucherEntry[] = []
): SalesReportSummary {
  const todayDate = formatLocalDate(new Date());
  const monthKey = todayDate.slice(0, 7);

  let todayRevenue = 0;
  let todayCount = 0;
  let monthRevenue = 0;
  let monthCount = 0;
  let totalRevenue = 0;
  let totalCost = 0;

  for (const r of reports) {
    totalRevenue += r.sellingPrice;
    totalCost += r.price;
    if (r.date === todayDate) {
      todayRevenue += r.sellingPrice;
      todayCount += 1;
    }
    if (r.date.startsWith(monthKey)) {
      monthRevenue += r.sellingPrice;
      monthCount += 1;
    }
  }

  let generatedRevenue = 0;
  let generatedCost = 0;
  let todayGeneratedRevenue = 0;
  let todayGeneratedCount = 0;
  let monthGeneratedRevenue = 0;
  let monthGeneratedCount = 0;
  let unusedRevenue = 0;
  let unusedCount = 0;

  for (const g of generatedVouchers) {
    generatedRevenue += g.sellingPrice;
    generatedCost += g.price;
    if (g.generatedDate === todayDate) {
      todayGeneratedRevenue += g.sellingPrice;
      todayGeneratedCount += 1;
    }
    if (g.generatedDate.startsWith(monthKey)) {
      monthGeneratedRevenue += g.sellingPrice;
      monthGeneratedCount += 1;
    }
    if (!g.used) {
      unusedRevenue += g.sellingPrice;
      unusedCount += 1;
    }
  }

  return {
    todayDate,
    monthKey,
    todayRevenue,
    todayCount,
    monthRevenue,
    monthCount,
    totalRevenue,
    totalCost,
    netMargin: totalRevenue - totalCost,
    totalCount: reports.length,
    generatedRevenue,
    generatedCost,
    generatedCount: generatedVouchers.length,
    todayGeneratedRevenue,
    todayGeneratedCount,
    monthGeneratedRevenue,
    monthGeneratedCount,
    unusedRevenue,
    unusedCount,
  };
}

function mergeGeneratedAndUsed(
  generated: GeneratedVoucherEntry[],
  reports: SalesReportEntry[]
): GeneratedVoucherEntry[] {
  const usedByUser = new Map<string, SalesReportEntry>();
  for (const r of reports) {
    const key = r.username.toLowerCase();
    if (!usedByUser.has(key)) {
      usedByUser.set(key, r);
    }
  }

  return generated
    .map((g) => {
      const usedHit = usedByUser.get(g.username.toLowerCase());
      return {
        ...g,
        used: Boolean(usedHit),
        ...(usedHit ? { usedDate: usedHit.date, usedTime: usedHit.time } : {}),
      };
    })
    .sort((a, b) =>
      `${b.generatedDate} ${b.generatedTime}`.localeCompare(`${a.generatedDate} ${a.generatedTime}`)
    );
}

async function fetchLiveReports(
  s: StoredSession,
  prefetched?: {
    scriptRows: Array<Record<string, unknown>>;
    userRows: Array<Record<string, unknown>>;
    profileRows: Array<Record<string, unknown>>;
    activeRows: Array<Record<string, unknown>>;
    schedRows: Array<Record<string, unknown>>;
  }
): Promise<{ reports: SalesReportEntry[]; generatedVouchers: GeneratedVoucherEntry[] }> {
  const localReports = getSessionReports(s.id);
  const localGenerated = getGeneratedVouchers(s.id);
  const now = new Date();
  const fallbackDate = formatLocalDate(now);
  const fallbackTime = formatLocalTime(now);

  try {
    let scriptRows: Array<Record<string, unknown>>;
    let userRows: Array<Record<string, unknown>>;
    let profileRows: Array<Record<string, unknown>>;
    let activeRows: Array<Record<string, unknown>>;
    let schedRows: Array<Record<string, unknown>>;

    if (prefetched) {
      ({ scriptRows, userRows, profileRows, activeRows, schedRows } = prefetched);
    } else {
      const params = getConnParams(s);
      const [scriptSettled, userSettled, profileSettled, activeSettled, schedSettled] =
        await runRouterOSBatch(params, [
          { path: '/system/script/print' },
          { path: '/ip/hotspot/user/print' },
          { path: '/ip/hotspot/user/profile/print' },
          { path: '/ip/hotspot/active/print' },
          { path: '/system/scheduler/print' },
        ]);

      scriptRows = scriptSettled.status === 'fulfilled' ? scriptSettled.value : [];
      userRows = userSettled.status === 'fulfilled' ? userSettled.value : [];
      profileRows = profileSettled.status === 'fulfilled' ? profileSettled.value : [];
      activeRows = activeSettled.status === 'fulfilled' ? activeSettled.value : [];
      schedRows = schedSettled.status === 'fulfilled' ? schedSettled.value : [];
    }

    const profiles = mapRouterOSProfiles(profileRows);
    const profileMap = new Map<string, HotspotProfile>();
    for (const p of profiles) {
      profileMap.set(p.name, p);
    }

    const activeByName = new Map<string, Record<string, unknown>>();
    for (const ac of activeRows) {
      const uname = String(ac.user ?? '').trim().toLowerCase();
      if (uname) activeByName.set(uname, ac);
    }

    const schedByName = new Map<string, Record<string, unknown>>();
    for (const sc of schedRows) {
      const sname = String(sc.name ?? '').trim().toLowerCase();
      if (sname) schedByName.set(sname, sc);
    }

    const recordedByUser = new Map<string, SalesReportEntry>();
    for (const r of localReports) {
      const key = r.username.toLowerCase();
      if (key && !recordedByUser.has(key)) {
        recordedByUser.set(key, { ...r, source: r.source || 'saved' });
      }
    }

    const storedDates = getVoucherCreatedDates(s.id);
    const existingGenDateMap = new Map<string, string>();
    for (const g of localGenerated) {
      const gKey = g.username.trim().toLowerCase();
      if (gKey && /^\d{4}-\d{2}-\d{2}$/.test(g.generatedDate)) {
        existingGenDateMap.set(gKey, g.generatedDate);
      }
    }
    const newlyDiscoveredDates: Array<{ username: string; date: string }> = [];

    const newlyActivatedEntries: SalesReportEntry[] = [];
    const detectedGenerated: GeneratedVoucherEntry[] = [];
    const seenNewActivationKeys = new Set<string>();
    const seenGenerated = new Set<string>();

    // 1. Mikhmon /system/script sales entries recorded upon voucher login
    for (let i = 0; i < scriptRows.length; i++) {
      const row = scriptRows[i];
      const comment = String(row.comment ?? '').toLowerCase();
      const name = String(row.name ?? '');
      if (!comment.includes('mikhmon') && !name.startsWith('mikhmon-')) continue;

      const source = String(row.source ?? '').trim();
      const parts = name.split('-');
      const username = (parts.length >= 2 ? parts[1] : name).trim();
      const userKey = username.toLowerCase();
      if (!userKey) continue;

      const profileName = String(row.owner ?? 'Hotspot');
      const matchedProf = profileMap.get(profileName);
      const sellingPrice = parseNum(source, matchedProf?.sellingPrice || matchedProf?.price || 0);
      const basePrice = matchedProf?.price || 0;
      const lastModified = String(row['last-started'] ?? row['creation-time'] ?? '');
      const { date: dateStr, time: timeStr } = normalizeRouterOsDateTime(lastModified);

      if ((sellingPrice > 0 || basePrice > 0) && !seenGenerated.has(userKey)) {
        seenGenerated.add(userKey);
        detectedGenerated.push({
          id: `gen-script-${userKey}`,
          username,
          profile: profileName,
          price: basePrice,
          sellingPrice,
          comment: String(row.comment ?? 'mikhmon'),
          serverName: s.hotspotName || s.sessionName,
          generatedDate: dateStr,
          generatedTime: timeStr,
        });
      }

      const existing = recordedByUser.get(userKey);
      if (existing) {
        // Already counted on first activation — only backfill missing pricing/profile metadata without altering original date/time
        if (
          (existing.sellingPrice <= 0 && sellingPrice > 0) ||
          (existing.price <= 0 && basePrice > 0) ||
          (!existing.profile && profileName)
        ) {
          const backfilled: SalesReportEntry = {
            ...existing,
            profile: existing.profile || profileName,
            price: existing.price > 0 ? existing.price : basePrice,
            sellingPrice: existing.sellingPrice > 0 ? existing.sellingPrice : sellingPrice,
          };
          recordedByUser.set(userKey, backfilled);
          if (!seenNewActivationKeys.has(userKey)) {
            seenNewActivationKeys.add(userKey);
            newlyActivatedEntries.push(backfilled);
          }
        }
        continue;
      }

      if (!seenNewActivationKeys.has(userKey)) {
        seenNewActivationKeys.add(userKey);
        const entry: SalesReportEntry = {
          id: `ros-${String(row['.id'] ?? i)}`,
          date: dateStr,
          time: timeStr,
          username,
          profile: profileName,
          price: basePrice,
          sellingPrice,
          comment: String(row.comment ?? 'mikhmon'),
          serverName: s.hotspotName || s.sessionName,
          source: 'script',
        };
        recordedByUser.set(userKey, entry);
        newlyActivatedEntries.push(entry);
      }
    }

    // 2. Factor all priced Hotspot vouchers into Generated Voucher Revenue;
    //    only newly activated vouchers (first-ever activation) count into Day/Month Income
    const nowMs = Date.now();
    for (let i = 0; i < userRows.length; i++) {
      const u = userRows[i];
      const username = String(u.name ?? '').trim();
      const userKey = username.toLowerCase();
      if (!username || username === 'default-trial') continue;

      const uptime = String(u.uptime ?? '0s');
      const uptimeSecs = parseDurationSeconds(uptime);
      const bytesIn = parseNum(u['bytes-in']);
      const bytesOut = parseNum(u['bytes-out']);
      const activeRow = activeByName.get(userKey);
      const schedRow = schedByName.get(userKey);

      const profileName = String(u.profile ?? activeRow?.profile ?? 'default');
      const matchedProf = profileMap.get(profileName);
      const basePrice = matchedProf?.price || 0;
      const sellingPrice = matchedProf?.sellingPrice || matchedProf?.price || 0;
      if (sellingPrice <= 0 && basePrice <= 0) continue;

      const resolvedGenDate = resolveVoucherCreatedDate(
        u,
        storedDates[userKey],
        existingGenDateMap.get(userKey),
        fallbackDate
      );
      if (!storedDates[userKey]) {
        newlyDiscoveredDates.push({ username, date: resolvedGenDate });
      }

      if (!seenGenerated.has(userKey)) {
        seenGenerated.add(userKey);
        detectedGenerated.push({
          id: `gen-${String(u['.id'] ?? i)}-${userKey}`,
          username,
          profile: profileName,
          price: basePrice,
          sellingPrice,
          comment: String(u.comment ?? ''),
          serverName: String(u.server ?? s.hotspotName ?? s.sessionName),
          generatedDate: resolvedGenDate,
          generatedTime: fallbackTime,
        });
      }

      // Vouchers that have never been activated are strictly excluded from income
      const isActivated =
        uptimeSecs > 0 || bytesIn > 0 || bytesOut > 0 || Boolean(activeRow) || Boolean(schedRow);
      if (!isActivated) continue;

      const existing = recordedByUser.get(userKey);
      if (existing) {
        // Already activated and counted previously — do NOT recount or shift its original Day/Month
        if (
          (existing.sellingPrice <= 0 && sellingPrice > 0) ||
          (existing.price <= 0 && basePrice > 0) ||
          (!existing.profile && profileName)
        ) {
          const backfilled: SalesReportEntry = {
            ...existing,
            profile: existing.profile || profileName,
            price: existing.price > 0 ? existing.price : basePrice,
            sellingPrice: existing.sellingPrice > 0 ? existing.sellingPrice : sellingPrice,
          };
          recordedByUser.set(userKey, backfilled);
          if (!seenNewActivationKeys.has(userKey)) {
            seenNewActivationKeys.add(userKey);
            newlyActivatedEntries.push(backfilled);
          }
        }
        continue;
      }

      if (seenNewActivationKeys.has(userKey)) continue;
      seenNewActivationKeys.add(userKey);

      let dateStr = formatLocalDate(new Date(nowMs - Math.max(0, uptimeSecs) * 1000));
      let timeStr = formatLocalTime(new Date(nowMs - Math.max(0, uptimeSecs) * 1000));

      if (schedRow) {
        const startRaw = `${String(schedRow['start-date'] ?? '').trim()} ${String(schedRow['start-time'] ?? '').trim()}`.trim();
        if (startRaw) {
          const norm = normalizeRouterOsDateTime(startRaw);
          dateStr = norm.date;
          timeStr = norm.time;
        } else if (schedRow['next-run']) {
          const normNext = normalizeRouterOsDateTime(String(schedRow['next-run']));
          const [ny, nm, nd] = normNext.date.split('-').map(Number);
          const [nh, nmin, ns] = normNext.time.split(':').map(Number);
          const nextMs = new Date(ny, (nm || 1) - 1, nd || 1, nh || 0, nmin || 0, ns || 0).getTime();
          const validitySecs = parseDurationSeconds(
            matchedProf?.validity || String(u['limit-uptime'] ?? '')
          );
          if (Number.isFinite(nextMs) && validitySecs > 0) {
            const startD = new Date(nextMs - validitySecs * 1000);
            dateStr = formatLocalDate(startD);
            timeStr = formatLocalTime(startD);
          } else {
            dateStr = normNext.date;
            timeStr = normNext.time;
          }
        }
      }

      const entry: SalesReportEntry = {
        id: `used-${String(u['.id'] ?? i)}-${dateStr}`,
        date: dateStr,
        time: timeStr,
        username,
        profile: profileName,
        price: basePrice,
        sellingPrice,
        comment: String(u.comment ?? ''),
        serverName: String(u.server ?? s.hotspotName ?? s.sessionName),
        source: 'used-voucher',
      };
      recordedByUser.set(userKey, entry);
      newlyActivatedEntries.push(entry);
    }

    // Persist generated voucher revenue pool, created dates, and first-activation income ledger locally
    if (newlyDiscoveredDates.length > 0) {
      recordVoucherCreatedDates(s.id, newlyDiscoveredDates);
    }
    if (detectedGenerated.length > 0) {
      upsertGeneratedVouchers(s.id, detectedGenerated);
    }
    if (newlyActivatedEntries.length > 0) {
      upsertUsedVoucherReports(s.id, newlyActivatedEntries);
    }

    const sortedReports = Array.from(recordedByUser.values()).sort((a, b) =>
      `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)
    );

    const storedGenerated = getGeneratedVouchers(s.id);
    const mergedGeneratedMap = new Map<string, GeneratedVoucherEntry>();
    for (const g of storedGenerated) {
      mergedGeneratedMap.set(g.username.toLowerCase(), g);
    }
    for (const g of detectedGenerated) {
      const key = g.username.toLowerCase();
      if (!mergedGeneratedMap.has(key)) {
        mergedGeneratedMap.set(key, g);
      }
    }

    return {
      reports: sortedReports,
      generatedVouchers: mergeGeneratedAndUsed(
        Array.from(mergedGeneratedMap.values()),
        sortedReports
      ),
    };
  } catch {
    const sortedReports = [...localReports].sort((a, b) =>
      `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)
    );
    return {
      reports: sortedReports,
      generatedVouchers: mergeGeneratedAndUsed(localGenerated, sortedReports),
    };
  }
}

const SESSION_SECRET =
  process.env.MIKROMON_SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const revokedTokenIds = new Set<string>();

interface AuthAttemptRecord {
  count: number;
  resetAt: number;
}
const authAttempts = new Map<string, AuthAttemptRecord>();
const AUTH_WINDOW_MS = 10 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 20;

function checkAuthRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= AUTH_MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordFailedAuthAttempt(ip: string): void {
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    authAttempts.set(ip, { count: 1, resetAt: now + AUTH_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearAuthAttempts(ip: string): void {
  authAttempts.delete(ip);
}

function constantTimeEquals(a: string, b: string): boolean {
  const da = crypto.createHmac('sha256', SESSION_SECRET).update(a).digest();
  const db = crypto.createHmac('sha256', SESSION_SECRET).update(b).digest();
  return crypto.timingSafeEqual(da, db);
}

function hashPasswordScrypt(password: string, saltHex: string): string {
  return crypto.scryptSync(password, saltHex, 64).toString('hex');
}

function verifyPasswordScrypt(password: string, saltHex: string, storedHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, saltHex, 64);
    const expected = Buffer.from(storedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function getEnvAuthConfig() {
  const passcode = (process.env.MIKROMON_ADMIN_PASSCODE || '').trim();
  const username = (process.env.MIKROMON_ADMIN_USERNAME || 'admin').trim() || 'admin';
  return {
    envPasscodeActive: passcode.length > 0,
    passcode,
    username,
  };
}

function isActiveEnvPasscode(envCfg: ReturnType<typeof getEnvAuthConfig>): boolean {
  if (!envCfg.envPasscodeActive) return false;
  const sup = getSupersededEnvPasscode();
  if (!sup) return true;
  return !verifyPasswordScrypt(envCfg.passcode, sup.salt, sup.hash);
}

interface SessionTokenPayload {
  sub: string;
  ver: number;
  jti: string;
  iat: number;
  exp: number;
}

function issueAuthToken(username: string, tokenVersion = 1): string {
  const now = Date.now();
  const payload: SessionTokenPayload = {
    sub: username,
    ver: tokenVersion,
    jti: crypto.randomBytes(16).toString('hex'),
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyAuthToken(token: string): SessionTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8')
    ) as Partial<SessionTokenPayload>;
    if (
      typeof decoded.sub !== 'string' ||
      typeof decoded.jti !== 'string' ||
      typeof decoded.exp !== 'number' ||
      typeof decoded.iat !== 'number'
    ) {
      return null;
    }
    if (decoded.exp <= Date.now()) return null;
    if (revokedTokenIds.has(decoded.jti)) return null;
    return {
      sub: decoded.sub,
      ver: typeof decoded.ver === 'number' ? decoded.ver : 1,
      jti: decoded.jti,
      iat: decoded.iat,
      exp: decoded.exp,
    };
  } catch {
    return null;
  }
}

interface AuthenticatedRequest extends Request {
  authPayload?: SessionTokenPayload;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const payload = verifyAuthToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }

  const envCfg = getEnvAuthConfig();
  const account = findStoredAccount(payload.sub);
  if (account) {
    if (payload.ver !== (account.tokenVersion ?? 1)) {
      res.status(401).json({ error: 'Session expired or credentials changed. Please sign in again.' });
      return;
    }
  } else if (
    isActiveEnvPasscode(envCfg) &&
    constantTimeEquals(payload.sub.toLowerCase(), envCfg.username.toLowerCase())
  ) {
    if (payload.ver !== 1) {
      res.status(401).json({ error: 'Session expired or credentials changed. Please sign in again.' });
      return;
    }
  } else {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }

  req.authPayload = payload;
  next();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'mikromon-v3', timestamp: Date.now() });
  });

  // Authentication Routes
  app.get('/api/auth/status', (_req, res) => {
    const envCfg = getEnvAuthConfig();
    const envActive = isActiveEnvPasscode(envCfg);
    const storedAdmin = getStoredAdmin();
    const configured = envActive || Boolean(storedAdmin);
    res.json({
      configured,
      envPasscodeActive: false,
      allowSignUp: true,
      usernameHint: storedAdmin?.username || (envActive ? envCfg.username : undefined),
    });
  });

  const buildAuthUserProfile = (lookupUsername: string) => {
    const envCfg = getEnvAuthConfig();
    const stored = findStoredAccount(lookupUsername);
    if (stored) {
      return {
        username: stored.username,
        displayName: stored.displayName || stored.username,
        email: stored.email || '',
        roleTitle: stored.roleTitle || 'Administrator',
        envManaged: false,
        createdAt: stored.createdAt,
        updatedAt: stored.updatedAt,
      };
    }
    const envActive = isActiveEnvPasscode(envCfg);
    return {
      username: envActive ? envCfg.username : lookupUsername,
      displayName: envActive ? envCfg.username : lookupUsername,
      email: '',
      roleTitle: 'Administrator',
      envManaged: false,
    };
  };

  app.post('/api/auth/setup', (req, res) => {
    const ip = req.ip || 'unknown';
    const limit = checkAuthRateLimit(ip);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many attempts. Try again in ${limit.retryAfterSec}s.`,
      });
      return;
    }

    const envCfg = getEnvAuthConfig();
    if (isActiveEnvPasscode(envCfg) || getStoredAdmin()) {
      res.status(409).json({ error: 'Admin account is already configured. Please sign in or use Admin Sign Up.' });
      return;
    }

    const body = req.body || {};
    const username = String(body.username || '').trim();
    const displayName =
      typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 80) : '';
    const email = typeof body.email === 'string' ? body.email.trim().slice(0, 120) : '';
    const password = String(body.password || '');
    const confirmPassword = String(body.confirmPassword || '');

    if (!/^[a-zA-Z0-9._@-]{2,48}$/.test(username)) {
      recordFailedAuthAttempt(ip);
      res.status(400).json({
        error: 'Username must be 2–48 characters (letters, numbers, ., _, -, @).',
      });
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      recordFailedAuthAttempt(ip);
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      recordFailedAuthAttempt(ip);
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }
    if (password !== confirmPassword) {
      recordFailedAuthAttempt(ip);
      res.status(400).json({ error: 'Passwords do not match.' });
      return;
    }

    try {
      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = hashPasswordScrypt(password, salt);
      claimStoredAdminOnce({
        username,
        passwordHash,
        salt,
        displayName: displayName || username,
        email,
        roleTitle: 'Administrator',
        tokenVersion: 1,
        createdAt: new Date().toISOString(),
      });
      clearAuthAttempts(ip);
      const token = issueAuthToken(username, 1);
      res.status(201).json({ token, user: buildAuthUserProfile(username) });
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error ? err.message : 'Admin account already configured.',
      });
    }
  });

  app.post('/api/auth/signup', (req, res) => {
    const ip = req.ip || 'unknown';
    const limit = checkAuthRateLimit(ip);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many sign-up attempts. Try again in ${limit.retryAfterSec}s.`,
      });
      return;
    }

    const envCfg = getEnvAuthConfig();
    const body = req.body || {};
    const username = String(body.username || '').trim();
    const displayName =
      typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 80) : '';
    const email = typeof body.email === 'string' ? body.email.trim().slice(0, 120) : '';
    const password = String(body.password || '');
    const confirmPassword = String(body.confirmPassword || '');

    if (!/^[a-zA-Z0-9._@-]{2,48}$/.test(username)) {
      recordFailedAuthAttempt(ip);
      res.status(400).json({
        error: 'Username must be 2–48 characters (letters, numbers, ., _, -, @).',
      });
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      recordFailedAuthAttempt(ip);
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      recordFailedAuthAttempt(ip);
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }
    if (password !== confirmPassword) {
      recordFailedAuthAttempt(ip);
      res.status(400).json({ error: 'Passwords do not match.' });
      return;
    }

    if (
      findStoredAccount(username) ||
      (isActiveEnvPasscode(envCfg) && username.toLowerCase() === envCfg.username.toLowerCase())
    ) {
      recordFailedAuthAttempt(ip);
      res.status(409).json({ error: 'An admin account with this username already exists.' });
      return;
    }

    try {
      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = hashPasswordScrypt(password, salt);
      const created = addStoredAccount({
        username,
        passwordHash,
        salt,
        displayName: displayName || username,
        email,
        roleTitle: 'Administrator',
        tokenVersion: 1,
        createdAt: new Date().toISOString(),
      });
      // Count successful sign-ups toward the IP rate limit window to prevent automated account flooding
      recordFailedAuthAttempt(ip);
      const token = issueAuthToken(created.username, 1);
      res.status(201).json({ token, user: buildAuthUserProfile(created.username) });
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error ? err.message : 'Unable to create admin account.',
      });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const ip = req.ip || 'unknown';
    const limit = checkAuthRateLimit(ip);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many sign-in attempts. Try again in ${limit.retryAfterSec}s.`,
      });
      return;
    }

    const body = req.body || {};
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!username || !password) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    const account = findStoredAccount(username);
    if (account) {
      const userOk = constantTimeEquals(username.toLowerCase(), account.username.toLowerCase());
      const passOk = verifyPasswordScrypt(password, account.salt, account.passwordHash);
      if (!userOk || !passOk) {
        recordFailedAuthAttempt(ip);
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }
      clearAuthAttempts(ip);
      const token = issueAuthToken(account.username, account.tokenVersion ?? 1);
      res.json({ token, user: buildAuthUserProfile(account.username) });
      return;
    }

    const envCfg = getEnvAuthConfig();
    if (isActiveEnvPasscode(envCfg)) {
      const userOk = constantTimeEquals(username.toLowerCase(), envCfg.username.toLowerCase());
      const passOk = constantTimeEquals(password, envCfg.passcode);
      if (!userOk || !passOk) {
        recordFailedAuthAttempt(ip);
        res.status(401).json({ error: 'Invalid username or password.' });
        return;
      }
      clearAuthAttempts(ip);
      const token = issueAuthToken(envCfg.username, 1);
      res.json({ token, user: buildAuthUserProfile(envCfg.username) });
      return;
    }

    if (!getStoredAdmin()) {
      res.status(400).json({
        error: 'No admin account configured yet. Complete Admin Sign Up first.',
      });
      return;
    }

    recordFailedAuthAttempt(ip);
    res.status(401).json({ error: 'Invalid username or password.' });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: buildAuthUserProfile(req.authPayload!.sub) });
  });

  app.patch('/api/auth/profile', requireAuth, (req: AuthenticatedRequest, res) => {
    const ip = req.ip || 'unknown';
    const limit = checkAuthRateLimit(ip);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many credential change attempts. Try again in ${limit.retryAfterSec}s.`,
      });
      return;
    }

    const envCfg = getEnvAuthConfig();
    const envActive = isActiveEnvPasscode(envCfg);
    const stored = findStoredAccount(req.authPayload!.sub);
    const isEnvBootstrapUser =
      !stored &&
      envActive &&
      constantTimeEquals(req.authPayload!.sub.toLowerCase(), envCfg.username.toLowerCase());

    if (!stored && !isEnvBootstrapUser) {
      res.status(404).json({ error: 'Admin account not found.' });
      return;
    }

    const currentUsername = stored ? stored.username : envCfg.username;
    const body = req.body || {};
    const nextUsername =
      typeof body.username === 'string' ? body.username.trim() : currentUsername;
    const displayName =
      typeof body.displayName === 'string'
        ? body.displayName.trim().slice(0, 80)
        : stored?.displayName || currentUsername;
    const email =
      typeof body.email === 'string' ? body.email.trim().slice(0, 120) : stored?.email || '';
    const roleTitle =
      typeof body.roleTitle === 'string'
        ? body.roleTitle.trim().slice(0, 60)
        : stored?.roleTitle || 'Administrator';

    if (!/^[a-zA-Z0-9._@-]{2,48}$/.test(nextUsername)) {
      res.status(400).json({
        error: 'Username must be 2–48 characters (letters, numbers, ., _, -, @).',
      });
      return;
    }

    if (
      nextUsername.toLowerCase() !== currentUsername.toLowerCase() &&
      findStoredAccount(nextUsername)
    ) {
      res.status(409).json({ error: 'That username is already in use by another account.' });
      return;
    }

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirmNewPassword =
      typeof body.confirmNewPassword === 'string' ? body.confirmNewPassword : '';

    const usernameChanged = nextUsername !== currentUsername;
    const passwordChanged = newPassword.length > 0;

    if (usernameChanged || passwordChanged) {
      if (!currentPassword) {
        res.status(400).json({
          error: 'Current password is required to change your username or password.',
        });
        return;
      }
      const currentValid = stored
        ? verifyPasswordScrypt(currentPassword, stored.salt, stored.passwordHash)
        : constantTimeEquals(currentPassword, envCfg.passcode);
      if (!currentValid) {
        recordFailedAuthAttempt(ip);
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
      clearAuthAttempts(ip);
    }

    if (passwordChanged) {
      if (newPassword.length < 6 || newPassword.length > 128) {
        res.status(400).json({ error: 'New password must be between 6 and 128 characters.' });
        return;
      }
      if (newPassword !== confirmNewPassword) {
        res.status(400).json({ error: 'New password and confirmation do not match.' });
        return;
      }
    }

    let updated: ReturnType<typeof addStoredAccount>;
    if (stored) {
      updated = updateStoredAccount(stored.username, (acc) => {
        acc.username = nextUsername;
        acc.displayName = displayName || nextUsername;
        acc.email = email;
        acc.roleTitle = roleTitle || 'Administrator';
        acc.updatedAt = new Date().toISOString();
        if (usernameChanged || passwordChanged) {
          acc.tokenVersion = (acc.tokenVersion ?? 1) + 1;
        }
        if (passwordChanged) {
          const nextSalt = crypto.randomBytes(16).toString('hex');
          acc.salt = nextSalt;
          acc.passwordHash = hashPasswordScrypt(newPassword, nextSalt);
        }
      });
    } else {
      const nextSalt = crypto.randomBytes(16).toString('hex');
      const passwordToStore = passwordChanged ? newPassword : envCfg.passcode;
      updated = addStoredAccount({
        username: nextUsername,
        passwordHash: hashPasswordScrypt(passwordToStore, nextSalt),
        salt: nextSalt,
        displayName: displayName || nextUsername,
        email,
        roleTitle: roleTitle || 'Administrator',
        tokenVersion: usernameChanged || passwordChanged ? 2 : 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }

    if (
      (usernameChanged || passwordChanged) &&
      envActive &&
      constantTimeEquals(currentPassword, envCfg.passcode)
    ) {
      const supSalt = crypto.randomBytes(16).toString('hex');
      setSupersededEnvPasscode({
        salt: supSalt,
        hash: hashPasswordScrypt(envCfg.passcode, supSalt),
        rotatedAt: new Date().toISOString(),
      });
    }

    let nextToken: string | undefined;
    if (usernameChanged || passwordChanged) {
      if (req.authPayload?.jti) {
        revokedTokenIds.add(req.authPayload.jti);
      }
      nextToken = issueAuthToken(updated.username, updated.tokenVersion ?? 1);
    }

    res.json({
      ...(nextToken ? { token: nextToken } : {}),
      user: buildAuthUserProfile(updated.username),
    });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.authPayload?.jti) {
      revokedTokenIds.add(req.authPayload.jti);
    }
    res.json({ ok: true });
  });

  // Require valid admin sign-in for all router session & RouterOS management routes
  app.use(['/api/sessions', '/api/router'], requireAuth);

  // Router Sessions CRUD (Persisted locally in ./data/mikromon-store.json)
  app.get('/api/sessions', (_req, res) => {
    res.json({ sessions: listStoredSessions().map(sanitizeSession) });
  });

  app.post('/api/sessions', async (req, res) => {
    try {
      const body = req.body || {};
      const sessionName = String(body.sessionName || '').trim();
      if (!sessionName) {
        res.status(400).json({ error: 'Session name is required.' });
        return;
      }
      const mode = body.mode === 'rest' ? 'rest' : 'api';
      const host = String(body.host || '').trim();
      const port = parseNum(body.port, mode === 'rest' ? 443 : 8728);
      validateRouterTarget(host, port);

      let trafficInterface = String(body.trafficInterface || '').trim();
      if (!trafficInterface || trafficInterface.toLowerCase() === 'auto') {
        try {
          const wan = await detectRouterWanInterface({
            mode,
            host,
            port,
            username: String(body.username || 'admin').trim(),
            password: String(body.password || ''),
            useTls: Boolean(body.useTls),
          });
          trafficInterface = wan.detectedWanInterface || 'ether1';
        } catch {
          trafficInterface = 'auto';
        }
      }

      const created: StoredSession = {
        id: `rt-${Date.now().toString(36)}`,
        sessionName,
        mode,
        host,
        port,
        username: String(body.username || 'admin').trim(),
        password: String(body.password || ''),
        useTls: Boolean(body.useTls),
        hotspotName: String(body.hotspotName || sessionName).trim(),
        dnsName: String(body.dnsName || 'hotspot.local').trim(),
        currency: String(body.currency || 'USD').trim(),
        trafficInterface: trafficInterface || 'ether1',
        liveReport: body.liveReport !== false,
        boardHint: String(body.boardHint || 'MikroTik RouterOS').trim(),
      };
      addStoredSession(created);
      res.status(201).json({ session: sanitizeSession(created) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid session data' });
    }
  });

  app.put('/api/sessions/:id', (req, res) => {
    try {
      const existing = getStoredSession(req.params.id);
      const body = req.body || {};
      const nextMode = body.mode === 'api' || body.mode === 'rest' ? body.mode : existing.mode;
      const nextHost = body.host !== undefined ? String(body.host).trim() : existing.host;
      const nextPort = body.port !== undefined ? parseNum(body.port, existing.port) : existing.port;
      validateRouterTarget(nextHost, nextPort);

      const updated = updateStoredSession(req.params.id, (s) => {
        s.sessionName =
          body.sessionName !== undefined ? String(body.sessionName).trim() : s.sessionName;
        s.mode = nextMode;
        s.host = nextHost;
        s.port = nextPort;
        s.username = body.username !== undefined ? String(body.username).trim() : s.username;
        if (typeof body.password === 'string' && body.password.length > 0) {
          s.password = body.password;
        }
        if (body.useTls !== undefined) s.useTls = Boolean(body.useTls);
        if (body.hotspotName !== undefined) s.hotspotName = String(body.hotspotName).trim();
        if (body.dnsName !== undefined) s.dnsName = String(body.dnsName).trim();
        if (body.currency !== undefined) s.currency = String(body.currency).trim();
        if (body.trafficInterface !== undefined)
          s.trafficInterface = String(body.trafficInterface).trim();
        if (body.liveReport !== undefined) s.liveReport = Boolean(body.liveReport);
      });

      res.json({ session: sanitizeSession(updated) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update session' });
    }
  });

  app.delete('/api/sessions/:id', (req, res) => {
    const removed = deleteStoredSession(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/sessions/:id/password', (req, res) => {
    try {
      const s = getStoredSession(req.params.id);
      res.json({ password: s.password || '' });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Session not found.' });
    }
  });

  app.post('/api/sessions/detect-wan', async (req, res) => {
    try {
      const b = req.body || {};
      let params;
      if (typeof b.sessionId === 'string' && b.sessionId.trim()) {
        const s = getStoredSession(b.sessionId.trim());
        params = getConnParams(s);
      } else {
        const mode = b.mode === 'rest' ? 'rest' : 'api';
        const host = String(b.host || '').trim();
        const port = parseNum(b.port, mode === 'rest' ? 443 : 8728);
        validateRouterTarget(host, port);
        params = {
          mode,
          host,
          port,
          username: String(b.username || 'admin').trim(),
          password: String(b.password || ''),
          useTls: Boolean(b.useTls),
        } as const;
      }

      const result = await detectRouterWanInterface(params);
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to auto-detect WAN interface.',
      });
    }
  });

  app.post('/api/sessions/detect-hotspot', async (req, res) => {
    try {
      const b = req.body || {};
      let params;
      let fallbackName = 'Hotspot WiFi';
      if (typeof b.sessionId === 'string' && b.sessionId.trim()) {
        const s = getStoredSession(b.sessionId.trim());
        params = getConnParams(s);
        fallbackName = s.hotspotName || s.sessionName;
      } else {
        const mode = b.mode === 'rest' ? 'rest' : 'api';
        const host = String(b.host || '').trim();
        const port = parseNum(b.port, mode === 'rest' ? 443 : 8728);
        validateRouterTarget(host, port);
        params = {
          mode,
          host,
          port,
          username: String(b.username || 'admin').trim(),
          password: String(b.password || ''),
          useTls: Boolean(b.useTls),
        } as const;
      }

      const [
        idSettled,
        profSettled,
        srvSettled,
        ifaceSettled,
        routeSettled,
        addrSettled,
        dhcpSettled,
        pppoeSettled,
        listSettled,
      ] = await runRouterOSBatch(params, [
        { path: '/system/identity/print' },
        { path: '/ip/hotspot/profile/print' },
        { path: '/ip/hotspot/print' },
        { path: '/interface/print' },
        { path: '/ip/route/print' },
        { path: '/ip/address/print' },
        { path: '/ip/dhcp-client/print' },
        { path: '/interface/pppoe-client/print' },
        { path: '/interface/list/member/print' },
      ]);

      if (profSettled.status === 'rejected' && idSettled.status === 'rejected' && ifaceSettled.status === 'rejected') {
        throw profSettled.reason;
      }

      const idRows = idSettled.status === 'fulfilled' ? idSettled.value : [];
      const profRows = profSettled.status === 'fulfilled' ? profSettled.value : [];
      const srvRows = srvSettled.status === 'fulfilled' ? srvSettled.value : [];
      const { profiles, detectedDnsName } = mapHotspotServerProfiles(profRows, srvRows);

      const interfaces =
        ifaceSettled.status === 'fulfilled' ? mapRouterOSInterfaces(ifaceSettled.value) : [];
      const wan = detectWanInterfaceFromRows({
        interfaces,
        routeRows: routeSettled.status === 'fulfilled' ? routeSettled.value : [],
        addressRows: addrSettled.status === 'fulfilled' ? addrSettled.value : [],
        dhcpClientRows: dhcpSettled.status === 'fulfilled' ? dhcpSettled.value : [],
        pppoeClientRows: pppoeSettled.status === 'fulfilled' ? pppoeSettled.value : [],
        listMemberRows: listSettled.status === 'fulfilled' ? listSettled.value : [],
      });

      res.json({
        identity: String(idRows[0]?.name ?? fallbackName),
        detectedDnsName,
        detectedWanInterface: wan.detectedWanInterface,
        wanMethod: wan.wanMethod,
        wanCandidates: wan.wanCandidates,
        serverProfiles: profiles,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to detect Hotspot Server Profile DNS name.',
      });
    }
  });

  app.post('/api/sessions/:id/test', async (req, res) => {
    try {
      const s = getStoredSession(req.params.id);
      const params = getConnParams(s);
      const [
        resSettled,
        idSettled,
        hsProfSettled,
        hsSrvSettled,
        ifaceSettled,
        routeSettled,
        addrSettled,
        dhcpSettled,
        pppoeSettled,
        listSettled,
      ] = await runRouterOSBatch(params, [
        { path: '/system/resource/print' },
        { path: '/system/identity/print' },
        { path: '/ip/hotspot/profile/print' },
        { path: '/ip/hotspot/print' },
        { path: '/interface/print' },
        { path: '/ip/route/print' },
        { path: '/ip/address/print' },
        { path: '/ip/dhcp-client/print' },
        { path: '/interface/pppoe-client/print' },
        { path: '/interface/list/member/print' },
      ]);
      if (resSettled.status === 'rejected') {
        throw resSettled.reason;
      }
      const resourceRows = resSettled.value;
      const identityRows = idSettled.status === 'fulfilled' ? idSettled.value : [];
      const hsProfRows = hsProfSettled.status === 'fulfilled' ? hsProfSettled.value : [];
      const hsSrvRows = hsSrvSettled.status === 'fulfilled' ? hsSrvSettled.value : [];
      const { profiles: serverProfiles, detectedDnsName } = mapHotspotServerProfiles(
        hsProfRows,
        hsSrvRows
      );
      const interfaces =
        ifaceSettled.status === 'fulfilled' ? mapRouterOSInterfaces(ifaceSettled.value) : [];
      const wan = detectWanInterfaceFromRows({
        interfaces,
        routeRows: routeSettled.status === 'fulfilled' ? routeSettled.value : [],
        addressRows: addrSettled.status === 'fulfilled' ? addrSettled.value : [],
        dhcpClientRows: dhcpSettled.status === 'fulfilled' ? dhcpSettled.value : [],
        pppoeClientRows: pppoeSettled.status === 'fulfilled' ? pppoeSettled.value : [],
        listMemberRows: listSettled.status === 'fulfilled' ? listSettled.value : [],
      });

      const r = resourceRows[0] || {};
      const identity = String(identityRows[0]?.name ?? s.sessionName);
      const boardName = String(r['board-name'] ?? 'MikroTik');
      const version = String(r.version ?? 'RouterOS');
      const ifaceNames = new Set(interfaces.map((i) => i.name));

      updateStoredSession(s.id, (stored) => {
        stored.boardHint = boardName;
        stored.versionHint = version;
        stored.lastConnectedAt = new Date().toISOString();
        if (detectedDnsName && (!stored.dnsName || stored.dnsName === 'hotspot.local')) {
          stored.dnsName = detectedDnsName;
        }
        if (
          wan.detectedWanInterface &&
          (!stored.trafficInterface ||
            stored.trafficInterface === 'auto' ||
            (ifaceNames.size > 0 && !ifaceNames.has(stored.trafficInterface)))
        ) {
          stored.trafficInterface = wan.detectedWanInterface;
        }
      });

      res.json({
        connected: true,
        mode: s.mode,
        identity,
        boardName,
        version,
        detectedDnsName,
        detectedWanInterface: wan.detectedWanInterface,
        wanMethod: wan.wanMethod,
        wanCandidates: wan.wanCandidates,
        serverProfiles,
        message: `Authenticated with ${identity} via ${s.mode.toUpperCase()}${detectedDnsName ? ` · DNS: ${detectedDnsName}` : ''}${wan.detectedWanInterface ? ` · WAN: ${wan.detectedWanInterface}` : ''}.`,
      });
    } catch (err) {
      res.status(502).json({
        connected: false,
        error: err instanceof Error ? err.message : 'Router connection failed.',
      });
    }
  });

  // Overview
  app.get('/api/router/:sessionId/overview', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const [
        resSettled,
        idSettled,
        ifaceSettled,
        userSettled,
        activeSettled,
        profileSettled,
        logSettled,
        pppSecretSettled,
        pppActiveSettled,
        hsProfSettled,
        hsSrvSettled,
        cookieSettled,
        routeSettled,
        addrSettled,
        dhcpSettled,
        pppoeClientSettled,
        listMemberSettled,
        healthSettled,
        scriptSettled,
        schedSettled,
      ] = await runRouterOSBatch(params, [
        { path: '/system/resource/print' },
        { path: '/system/identity/print' },
        { path: '/interface/print' },
        { path: '/ip/hotspot/user/print' },
        { path: '/ip/hotspot/active/print' },
        { path: '/ip/hotspot/user/profile/print' },
        { path: '/log/print' },
        { path: '/ppp/secret/print' },
        { path: '/ppp/active/print' },
        { path: '/ip/hotspot/profile/print' },
        { path: '/ip/hotspot/print' },
        { path: '/ip/hotspot/cookie/print' },
        { path: '/ip/route/print' },
        { path: '/ip/address/print' },
        { path: '/ip/dhcp-client/print' },
        { path: '/interface/pppoe-client/print' },
        { path: '/interface/list/member/print' },
        { path: '/system/health/print' },
        { path: '/system/script/print' },
        { path: '/system/scheduler/print' },
      ]);

      if (resSettled.status === 'rejected') {
        throw resSettled.reason;
      }

      const resRows = resSettled.value;
      const healthRows = healthSettled.status === 'fulfilled' ? healthSettled.value : [];
      const scriptRows = scriptSettled.status === 'fulfilled' ? scriptSettled.value : [];
      const schedRows = schedSettled.status === 'fulfilled' ? schedSettled.value : [];
      const idRows = idSettled.status === 'fulfilled' ? idSettled.value : [];
      const ifaceRows = ifaceSettled.status === 'fulfilled' ? ifaceSettled.value : [];
      const userRows = userSettled.status === 'fulfilled' ? userSettled.value : [];
      const activeRows = activeSettled.status === 'fulfilled' ? activeSettled.value : [];
      const profileRows = profileSettled.status === 'fulfilled' ? profileSettled.value : [];
      const logRows = logSettled.status === 'fulfilled' ? logSettled.value : [];
      const pppSecretRows = pppSecretSettled.status === 'fulfilled' ? pppSecretSettled.value : [];
      const pppActiveRows = pppActiveSettled.status === 'fulfilled' ? pppActiveSettled.value : [];
      const hsProfRows = hsProfSettled.status === 'fulfilled' ? hsProfSettled.value : [];
      const hsSrvRows = hsSrvSettled.status === 'fulfilled' ? hsSrvSettled.value : [];
      const cookieRows = cookieSettled.status === 'fulfilled' ? cookieSettled.value : [];
      const { profiles: hotspotServerProfiles, detectedDnsName } = mapHotspotServerProfiles(
        hsProfRows,
        hsSrvRows
      );

      const mappedInterfaces = mapRouterOSInterfaces(ifaceRows);
      const wan = detectWanInterfaceFromRows({
        interfaces: mappedInterfaces,
        routeRows: routeSettled.status === 'fulfilled' ? routeSettled.value : [],
        addressRows: addrSettled.status === 'fulfilled' ? addrSettled.value : [],
        dhcpClientRows: dhcpSettled.status === 'fulfilled' ? dhcpSettled.value : [],
        pppoeClientRows: pppoeClientSettled.status === 'fulfilled' ? pppoeClientSettled.value : [],
        listMemberRows: listMemberSettled.status === 'fulfilled' ? listMemberSettled.value : [],
      });
      const ifaceNames = new Set(mappedInterfaces.map((i) => i.name));

      const { reports, generatedVouchers } = await fetchLiveReports(s, {
        scriptRows,
        userRows,
        profileRows,
        activeRows,
        schedRows,
      });
      const { todayRevenue, monthRevenue, generatedRevenue, generatedCount } =
        summarizeSalesReports(reports, generatedVouchers);

      const r = resRows[0] || {};
      const boardName = String(r['board-name'] ?? 'MikroTik');
      const version = String(r.version ?? 'RouterOS');

      updateStoredSession(s.id, (stored) => {
        stored.boardHint = boardName;
        stored.versionHint = version;
        stored.lastConnectedAt = new Date().toISOString();
        if (detectedDnsName && (!stored.dnsName || stored.dnsName === 'hotspot.local')) {
          stored.dnsName = detectedDnsName;
        }
        if (
          wan.detectedWanInterface &&
          (!stored.trafficInterface ||
            stored.trafficInterface === 'auto' ||
            (ifaceNames.size > 0 && !ifaceNames.has(stored.trafficInterface)))
        ) {
          stored.trafficInterface = wan.detectedWanInterface;
        }
      });

      const resource = mapSystemResource(
        r,
        String(idRows[0]?.name ?? s.sessionName),
        healthRows
      );
      const logs: RouterLogEntry[] = logRows
        .slice(-25)
        .reverse()
        .map((l, idx) => ({
          id: String(l['.id'] ?? idx),
          time: String(l.time ?? ''),
          topics: String(l.topics ?? 'info'),
          message: String(l.message ?? ''),
        }));
      res.json({
        resource,
        interfaces: mappedInterfaces,
        activeCount: activeRows.length,
        userCount: userRows.length,
        profileCount: profileRows.length,
        pppoeActiveCount: pppActiveRows.length,
        pppoeSecretCount: pppSecretRows.length,
        macCookieCount: cookieRows.length,
        detectedDnsName,
        detectedWanInterface: wan.detectedWanInterface,
        wanMethod: wan.wanMethod,
        wanCandidates: wan.wanCandidates,
        hotspotServerProfiles,
        todayRevenue,
        monthRevenue,
        generatedRevenue,
        generatedCount,
        logs,
        mode: s.mode,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch overview' });
    }
  });

  // Lightweight live system resource polling endpoint (CPU, RAM, HDD, uptime, health)
  app.get('/api/router/:sessionId/resources', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const [resSettled, idSettled, healthSettled] = await runRouterOSBatch(params, [
        { path: '/system/resource/print' },
        { path: '/system/identity/print' },
        { path: '/system/health/print' },
      ]);
      if (resSettled.status === 'rejected') {
        throw resSettled.reason;
      }
      const resRow = resSettled.value[0] || {};
      const idRows = idSettled.status === 'fulfilled' ? idSettled.value : [];
      const healthRows = healthSettled.status === 'fulfilled' ? healthSettled.value : [];
      const identity = String(idRows[0]?.name ?? s.sessionName);
      res.json({
        resource: mapSystemResource(resRow, identity, healthRows),
        sampledAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch live system resources',
      });
    }
  });

  // Track routers that require single-interface /interface/monitor-traffic calls
  const multiMonitorUnsupported = new Set<string>();

  // Real-time traffic polling endpoint (all interfaces + selected chart sample, v5/v6/v7 safe)
  app.get('/api/router/:sessionId/traffic', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const includeResource =
        req.query.includeResource === '1' || req.query.includeResource === 'true';

      let ifaceRows: Array<Record<string, unknown>> = [];
      let liveResource: SystemResource | undefined;

      if (includeResource) {
        const [ifaceSettled, resSettled, healthSettled] = await runRouterOSBatch(params, [
          { path: '/interface/print' },
          { path: '/system/resource/print' },
          { path: '/system/health/print' },
        ]);
        if (ifaceSettled.status === 'rejected') {
          throw ifaceSettled.reason;
        }
        ifaceRows = ifaceSettled.value;
        if (resSettled.status === 'fulfilled' && resSettled.value[0]) {
          const healthRows = healthSettled.status === 'fulfilled' ? healthSettled.value : [];
          liveResource = mapSystemResource(resSettled.value[0], s.sessionName, healthRows);
        }
      } else {
        ifaceRows = await runRouterOSCommand(params, '/interface/print');
      }

      const interfaces = mapRouterOSInterfaces(ifaceRows);
      const fallbackIface = interfaces[0]?.name || 'ether1';
      const requestedIface = String(req.query.iface || '').trim();
      const sessionIface = s.trafficInterface && s.trafficInterface !== 'auto' ? s.trafficInterface : '';
      const iface = requestedIface && requestedIface !== 'auto' ? requestedIface : sessionIface || fallbackIface;
      const runningNames = interfaces.filter((i) => i.running && !i.disabled).map((i) => i.name);
      const targetList = Array.from(
        new Set(runningNames.length > 0 ? [iface, ...runningNames] : [iface])
      ).slice(0, 12);

      let monitorRows: Array<Record<string, unknown>> = [];
      const sessionMonitorKey = `${s.id}:${s.host}:${s.port}:${s.mode}`;
      const runSingleBatchFallback = async () => {
        const batchResults = await runRouterOSBatch(
          params,
          targetList.slice(0, 8).map((name) => ({
            path: '/interface/monitor-traffic',
            args: { interface: name, once: '' },
          }))
        );
        batchResults.forEach((result, idx) => {
          if (result.status === 'fulfilled' && result.value[0]) {
            monitorRows.push({
              ...result.value[0],
              name: result.value[0].name ?? targetList[idx],
            });
          }
        });
      };

      if (multiMonitorUnsupported.has(sessionMonitorKey)) {
        await runSingleBatchFallback();
      } else {
        try {
          monitorRows = await runRouterOSCommand(params, '/interface/monitor-traffic', {
            interface: targetList.join(','),
            once: '',
          });
        } catch {
          // Legacy RouterOS v5/early v6 only accepts a single interface per monitor-traffic call
          multiMonitorUnsupported.add(sessionMonitorKey);
          await runSingleBatchFallback();
        }
      }

      const byName = new Map<string, Record<string, unknown>>();
      for (const row of monitorRows) {
        const name = String(row.name ?? iface);
        byName.set(name, row);
      }

      for (const item of interfaces) {
        const hit = byName.get(item.name);
        if (hit) {
          item.rxBitsPerSecond = parseNum(hit['rx-bits-per-second']);
          item.txBitsPerSecond = parseNum(hit['tx-bits-per-second']);
        }
      }

      const selectedRow = byName.get(iface) || monitorRows[0] || {};
      res.json({
        sample: {
          timestamp: Date.now(),
          timeLabel: new Date().toTimeString().slice(0, 8),
          interfaceName: iface,
          rxBps: parseNum(selectedRow['rx-bits-per-second']),
          txBps: parseNum(selectedRow['tx-bits-per-second']),
          rxPps: parseNum(selectedRow['rx-packets-per-second']),
          txPps: parseNum(selectedRow['tx-packets-per-second']),
        },
        interfaces,
        ...(liveResource ? { resource: liveResource, sampledAt: new Date().toISOString() } : {}),
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to read traffic sample' });
    }
  });

  app.get('/api/router/:sessionId/interfaces', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const rows = await runRouterOSCommand(getConnParams(s), '/interface/print');
      res.json({ interfaces: mapRouterOSInterfaces(rows) });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to list interfaces' });
    }
  });

  app.get('/api/router/:sessionId/interfaces/link-status', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const [ifaceSettled, etherSettled, bridgePortSettled] = await runRouterOSBatch(params, [
        { path: '/interface/print' },
        { path: '/interface/ethernet/print' },
        { path: '/interface/bridge/port/print' },
      ]);
      if (ifaceSettled.status === 'rejected') {
        throw ifaceSettled.reason;
      }

      const baseInterfaces = mapRouterOSInterfaces(ifaceSettled.value);
      const etherRows = etherSettled.status === 'fulfilled' ? etherSettled.value : [];
      const bridgePortRows = bridgePortSettled.status === 'fulfilled' ? bridgePortSettled.value : [];

      const etherNames = Array.from(
        new Set(
          [
            ...etherRows.map((r) => String(r.name ?? '').trim()),
            ...baseInterfaces.filter((i) => i.isEthernet).map((i) => i.name),
          ].filter(Boolean)
        )
      ).slice(0, 24);

      let monitorRows: Array<Record<string, unknown>> = [];
      if (etherNames.length > 0) {
        try {
          monitorRows = await runRouterOSCommand(params, '/interface/ethernet/monitor', {
            numbers: etherNames.join(','),
            once: '',
          });
        } catch {
          const singleResults = await runRouterOSBatch(
            params,
            etherNames.map((name) => ({
              path: '/interface/ethernet/monitor',
              args: { numbers: name, once: '' },
            }))
          );
          for (const settled of singleResults) {
            if (settled.status === 'fulfilled' && Array.isArray(settled.value)) {
              monitorRows.push(...settled.value);
            }
          }
        }
      }

      const interfaces = mergeInterfaceLinkDetails(
        baseInterfaces,
        etherRows,
        monitorRows,
        bridgePortRows
      );
      res.json({ interfaces, checkedAt: new Date().toISOString() });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to inspect interface cable link status',
      });
    }
  });

  app.post('/api/router/:sessionId/interfaces/cable-test', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const interfaceName = validateInterfaceTargetName(req.body?.interfaceName);

      // Always inspect live ethernet monitor alongside TDR cable-test
      let monitorRow: Record<string, unknown> = {};
      try {
        const monRows = await runRouterOSCommand(params, '/interface/ethernet/monitor', {
          numbers: interfaceName,
          once: '',
        });
        monitorRow = monRows[0] || {};
      } catch {
        // Non-ethernet/virtual ports don't expose ethernet/monitor
      }

      let testRow: Record<string, unknown> | null = null;
      let cableTestError: string | null = null;
      try {
        const rows = await runRouterOSCommand(
          params,
          '/interface/ethernet/cable-test',
          { numbers: interfaceName, once: '' },
          15000
        );
        testRow = rows[0] || null;
      } catch (err) {
        cableTestError = err instanceof Error ? err.message : 'Cable test unavailable';
      }

      const cablePairsRaw = String(testRow?.['cable-pairs'] ?? '').trim();
      const supported = Boolean(testRow) && !cableTestError;
      const status =
        String(testRow?.status ?? monitorRow.status ?? (supported ? 'unknown' : 'unsupported')).trim();

      const result: CableTestResult = {
        interfaceName,
        supported,
        status,
        cablePairsRaw,
        pairs: parseCablePairs(cablePairsRaw),
        rate: String(monitorRow.rate ?? '').trim() || undefined,
        fullDuplex:
          monitorRow['full-duplex'] !== undefined
            ? parseBool(monitorRow['full-duplex'])
            : undefined,
        autoNegotiation: String(monitorRow['auto-negotiation'] ?? '').trim() || undefined,
        linkPartnerAdvertising:
          String(monitorRow['link-partner-advertising'] ?? '').trim() || undefined,
        sfpModulePresent:
          monitorRow['sfp-module-present'] !== undefined
            ? parseBool(monitorRow['sfp-module-present'])
            : undefined,
        sfpType: String(monitorRow['sfp-type'] ?? '').trim() || undefined,
        sfpVendorName: String(monitorRow['sfp-vendor-name'] ?? '').trim() || undefined,
        sfpTemperature: String(monitorRow['sfp-temperature'] ?? '').trim() || undefined,
        sfpRxPower: String(monitorRow['sfp-rx-power'] ?? '').trim() || undefined,
        sfpTxPower: String(monitorRow['sfp-tx-power'] ?? '').trim() || undefined,
        checkedAt: new Date().toISOString(),
        note: cableTestError
          ? `Hardware TDR cable-test not supported on ${interfaceName} (${cableTestError}). Showing live link monitor telemetry.`
          : undefined,
      };
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to run cable test',
      });
    }
  });

  app.patch('/api/router/:sessionId/interfaces/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const args: Record<string, string> = { '.id': req.params.id };
      if (typeof b.name === 'string' && b.name.trim()) args.name = b.name.trim();
      if (typeof b.comment === 'string') args.comment = b.comment.trim();
      if (typeof b.disabled === 'boolean') args.disabled = b.disabled ? 'yes' : 'no';
      await runRouterOSCommand(getConnParams(s), '/interface/set', args);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update interface' });
    }
  });

  // Full Queue Management (Simple Queues, Queue Tree, Queue Types)
  app.get('/api/router/:sessionId/queues', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const rows = await runRouterOSCommand(getConnParams(s), '/queue/simple/print');
      res.json({ queues: rows.map(mapSimpleQueueRow) });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to list queues' });
    }
  });

  app.get('/api/router/:sessionId/queues/full', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const [simpleSettled, treeSettled, typeSettled] = await runRouterOSBatch(getConnParams(s), [
        { path: '/queue/simple/print' },
        { path: '/queue/tree/print' },
        { path: '/queue/type/print' },
      ]);
      if (simpleSettled.status === 'rejected') {
        throw simpleSettled.reason;
      }
      res.json({
        simpleQueues: simpleSettled.value.map(mapSimpleQueueRow),
        queueTrees: treeSettled.status === 'fulfilled' ? treeSettled.value.map(mapQueueTreeRow) : [],
        queueTypes: typeSettled.status === 'fulfilled' ? typeSettled.value.map(mapQueueTypeRow) : [],
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch queues' });
    }
  });

  app.post('/api/router/:sessionId/queues', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const name = String(b.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Queue name is required.' });
        return;
      }
      const args: Record<string, string> = {
        name,
        target: String(b.target || '0.0.0.0/0').trim(),
        'max-limit': String(b.maxLimit || '10M/10M').trim(),
      };
      if (b.dst && String(b.dst).trim()) args.dst = String(b.dst).trim();
      if (b.parent && String(b.parent).trim() && b.parent !== 'none') {
        args.parent = String(b.parent).trim();
      }
      if (b.burstLimit && String(b.burstLimit).trim()) {
        args['burst-limit'] = String(b.burstLimit).trim();
      }
      if (b.burstThreshold && String(b.burstThreshold).trim()) {
        args['burst-threshold'] = String(b.burstThreshold).trim();
      }
      if (b.burstTime && String(b.burstTime).trim()) {
        args['burst-time'] = String(b.burstTime).trim();
      }
      if (b.limitAt && String(b.limitAt).trim()) {
        args['limit-at'] = String(b.limitAt).trim();
      }
      if (b.priority && String(b.priority).trim()) {
        args.priority = String(b.priority).trim();
      }
      if (b.queueType && String(b.queueType).trim()) {
        args.queue = String(b.queueType).trim();
      }
      if (b.packetMarks && String(b.packetMarks).trim()) {
        args['packet-marks'] = String(b.packetMarks).trim();
      }
      if (typeof b.disabled === 'boolean') {
        args.disabled = b.disabled ? 'yes' : 'no';
      }
      if (b.comment && String(b.comment).trim()) args.comment = String(b.comment).trim();
      await runRouterOSCommand(getConnParams(s), '/queue/simple/add', args);
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create queue' });
    }
  });

  app.put('/api/router/:sessionId/queues/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const args: Record<string, string> = { '.id': req.params.id };
      if (typeof b.name === 'string' && b.name.trim()) args.name = b.name.trim();
      if (typeof b.target === 'string' && b.target.trim()) args.target = b.target.trim();
      if (typeof b.dst === 'string') args.dst = b.dst.trim();
      if (typeof b.parent === 'string') args.parent = b.parent.trim() || 'none';
      if (typeof b.maxLimit === 'string') args['max-limit'] = b.maxLimit.trim();
      if (typeof b.burstLimit === 'string') args['burst-limit'] = b.burstLimit.trim() || '0/0';
      if (typeof b.burstThreshold === 'string') {
        args['burst-threshold'] = b.burstThreshold.trim() || '0/0';
      }
      if (typeof b.burstTime === 'string') args['burst-time'] = b.burstTime.trim() || '0s/0s';
      if (typeof b.limitAt === 'string') args['limit-at'] = b.limitAt.trim() || '0/0';
      if (typeof b.priority === 'string' && b.priority.trim()) args.priority = b.priority.trim();
      if (typeof b.queueType === 'string' && b.queueType.trim()) args.queue = b.queueType.trim();
      if (typeof b.packetMarks === 'string') args['packet-marks'] = b.packetMarks.trim();
      if (typeof b.comment === 'string') args.comment = b.comment.trim();
      if (typeof b.disabled === 'boolean') args.disabled = b.disabled ? 'yes' : 'no';
      await runRouterOSCommand(getConnParams(s), '/queue/simple/set', args);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update queue' });
    }
  });

  app.delete('/api/router/:sessionId/queues/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/queue/simple/remove', { '.id': req.params.id });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete queue' });
    }
  });

  app.post('/api/router/:sessionId/queues/:id/move', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const destination = String(req.body?.destination || '').trim();
      if (!destination) {
        res.status(400).json({ error: 'Target queue destination is required.' });
        return;
      }
      await runRouterOSCommand(getConnParams(s), '/queue/simple/move', {
        numbers: req.params.id,
        destination,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to reorder queue' });
    }
  });

  app.post('/api/router/:sessionId/queues/reset-all-counters', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/queue/simple/reset-counters-all');
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to reset queue counters' });
    }
  });

  app.post('/api/router/:sessionId/queues/:id/reset-counters', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/queue/simple/reset-counters', {
        numbers: req.params.id,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to reset queue counters' });
    }
  });

  // Queue Tree CRUD (/queue/tree)
  app.post('/api/router/:sessionId/queue-trees', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const name = String(b.name || '').trim();
      const parent = String(b.parent || 'global').trim();
      if (!name || !parent) {
        res.status(400).json({ error: 'Queue tree name and parent are required.' });
        return;
      }
      const args: Record<string, string> = {
        name,
        parent,
        queue: String(b.queueType || 'default-small').trim(),
        priority: String(b.priority ?? 8),
      };
      if (b.packetMark && String(b.packetMark).trim()) {
        args['packet-mark'] = String(b.packetMark).trim();
      }
      if (b.limitAt && String(b.limitAt).trim()) args['limit-at'] = String(b.limitAt).trim();
      if (b.maxLimit && String(b.maxLimit).trim()) args['max-limit'] = String(b.maxLimit).trim();
      if (b.burstLimit && String(b.burstLimit).trim()) {
        args['burst-limit'] = String(b.burstLimit).trim();
      }
      if (b.burstThreshold && String(b.burstThreshold).trim()) {
        args['burst-threshold'] = String(b.burstThreshold).trim();
      }
      if (b.burstTime && String(b.burstTime).trim()) {
        args['burst-time'] = String(b.burstTime).trim();
      }
      if (typeof b.disabled === 'boolean') args.disabled = b.disabled ? 'yes' : 'no';
      if (b.comment && String(b.comment).trim()) args.comment = String(b.comment).trim();
      await runRouterOSCommand(getConnParams(s), '/queue/tree/add', args);
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create queue tree' });
    }
  });

  app.put('/api/router/:sessionId/queue-trees/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const args: Record<string, string> = { '.id': req.params.id };
      if (typeof b.name === 'string' && b.name.trim()) args.name = b.name.trim();
      if (typeof b.parent === 'string' && b.parent.trim()) args.parent = b.parent.trim();
      if (typeof b.packetMark === 'string') args['packet-mark'] = b.packetMark.trim();
      if (typeof b.queueType === 'string' && b.queueType.trim()) args.queue = b.queueType.trim();
      if (b.priority !== undefined) args.priority = String(b.priority);
      if (typeof b.limitAt === 'string') args['limit-at'] = b.limitAt.trim() || '0';
      if (typeof b.maxLimit === 'string') args['max-limit'] = b.maxLimit.trim() || '0';
      if (typeof b.burstLimit === 'string') args['burst-limit'] = b.burstLimit.trim() || '0';
      if (typeof b.burstThreshold === 'string') {
        args['burst-threshold'] = b.burstThreshold.trim() || '0';
      }
      if (typeof b.burstTime === 'string') args['burst-time'] = b.burstTime.trim() || '0s';
      if (typeof b.comment === 'string') args.comment = b.comment.trim();
      if (typeof b.disabled === 'boolean') args.disabled = b.disabled ? 'yes' : 'no';
      await runRouterOSCommand(getConnParams(s), '/queue/tree/set', args);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update queue tree' });
    }
  });

  app.delete('/api/router/:sessionId/queue-trees/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/queue/tree/remove', { '.id': req.params.id });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete queue tree' });
    }
  });

  app.post('/api/router/:sessionId/queue-trees/reset-all-counters', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/queue/tree/reset-counters-all');
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to reset queue tree counters' });
    }
  });

  app.post('/api/router/:sessionId/queue-trees/:id/reset-counters', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/queue/tree/reset-counters', {
        numbers: req.params.id,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to reset queue tree counters' });
    }
  });

  // Queue Types CRUD (/queue/type)
  app.post('/api/router/:sessionId/queue-types', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const name = String(b.name || '').trim();
      const kind = String(b.kind || 'pcq').trim();
      if (!name || !kind) {
        res.status(400).json({ error: 'Queue type name and kind are required.' });
        return;
      }
      const args: Record<string, string> = { name, kind };
      if (kind === 'pcq') {
        if (b.pcqRate !== undefined && String(b.pcqRate).trim()) args['pcq-rate'] = String(b.pcqRate).trim();
        if (b.pcqLimit !== undefined && String(b.pcqLimit).trim()) args['pcq-limit'] = String(b.pcqLimit).trim();
        if (b.pcqTotalLimit !== undefined && String(b.pcqTotalLimit).trim()) {
          args['pcq-total-limit'] = String(b.pcqTotalLimit).trim();
        }
        if (b.pcqClassifier !== undefined && String(b.pcqClassifier).trim()) {
          args['pcq-classifier'] = String(b.pcqClassifier).trim();
        }
      } else if (kind === 'pfifo' && b.pfifoLimit) {
        args['pfifo-limit'] = String(b.pfifoLimit).trim();
      } else if (kind === 'bfifo' && b.bfifoLimit) {
        args['bfifo-limit'] = String(b.bfifoLimit).trim();
      } else if (kind === 'sfq') {
        if (b.sfqPerturb) args['sfq-perturb'] = String(b.sfqPerturb).trim();
        if (b.sfqAllot) args['sfq-allot'] = String(b.sfqAllot).trim();
      }
      await runRouterOSCommand(getConnParams(s), '/queue/type/add', args);
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create queue type' });
    }
  });

  app.put('/api/router/:sessionId/queue-types/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const args: Record<string, string> = { '.id': req.params.id };
      if (typeof b.name === 'string' && b.name.trim()) args.name = b.name.trim();
      if (typeof b.kind === 'string' && b.kind.trim()) args.kind = b.kind.trim();
      if (typeof b.pcqRate === 'string') args['pcq-rate'] = b.pcqRate.trim() || '0';
      if (typeof b.pcqLimit === 'string' && b.pcqLimit.trim()) args['pcq-limit'] = b.pcqLimit.trim();
      if (typeof b.pcqTotalLimit === 'string' && b.pcqTotalLimit.trim()) {
        args['pcq-total-limit'] = b.pcqTotalLimit.trim();
      }
      if (typeof b.pcqClassifier === 'string') args['pcq-classifier'] = b.pcqClassifier.trim();
      if (typeof b.pfifoLimit === 'string' && b.pfifoLimit.trim()) {
        args['pfifo-limit'] = b.pfifoLimit.trim();
      }
      if (typeof b.bfifoLimit === 'string' && b.bfifoLimit.trim()) {
        args['bfifo-limit'] = b.bfifoLimit.trim();
      }
      if (typeof b.sfqPerturb === 'string' && b.sfqPerturb.trim()) {
        args['sfq-perturb'] = b.sfqPerturb.trim();
      }
      if (typeof b.sfqAllot === 'string' && b.sfqAllot.trim()) args['sfq-allot'] = b.sfqAllot.trim();
      await runRouterOSCommand(getConnParams(s), '/queue/type/set', args);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update queue type' });
    }
  });

  app.delete('/api/router/:sessionId/queue-types/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/queue/type/remove', { '.id': req.params.id });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete queue type' });
    }
  });

  // Profiles CRUD
  app.get('/api/router/:sessionId/profiles', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const [profileSettled, userSettled, activeSettled] = await Promise.allSettled([
        runRouterOSCommand(params, '/ip/hotspot/user/profile/print'),
        runRouterOSCommand(params, '/ip/hotspot/user/print'),
        runRouterOSCommand(params, '/ip/hotspot/active/print'),
      ]);
      if (profileSettled.status === 'rejected') {
        throw profileSettled.reason;
      }
      const profiles = mapRouterOSProfiles(
        profileSettled.value,
        userSettled.status === 'fulfilled' ? userSettled.value : [],
        activeSettled.status === 'fulfilled' ? activeSettled.value : []
      );
      res.json({ profiles });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch profiles' });
    }
  });

  app.post('/api/router/:sessionId/profiles', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const onLogin =
        b.onLoginScript ||
        buildMikhmonOnLoginScript({
          name: b.name,
          validity: b.validity || '1d',
          price: Number(b.price) || 0,
          sellingPrice: Number(b.sellingPrice) || 0,
          expiredMode: b.expiredMode || 'remc',
          lockUser: Boolean(b.lockUser),
          lockServer: Boolean(b.lockServer),
        });
      const args: Record<string, string> = {
        name: String(b.name),
        'address-pool': String(b.addressPool || 'none'),
        'shared-users': String(b.sharedUsers || 1),
        'on-login': onLogin,
      };
      if (b.rateLimit) args['rate-limit'] = String(b.rateLimit).trim();
      if (b.parentQueue && b.parentQueue !== 'none') args['parent-queue'] = String(b.parentQueue);
      await runRouterOSCommand(getConnParams(s), '/ip/hotspot/user/profile/add', args);
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create profile' });
    }
  });

  app.put('/api/router/:sessionId/profiles/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const args: Record<string, string> = {
        '.id': req.params.id,
        name: String(b.name),
        'address-pool': String(b.addressPool || 'none'),
        'shared-users': String(b.sharedUsers || 1),
        'rate-limit': String(b.rateLimit || ''),
      };
      if (b.parentQueue && b.parentQueue !== 'none') {
        args['parent-queue'] = String(b.parentQueue);
      }
      if (b.onLoginScript) {
        args['on-login'] = String(b.onLoginScript);
      }
      await runRouterOSCommand(getConnParams(s), '/ip/hotspot/user/profile/set', args);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update profile' });
    }
  });

  app.delete('/api/router/:sessionId/profiles/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/ip/hotspot/user/profile/remove', {
        '.id': req.params.id,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete profile' });
    }
  });

  // Hotspot Users & Batch Voucher Generation
  app.get('/api/router/:sessionId/users', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const [userSettled, schedSettled, activeSettled] = await Promise.allSettled([
        runRouterOSCommand(params, '/ip/hotspot/user/print'),
        runRouterOSCommand(params, '/system/scheduler/print'),
        runRouterOSCommand(params, '/ip/hotspot/active/print'),
      ]);
      if (userSettled.status === 'rejected') {
        throw userSettled.reason;
      }
      const rows = userSettled.value;
      const schedRows = schedSettled.status === 'fulfilled' ? schedSettled.value : [];
      const activeRows = activeSettled.status === 'fulfilled' ? activeSettled.value : [];

      const schedByName = new Map<string, Record<string, unknown>>();
      for (const sc of schedRows) {
        const sname = String(sc.name ?? '').trim().toLowerCase();
        if (sname) schedByName.set(sname, sc);
      }
      const activeByName = new Map<string, Record<string, unknown>>();
      for (const ac of activeRows) {
        const uname = String(ac.user ?? '').trim().toLowerCase();
        if (uname) activeByName.set(uname, ac);
      }

      const storedDates = getVoucherCreatedDates(s.id);
      const generatedDateByUser = new Map<string, string>();
      for (const g of getGeneratedVouchers(s.id)) {
        const key = g.username.trim().toLowerCase();
        if (key && !generatedDateByUser.has(key) && /^\d{4}-\d{2}-\d{2}$/.test(g.generatedDate)) {
          generatedDateByUser.set(key, g.generatedDate);
        }
      }

      const nowMs = Date.now();
      const todayLocal = formatLocalDate(new Date(nowMs));
      const newlySeenDates: Array<{ username: string; date: string }> = [];

      const users: HotspotUser[] = rows.map((r, idx) => {
        const name = String(r.name ?? '');
        const userKey = name.trim().toLowerCase();
        const uptime = String(r.uptime ?? '0s');
        const limitUptime = String(r['limit-uptime'] ?? '');
        const sched = schedByName.get(userKey);
        const activeRow = activeByName.get(userKey);
        const uptimeSecs = parseDurationSeconds(uptime);
        const activatedAt = sched?.['start-date']
          ? `${String(sched['start-date'])} ${String(sched['start-time'] ?? '00:00:00')}`
          : uptimeSecs > 0
            ? formatDateTime(nowMs - uptimeSecs * 1000)
            : undefined;
        const leftSecs = parseDurationSeconds(String(activeRow?.['session-time-left'] ?? ''));
        const expiresAt = sched?.['next-run']
          ? String(sched['next-run'])
          : leftSecs > 0
            ? formatDateTime(nowMs + leftSecs * 1000)
            : activatedAt && limitUptime
              ? computeExpiryDateTime(nowMs - uptimeSecs * 1000, limitUptime)
              : undefined;

        const createdAt = resolveVoucherCreatedDate(
          r,
          storedDates[userKey],
          generatedDateByUser.get(userKey),
          todayLocal
        );
        if (userKey && name !== 'default-trial' && !storedDates[userKey]) {
          newlySeenDates.push({ username: name, date: createdAt });
        }

        return {
          id: String(r['.id'] ?? idx),
          server: String(r.server ?? 'all'),
          name,
          password: String(r.password ?? ''),
          profile: String(r.profile ?? 'default'),
          macAddress: String(r['mac-address'] ?? ''),
          uptime,
          limitUptime,
          limitBytesTotal: parseNum(r['limit-bytes-total']),
          bytesIn: parseNum(r['bytes-in']),
          bytesOut: parseNum(r['bytes-out']),
          comment: String(r.comment ?? ''),
          disabled: parseBool(r.disabled),
          createdAt,
          activatedAt,
          expiresAt,
        };
      });
      if (newlySeenDates.length > 0) {
        recordVoucherCreatedDates(s.id, newlySeenDates);
      }
      res.json({ users });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load hotspot users' });
    }
  });

  app.post('/api/router/:sessionId/users', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const b = req.body || {};
      const validServer = await resolveRouterServerName(params, '/ip/hotspot/print', b.server);
      const profileName = String(b.profile || 'default');
      const args: Record<string, string> = {
        server: validServer,
        name: String(b.name),
        password: String(b.password ?? b.name),
        profile: profileName,
        comment: String(b.comment || ''),
      };
      if (b.limitUptime) args['limit-uptime'] = String(b.limitUptime);
      if (b.limitBytesTotal > 0) args['limit-bytes-total'] = String(b.limitBytesTotal);
      if (b.macAddress) args['mac-address'] = String(b.macAddress);
      await runRouterOSCommand(params, '/ip/hotspot/user/add', args);

      const now = new Date();
      const createdDate = formatLocalDate(now);
      recordVoucherCreatedDates(s.id, [{ username: String(b.name), date: createdDate }], true);

      try {
        const profileRows = await runRouterOSCommand(params, '/ip/hotspot/user/profile/print');
        const matchedProfile = mapRouterOSProfiles(profileRows).find((p) => p.name === profileName);
        const price = matchedProfile?.price || 0;
        const sellingPrice = matchedProfile?.sellingPrice || matchedProfile?.price || 0;
        if (sellingPrice > 0 || price > 0) {
          upsertGeneratedVouchers(s.id, [
            {
              id: `gen-${Date.now().toString(36)}-${String(b.name).toLowerCase()}`,
              username: String(b.name),
              profile: profileName,
              price,
              sellingPrice,
              comment: String(b.comment || ''),
              serverName: validServer,
              generatedDate: createdDate,
              generatedTime: formatLocalTime(now),
            },
          ]);
        }
      } catch {
        // Non-blocking revenue tracking
      }

      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add user' });
    }
  });

  app.post('/api/router/:sessionId/users/generate', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const payload = req.body as GenerateUsersPayload;
      const params = getConnParams(s);
      const validServer = await resolveRouterServerName(params, '/ip/hotspot/print', payload.server);

      const [existingRows, profileRows] = await Promise.all([
        runRouterOSCommand(params, '/ip/hotspot/user/print'),
        runRouterOSCommand(params, '/ip/hotspot/user/profile/print'),
      ]);

      const existingNames = new Set(existingRows.map((r) => String(r.name ?? '')).filter(Boolean));
      const profiles = mapRouterOSProfiles(profileRows);
      const matchedProfile = profiles.find((p) => p.name === payload.profile);
      const generated = buildBatchVoucherUsers(
        { ...payload, server: validServer },
        existingNames,
        matchedProfile?.validity || '1d'
      );

      for (const u of generated) {
        const args: Record<string, string> = {
          server: validServer,
          name: u.name,
          password: u.password,
          profile: u.profile,
          comment: u.comment,
        };
        if (u.limitUptime) args['limit-uptime'] = u.limitUptime;
        if (u.limitBytesTotal > 0) args['limit-bytes-total'] = String(u.limitBytesTotal);
        await runRouterOSCommand(params, '/ip/hotspot/user/add', args);
      }

      const now = new Date();
      const genDate = formatLocalDate(now);
      const genTime = formatLocalTime(now);
      if (generated.length > 0) {
        recordVoucherCreatedDates(
          s.id,
          generated.map((u) => ({ username: u.name, date: genDate })),
          true
        );
      }

      const profPrice = matchedProfile?.price || 0;
      const profSellingPrice = matchedProfile?.sellingPrice || matchedProfile?.price || 0;
      if (generated.length > 0 && (profSellingPrice > 0 || profPrice > 0)) {
        upsertGeneratedVouchers(
          s.id,
          generated.map((u) => ({
            id: `gen-${u.id}`,
            username: u.name,
            profile: u.profile,
            price: profPrice,
            sellingPrice: profSellingPrice,
            comment: u.comment,
            serverName: validServer,
            generatedDate: genDate,
            generatedTime: genTime,
          }))
        );
      }

      res.status(201).json({ users: generated, count: generated.length });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to generate vouchers' });
    }
  });

  app.patch('/api/router/:sessionId/users/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const b = req.body || {};
      const args: Record<string, string> = { '.id': req.params.id };
      if (typeof b.name === 'string' && b.name.trim()) args.name = b.name.trim();
      if (typeof b.password === 'string') args.password = b.password;
      if (typeof b.server === 'string') {
        args.server = await resolveRouterServerName(params, '/ip/hotspot/print', b.server);
      }
      if (typeof b.macAddress === 'string') args['mac-address'] = b.macAddress.trim();
      if (typeof b.limitUptime === 'string') args['limit-uptime'] = b.limitUptime.trim();
      if (typeof b.limitBytesTotal === 'number')
        args['limit-bytes-total'] = String(Math.max(0, b.limitBytesTotal));
      if (typeof b.disabled === 'boolean') args.disabled = b.disabled ? 'yes' : 'no';
      if (typeof b.profile === 'string') args.profile = b.profile;
      if (typeof b.comment === 'string') args.comment = b.comment;
      await runRouterOSCommand(getConnParams(s), '/ip/hotspot/user/set', args);
      if (b.resetCounters) {
        await runRouterOSCommand(getConnParams(s), '/ip/hotspot/user/reset-counters', {
          '.id': req.params.id,
        });
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update user' });
    }
  });

  app.delete('/api/router/:sessionId/users/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      let deletedUsername = '';
      try {
        const rows = await runRouterOSCommand(params, '/ip/hotspot/user/print');
        const match = rows.find((r) => String(r['.id'] ?? '') === req.params.id);
        deletedUsername = String(match?.name ?? '').trim();
      } catch {
        // Non-blocking lookup before removal
      }
      await runRouterOSCommand(params, '/ip/hotspot/user/remove', {
        '.id': req.params.id,
      });
      if (deletedUsername) {
        removeUnusedGeneratedVouchers(s.id, [deletedUsername]);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete user' });
    }
  });

  app.post('/api/router/:sessionId/users/bulk-delete', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
      const params = getConnParams(s);
      const idSet = new Set(ids);
      const deletedUsernames: string[] = [];
      if (idSet.size > 0) {
        try {
          const rows = await runRouterOSCommand(params, '/ip/hotspot/user/print');
          for (const r of rows) {
            if (idSet.has(String(r['.id'] ?? '')) && r.name) {
              deletedUsernames.push(String(r.name).trim());
            }
          }
        } catch {
          // Non-blocking lookup before removal
        }
      }
      for (const id of ids) {
        await runRouterOSCommand(params, '/ip/hotspot/user/remove', { '.id': id });
      }
      if (deletedUsernames.length > 0) {
        removeUnusedGeneratedVouchers(s.id, deletedUsernames);
      }
      res.json({ deleted: ids.length });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Bulk delete failed' });
    }
  });

  // Active Hotspot Sessions
  app.get('/api/router/:sessionId/active', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const [activeSettled, queueSettled] = await runRouterOSBatch(params, [
        { path: '/ip/hotspot/active/print' },
        { path: '/queue/simple/print' },
      ]);
      if (activeSettled.status === 'rejected') {
        throw activeSettled.reason;
      }

      const rows = activeSettled.value;
      const queueRows = queueSettled.status === 'fulfilled' ? queueSettled.value : [];
      const queueByName = new Map<string, Record<string, unknown>>();
      const queueByIp = new Map<string, Record<string, unknown>>();

      for (const qr of queueRows) {
        if (parseBool(qr.disabled)) continue;
        const qName = String(qr.name ?? '').trim().toLowerCase();
        if (qName) {
          queueByName.set(qName, qr);
          const stripped = qName.replace(/^<hotspot-/, '').replace(/>$/, '').replace(/^</, '');
          if (stripped) queueByName.set(stripped, qr);
        }
        const rawTarget = String(qr.target ?? '').trim();
        if (rawTarget) {
          for (const part of rawTarget.split(',')) {
            const trimmed = part.trim();
            const ipOnly = trimmed.replace(/\/32$/, '');
            if (ipOnly && !ipOnly.includes('/')) {
              queueByIp.set(ipOnly, qr);
            }
          }
        }
      }

      let sessionCache = hotspotActiveRateCache.get(s.id);
      if (!sessionCache) {
        sessionCache = new Map<string, ActiveByteSample>();
        hotspotActiveRateCache.set(s.id, sessionCache);
      }

      const nowMs = Date.now();
      const seenKeys = new Set<string>();

      const active: ActiveSession[] = rows.map((r, idx) => {
        const id = String(r['.id'] ?? idx);
        const user = String(r.user ?? '');
        const address = String(r.address ?? '');
        const uptime = String(r.uptime ?? '0s');
        const sessionTimeLeft = String(r['session-time-left'] ?? 'unlimited');
        const upSecs = parseDurationSeconds(uptime);
        const leftSecs = parseDurationSeconds(sessionTimeLeft);
        const bytesIn = parseNum(r['bytes-in']);
        const bytesOut = parseNum(r['bytes-out']);

        const userLower = user.trim().toLowerCase();
        const queueRow =
          (userLower &&
            (queueByName.get(`<hotspot-${userLower}>`) ||
              queueByName.get(`hotspot-${userLower}`) ||
              queueByName.get(userLower))) ||
          (address ? queueByIp.get(address.trim()) : undefined);
        const queueRates = queueRow
          ? parseRouterOsRatePair(queueRow.rate)
          : { rxRate: 0, txRate: 0 };

        const cacheKey = `${id}:${user}:${address}`;
        seenKeys.add(cacheKey);
        const prev = sessionCache!.get(cacheKey);
        const dt = prev ? (nowMs - prev.timestamp) / 1000 : 0;

        let deltaRx = 0;
        let deltaTx = 0;
        if (prev && dt >= 0.25 && dt <= 30) {
          if (bytesIn >= prev.bytesIn) {
            deltaRx = Math.round(((bytesIn - prev.bytesIn) * 8) / dt);
          }
          if (bytesOut >= prev.bytesOut) {
            deltaTx = Math.round(((bytesOut - prev.bytesOut) * 8) / dt);
          }
        }

        const rxRate =
          queueRates.rxRate > 0
            ? queueRates.rxRate
            : prev && dt < 0.25
              ? prev.rxRate
              : deltaRx;
        const txRate =
          queueRates.txRate > 0
            ? queueRates.txRate
            : prev && dt < 0.25
              ? prev.txRate
              : deltaTx;

        if (!prev || dt >= 0.25) {
          sessionCache!.set(cacheKey, {
            bytesIn,
            bytesOut,
            timestamp: nowMs,
            rxRate,
            txRate,
          });
        }

        return {
          id,
          server: String(r.server ?? 'hotspot1'),
          user,
          address,
          macAddress: String(r['mac-address'] ?? ''),
          uptime,
          sessionTimeLeft,
          idleTime: String(r['idle-time'] ?? '0s'),
          bytesIn,
          bytesOut,
          rxRate,
          txRate,
          loginBy: String(r['login-by'] ?? 'http-chap'),
          profile: String(r.profile ?? ''),
          startedAt: formatDateTime(nowMs - upSecs * 1000),
          expiresAt: leftSecs > 0 ? formatDateTime(nowMs + leftSecs * 1000) : undefined,
        };
      });

      for (const existingKey of Array.from(sessionCache.keys())) {
        if (!seenKeys.has(existingKey)) {
          sessionCache.delete(existingKey);
        }
      }

      res.json({ active });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load active sessions' });
    }
  });

  app.delete('/api/router/:sessionId/active/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/ip/hotspot/active/remove', {
        '.id': req.params.id,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to disconnect user' });
    }
  });

  // IP Bindings CRUD (/ip/hotspot/ip-binding)
  app.get('/api/router/:sessionId/ip-bindings', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const rows = await runRouterOSCommand(getConnParams(s), '/ip/hotspot/ip-binding/print');
      const bindings: IpBinding[] = rows.map((r, idx) => ({
        id: String(r['.id'] ?? idx),
        macAddress: String(r['mac-address'] ?? ''),
        address: String(r.address ?? ''),
        toAddress: String(r['to-address'] ?? ''),
        server: String(r.server ?? 'all'),
        type: String(r.type ?? 'regular') as IpBindingType,
        comment: String(r.comment ?? ''),
        disabled: parseBool(r.disabled),
      }));
      res.json({ bindings });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load IP bindings' });
    }
  });

  app.post('/api/router/:sessionId/ip-bindings', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const b = req.body || {};
      const validServer = await resolveRouterServerName(params, '/ip/hotspot/print', b.server);
      const args: Record<string, string> = {
        type: String(b.type || 'bypassed'),
        server: validServer,
      };
      if (b.macAddress) args['mac-address'] = String(b.macAddress).trim();
      if (b.address) args.address = String(b.address).trim();
      if (b.toAddress) args['to-address'] = String(b.toAddress).trim();
      if (b.comment) args.comment = String(b.comment).trim();
      if (b.disabled) args.disabled = 'yes';
      await runRouterOSCommand(params, '/ip/hotspot/ip-binding/add', args);
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add IP binding' });
    }
  });

  app.put('/api/router/:sessionId/ip-bindings/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const b = req.body || {};
      const args: Record<string, string> = { '.id': req.params.id };
      if (typeof b.macAddress === 'string') args['mac-address'] = b.macAddress.trim();
      if (typeof b.address === 'string') args.address = b.address.trim();
      if (typeof b.toAddress === 'string') args['to-address'] = b.toAddress.trim();
      if (typeof b.server === 'string') {
        args.server = await resolveRouterServerName(params, '/ip/hotspot/print', b.server);
      }
      if (typeof b.type === 'string') args.type = b.type;
      if (typeof b.comment === 'string') args.comment = b.comment.trim();
      if (typeof b.disabled === 'boolean') args.disabled = b.disabled ? 'yes' : 'no';
      await runRouterOSCommand(params, '/ip/hotspot/ip-binding/set', args);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update IP binding' });
    }
  });

  app.delete('/api/router/:sessionId/ip-bindings/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/ip/hotspot/ip-binding/remove', {
        '.id': req.params.id,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete IP binding' });
    }
  });

  // ARP Table CRUD (/ip/arp)
  app.get('/api/router/:sessionId/arp', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const rows = await runRouterOSCommand(getConnParams(s), '/ip/arp/print');
      const arp: ArpEntry[] = rows.map((r, idx) => ({
        id: String(r['.id'] ?? idx),
        address: String(r.address ?? ''),
        macAddress: String(r['mac-address'] ?? ''),
        interfaceName: String(r.interface ?? ''),
        dynamic: parseBool(r.dynamic),
        complete: r.complete === undefined ? true : parseBool(r.complete),
        disabled: parseBool(r.disabled),
        comment: String(r.comment ?? ''),
      }));
      res.json({ arp });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load ARP table' });
    }
  });

  app.post('/api/router/:sessionId/arp', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const args: Record<string, string> = {
        address: String(b.address || '').trim(),
        'mac-address': String(b.macAddress || '').trim(),
        interface: String(b.interfaceName || '').trim(),
      };
      if (b.comment) args.comment = String(b.comment).trim();
      await runRouterOSCommand(getConnParams(s), '/ip/arp/add', args);
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add ARP entry' });
    }
  });

  app.put('/api/router/:sessionId/arp/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      if (b.makeStatic) {
        await runRouterOSCommand(getConnParams(s), '/ip/arp/make-static', { '.id': req.params.id });
      }
      const args: Record<string, string> = { '.id': req.params.id };
      if (typeof b.address === 'string') args.address = b.address.trim();
      if (typeof b.macAddress === 'string') args['mac-address'] = b.macAddress.trim();
      if (typeof b.interfaceName === 'string') args.interface = b.interfaceName.trim();
      if (typeof b.comment === 'string') args.comment = b.comment.trim();
      if (typeof b.disabled === 'boolean') args.disabled = b.disabled ? 'yes' : 'no';
      if (Object.keys(args).length > 1) {
        await runRouterOSCommand(getConnParams(s), '/ip/arp/set', args);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update ARP entry' });
    }
  });

  app.delete('/api/router/:sessionId/arp/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/ip/arp/remove', { '.id': req.params.id });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to remove ARP entry' });
    }
  });

  // DHCP Leases CRUD (/ip/dhcp-server/lease)
  app.get('/api/router/:sessionId/dhcp-leases', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const [leaseSettled, srvSettled] = await runRouterOSBatch(getConnParams(s), [
        { path: '/ip/dhcp-server/lease/print' },
        { path: '/ip/dhcp-server/print' },
      ]);
      if (leaseSettled.status === 'rejected') {
        throw leaseSettled.reason;
      }
      const rows = leaseSettled.value;
      const srvRows = srvSettled.status === 'fulfilled' ? srvSettled.value : [];
      const dhcpServers = Array.from(
        new Set(srvRows.map((r) => String(r.name ?? '').trim()).filter(Boolean))
      );
      const leases: DhcpLease[] = rows.map((r, idx) => ({
        id: String(r['.id'] ?? idx),
        address: String(r.address ?? ''),
        macAddress: String(r['mac-address'] ?? ''),
        clientId: String(r['client-id'] ?? ''),
        hostName: String(r['host-name'] ?? ''),
        server: String(r.server ?? ''),
        status: String(r.status ?? 'bound'),
        expiresAfter: String(r['expires-after'] ?? 'static'),
        lastSeen: String(r['last-seen'] ?? ''),
        dynamic: parseBool(r.dynamic),
        disabled: parseBool(r.disabled),
        comment: String(r.comment ?? ''),
      }));
      res.json({ leases, dhcpServers });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load DHCP leases' });
    }
  });

  app.post('/api/router/:sessionId/dhcp-leases', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const b = req.body || {};
      const validServer = await resolveRouterServerName(params, '/ip/dhcp-server/print', b.server);
      const args: Record<string, string> = {
        address: String(b.address || '').trim(),
        'mac-address': String(b.macAddress || '').trim(),
        server: validServer,
      };
      if (b.comment) args.comment = String(b.comment).trim();
      await runRouterOSCommand(params, '/ip/dhcp-server/lease/add', args);
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add DHCP lease' });
    }
  });

  app.put('/api/router/:sessionId/dhcp-leases/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const b = req.body || {};
      if (b.makeStatic) {
        await runRouterOSCommand(params, '/ip/dhcp-server/lease/make-static', {
          '.id': req.params.id,
        });
      }
      const args: Record<string, string> = { '.id': req.params.id };
      if (typeof b.address === 'string') args.address = b.address.trim();
      if (typeof b.macAddress === 'string') args['mac-address'] = b.macAddress.trim();
      if (typeof b.server === 'string') {
        args.server = await resolveRouterServerName(params, '/ip/dhcp-server/print', b.server);
      }
      if (typeof b.comment === 'string') args.comment = b.comment.trim();
      if (typeof b.disabled === 'boolean') args.disabled = b.disabled ? 'yes' : 'no';
      if (Object.keys(args).length > 1) {
        await runRouterOSCommand(params, '/ip/dhcp-server/lease/set', args);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update DHCP lease' });
    }
  });

  app.delete('/api/router/:sessionId/dhcp-leases/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/ip/dhcp-server/lease/remove', {
        '.id': req.params.id,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete DHCP lease' });
    }
  });

  // Hotspot Server Profiles (/ip/hotspot/profile) — DNS Name & MAC Cookie Login-By
  app.get('/api/router/:sessionId/hotspot-server-profiles', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const [profSettled, srvSettled] = await runRouterOSBatch(getConnParams(s), [
        { path: '/ip/hotspot/profile/print' },
        { path: '/ip/hotspot/print' },
      ]);
      if (profSettled.status === 'rejected') {
        throw profSettled.reason;
      }
      const srvRows = srvSettled.status === 'fulfilled' ? srvSettled.value : [];
      const hotspotServers = Array.from(
        new Set(srvRows.map((r) => String(r.name ?? '').trim()).filter(Boolean))
      );
      const { profiles, detectedDnsName } = mapHotspotServerProfiles(profSettled.value, srvRows);
      res.json({ profiles, detectedDnsName, hotspotServers });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load Hotspot Server Profiles',
      });
    }
  });

  app.patch('/api/router/:sessionId/hotspot-server-profiles/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const params = getConnParams(s);
      const args: Record<string, string> = { '.id': req.params.id };

      if (typeof b.dnsName === 'string') args['dns-name'] = b.dnsName.trim();
      if (typeof b.httpCookieLifetime === 'string' && b.httpCookieLifetime.trim()) {
        args['http-cookie-lifetime'] = b.httpCookieLifetime.trim();
      }

      if (Array.isArray(b.loginBy)) {
        const cleaned = b.loginBy.map((x: unknown) => String(x).trim()).filter(Boolean);
        if (cleaned.length > 0) args['login-by'] = cleaned.join(',');
      } else if (typeof b.macCookieEnabled === 'boolean' || typeof b.cookieEnabled === 'boolean') {
        const currentRows = await runRouterOSCommand(params, '/ip/hotspot/profile/print');
        const current = currentRows.find((r) => String(r['.id'] ?? '') === req.params.id);
        const currentList = String(current?.['login-by'] ?? 'cookie,http-chap')
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
        const set = new Set(currentList);
        if (typeof b.macCookieEnabled === 'boolean') {
          if (b.macCookieEnabled) set.add('mac-cookie');
          else set.delete('mac-cookie');
        }
        if (typeof b.cookieEnabled === 'boolean') {
          if (b.cookieEnabled) set.add('cookie');
          else set.delete('cookie');
        }
        if (set.size > 0) {
          args['login-by'] = Array.from(set).join(',');
        }
      }

      await runRouterOSCommand(params, '/ip/hotspot/profile/set', args);
      if (typeof b.dnsName === 'string' && b.dnsName.trim()) {
        updateStoredSession(s.id, (stored) => {
          if (!stored.dnsName || stored.dnsName === 'hotspot.local') {
            stored.dnsName = b.dnsName.trim();
          }
        });
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update Hotspot Server Profile',
      });
    }
  });

  // Hotspot MAC Cookies CRUD (/ip/hotspot/cookie)
  app.get('/api/router/:sessionId/cookies', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const rows = await runRouterOSCommand(getConnParams(s), '/ip/hotspot/cookie/print');
      const cookies: HotspotCookie[] = rows.map((r, idx) => ({
        id: String(r['.id'] ?? idx),
        user: String(r.user ?? ''),
        macAddress: String(r['mac-address'] ?? ''),
        domain: String(r.domain ?? ''),
        expiresIn: String(r['expires-in'] ?? ''),
        macCookie:
          r['mac-cookie'] !== undefined ? parseBool(r['mac-cookie']) : Boolean(r['mac-address']),
      }));
      res.json({ cookies });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load Hotspot MAC cookies',
      });
    }
  });

  app.post('/api/router/:sessionId/cookies', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const user = String(b.user || '').trim();
      const macAddress = String(b.macAddress || '').trim();
      if (!user || !macAddress) {
        res.status(400).json({ error: 'Hotspot username and MAC address are required.' });
        return;
      }
      const params = getConnParams(s);
      const baseArgs: Record<string, string> = {
        user,
        'mac-address': macAddress,
      };
      if (b.domain) baseArgs.domain = String(b.domain).trim();
      const fullArgs: Record<string, string> = {
        ...baseArgs,
        'mac-cookie': 'yes',
      };
      if (b.expiresIn) fullArgs['expires-in'] = String(b.expiresIn).trim();

      try {
        await runRouterOSCommand(params, '/ip/hotspot/cookie/add', fullArgs);
      } catch {
        // Fallback for RouterOS versions that disallow setting mac-cookie/expires-in explicitly on add
        await runRouterOSCommand(params, '/ip/hotspot/cookie/add', baseArgs);
      }
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to add MAC cookie',
      });
    }
  });

  app.delete('/api/router/:sessionId/cookies/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/ip/hotspot/cookie/remove', {
        '.id': req.params.id,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to remove MAC cookie',
      });
    }
  });

  app.post('/api/router/:sessionId/cookies/bulk-delete', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
      const params = getConnParams(s);
      for (const id of ids) {
        await runRouterOSCommand(params, '/ip/hotspot/cookie/remove', { '.id': id });
      }
      res.json({ deleted: ids.length });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to remove selected MAC cookies',
      });
    }
  });

  // IP Pools & Real-Time Allocation Tracker (/ip/pool, /ip/pool/used, DHCP & Hotspot)
  const ipv4ToInt = (raw: string): number | null => {
    const trimmed = String(raw || '').trim();
    if (!net.isIPv4(trimmed)) return null;
    const parts = trimmed.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
  };

  const intToIpv4 = (val: number): string => {
    const u = val >>> 0;
    return [
      (u >>> 24) & 255,
      (u >>> 16) & 255,
      (u >>> 8) & 255,
      u & 255,
    ].join('.');
  };

  const parsePoolRanges = (rangesRaw: string): IpPoolRangeSegment[] => {
    const tokens = String(rangesRaw || '')
      .split(/[,;]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const segments: IpPoolRangeSegment[] = [];
    for (const token of tokens) {
      if (token.includes('-')) {
        const [rawStart, rawEnd] = token.split('-').map((p) => p.trim());
        const startInt = ipv4ToInt(rawStart);
        const endInt = ipv4ToInt(rawEnd);
        if (startInt === null || endInt === null || startInt > endInt) continue;
        segments.push({
          raw: token,
          startIp: intToIpv4(startInt),
          endIp: intToIpv4(endInt),
          startInt,
          endInt,
          size: endInt - startInt + 1,
        });
      } else if (token.includes('/')) {
        const [rawIp, rawPrefix] = token.split('/').map((p) => p.trim());
        const baseInt = ipv4ToInt(rawIp);
        const prefix = Number(rawPrefix);
        if (baseInt === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) continue;
        const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
        const startInt = (baseInt & mask) >>> 0;
        const endInt = (startInt | (~mask >>> 0)) >>> 0;
        segments.push({
          raw: token,
          startIp: intToIpv4(startInt),
          endIp: intToIpv4(endInt),
          startInt,
          endInt,
          size: endInt - startInt + 1,
        });
      } else {
        const singleInt = ipv4ToInt(token);
        if (singleInt === null) continue;
        segments.push({
          raw: token,
          startIp: intToIpv4(singleInt),
          endIp: intToIpv4(singleInt),
          startInt: singleInt,
          endInt: singleInt,
          size: 1,
        });
      }
    }
    return segments;
  };

  const validateAndNormalizePoolRanges = (rangesRaw: string): string => {
    const tokens = String(rangesRaw || '')
      .split(/[,;]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    if (tokens.length === 0) {
      throw new Error('At least one valid IPv4 range is required (e.g. 10.5.50.10-10.5.50.254).');
    }
    for (const token of tokens) {
      const parsed = parsePoolRanges(token);
      if (parsed.length !== 1) {
        throw new Error(
          `Invalid IPv4 pool range "${token}". Use start-end, CIDR (x.x.x.x/24), or single IP.`
        );
      }
    }
    return tokens.join(',');
  };

  app.get('/api/router/:sessionId/ip-pools', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const rows = await runRouterOSCommand(getConnParams(s), '/ip/pool/print');
      const pools: IpPool[] = rows.map((r, idx) => ({
        id: String(r['.id'] ?? idx),
        name: String(r.name ?? ''),
        ranges: String(r.ranges ?? ''),
        nextPool: r['next-pool'] ? String(r['next-pool']) : undefined,
      }));
      res.json({ pools });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load IP pools' });
    }
  });

  app.get('/api/router/:sessionId/ip-pools/tracker', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const [
        poolSettled,
        usedSettled,
        dhcpSrvSettled,
        dhcpLeaseSettled,
        hsSrvSettled,
        hsHostSettled,
        hsActiveSettled,
        hsProfileSettled,
        pppProfileSettled,
      ] = await runRouterOSBatch(params, [
        { path: '/ip/pool/print' },
        { path: '/ip/pool/used/print' },
        { path: '/ip/dhcp-server/print' },
        { path: '/ip/dhcp-server/lease/print' },
        { path: '/ip/hotspot/print' },
        { path: '/ip/hotspot/host/print' },
        { path: '/ip/hotspot/active/print' },
        { path: '/ip/hotspot/user/profile/print' },
        { path: '/ppp/profile/print' },
      ]);

      if (poolSettled.status === 'rejected') {
        throw poolSettled.reason;
      }

      const poolRows = poolSettled.value;
      const usedRows = usedSettled.status === 'fulfilled' ? usedSettled.value : [];
      const dhcpSrvRows = dhcpSrvSettled.status === 'fulfilled' ? dhcpSrvSettled.value : [];
      const dhcpLeaseRows = dhcpLeaseSettled.status === 'fulfilled' ? dhcpLeaseSettled.value : [];
      const hsSrvRows = hsSrvSettled.status === 'fulfilled' ? hsSrvSettled.value : [];
      const hsHostRows = hsHostSettled.status === 'fulfilled' ? hsHostSettled.value : [];
      const hsActiveRows = hsActiveSettled.status === 'fulfilled' ? hsActiveSettled.value : [];
      const hsProfileRows = hsProfileSettled.status === 'fulfilled' ? hsProfileSettled.value : [];
      const pppProfileRows = pppProfileSettled.status === 'fulfilled' ? pppProfileSettled.value : [];

      const dhcpServers: DhcpServerInfo[] = dhcpSrvRows.map((r, idx) => ({
        id: String(r['.id'] ?? idx),
        name: String(r.name ?? ''),
        interfaceName: String(r.interface ?? ''),
        addressPool: String(r['address-pool'] ?? ''),
        leaseTime: String(r['lease-time'] ?? ''),
        disabled: parseBool(r.disabled),
        authoritative: String(r.authoritative ?? ''),
      }));

      const hotspotServers: HotspotServerInfo[] = hsSrvRows.map((r, idx) => ({
        id: String(r['.id'] ?? idx),
        name: String(r.name ?? ''),
        interfaceName: String(r.interface ?? ''),
        addressPool: String(r['address-pool'] ?? ''),
        profile: String(r.profile ?? ''),
        disabled: parseBool(r.disabled),
      }));

      const basePools = poolRows.map((r, idx) => {
        const name = String(r.name ?? `pool-${idx}`);
        const ranges = String(r.ranges ?? '');
        const segments = parsePoolRanges(ranges);
        const totalCapacity = segments.reduce((acc, seg) => acc + seg.size, 0);
        const consumers: IpPoolConsumer[] = [];

        for (const ds of dhcpServers) {
          if (ds.addressPool === name) {
            consumers.push({
              kind: 'dhcp',
              name: ds.name,
              detail: ds.interfaceName ? `iface: ${ds.interfaceName}` : undefined,
            });
          }
        }
        for (const hs of hotspotServers) {
          if (hs.addressPool === name) {
            consumers.push({
              kind: 'hotspot',
              name: hs.name,
              detail: hs.interfaceName ? `iface: ${hs.interfaceName}` : undefined,
            });
          }
        }
        for (const hp of hsProfileRows) {
          if (String(hp['address-pool'] ?? '') === name) {
            consumers.push({
              kind: 'hotspot-profile',
              name: String(hp.name ?? ''),
            });
          }
        }
        for (const pp of pppProfileRows) {
          if (String(pp['remote-address'] ?? '') === name) {
            consumers.push({
              kind: 'ppp-profile',
              name: String(pp.name ?? ''),
            });
          }
        }

        return {
          id: String(r['.id'] ?? idx),
          name,
          ranges,
          nextPool: String(r['next-pool'] ?? ''),
          segments,
          totalCapacity,
          consumers,
        };
      });

      const knownPoolNames = new Set(basePools.map((p) => p.name));
      const dhcpPoolLookup = new Map<string, string>();
      for (const ds of dhcpServers) {
        if (ds.name && ds.addressPool && ds.addressPool !== 'static-only' && ds.addressPool !== 'none') {
          dhcpPoolLookup.set(ds.name, ds.addressPool);
        }
      }
      const hsPoolLookup = new Map<string, string>();
      for (const hs of hotspotServers) {
        if (hs.name && hs.addressPool && hs.addressPool !== 'none') {
          hsPoolLookup.set(hs.name, hs.addressPool);
        }
      }

      const resolvePoolName = (ip: string, explicitPools: Array<string | undefined>): string => {
        const ipInt = ipv4ToInt(ip);
        if (ipInt !== null) {
          for (const candidate of explicitPools) {
            if (!candidate) continue;
            const pool = basePools.find((p) => p.name === candidate);
            if (pool && pool.segments.some((seg) => ipInt >= seg.startInt && ipInt <= seg.endInt)) {
              return pool.name;
            }
          }
          for (const pool of basePools) {
            if (pool.segments.some((seg) => ipInt >= seg.startInt && ipInt <= seg.endInt)) {
              return pool.name;
            }
          }
        }
        for (const candidate of explicitPools) {
          if (candidate && knownPoolNames.has(candidate)) return candidate;
        }
        return 'unassigned';
      };

      const allocByKey = new Map<string, IpPoolAllocationEntry>();
      const getOrCreateAlloc = (ip: string, explicitPools: Array<string | undefined>): IpPoolAllocationEntry | null => {
        const cleanIp = String(ip || '').trim();
        const ipInt = ipv4ToInt(cleanIp);
        if (!cleanIp || ipInt === null) return null;
        const poolName = resolvePoolName(cleanIp, explicitPools);
        const key = `${poolName}::${cleanIp}`;
        let existing = allocByKey.get(key);
        if (!existing) {
          // Check if the same IP already exists under 'unassigned' and promote it cleanly
          const unassignedKey = `unassigned::${cleanIp}`;
          const fallback = poolName !== 'unassigned' ? allocByKey.get(unassignedKey) : undefined;
          if (fallback) {
            allocByKey.delete(unassignedKey);
            fallback.poolName = poolName;
            fallback.id = key;
            allocByKey.set(key, fallback);
            return fallback;
          }
          existing = {
            id: key,
            address: cleanIp,
            ipInt,
            poolName,
            source: 'pool-used',
            macAddress: '',
            hostName: '',
            username: '',
            ownerInfo: '',
            dhcpServer: '',
            dhcpStatus: '',
            leaseId: '',
            dynamic: true,
            disabled: false,
            blocked: false,
            hotspotServer: '',
            hotspotHostId: '',
            hotspotActiveId: '',
            hotspotState: '',
            expiresAfter: '',
            uptime: '',
            lastSeen: '',
            bytesIn: 0,
            bytesOut: 0,
            comment: '',
          };
          allocByKey.set(key, existing);
        }
        return existing;
      };

      const poolUsedIpSets = new Map<string, Set<string>>();
      for (const row of usedRows) {
        const address = String(row.address ?? '').trim();
        const rawPool = String(row.pool ?? '').trim();
        const alloc = getOrCreateAlloc(address, [rawPool]);
        if (!alloc) continue;
        const owner = String(row.owner ?? '').trim();
        const info = String(row.info ?? '').trim();
        alloc.ownerInfo = [owner, info].filter(Boolean).join(' · ');
        if (!alloc.macAddress && /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(owner)) {
          alloc.macAddress = owner.toUpperCase();
        }
        const set = poolUsedIpSets.get(alloc.poolName) || new Set<string>();
        set.add(alloc.address);
        poolUsedIpSets.set(alloc.poolName, set);
      }

      for (const row of dhcpLeaseRows) {
        const address = String(row['active-address'] ?? row.address ?? '').trim();
        const serverName = String(row.server ?? '').trim();
        const alloc = getOrCreateAlloc(address, [dhcpPoolLookup.get(serverName)]);
        if (!alloc) continue;
        alloc.source = alloc.hotspotHostId || alloc.hotspotActiveId ? 'dhcp+hotspot' : 'dhcp';
        alloc.leaseId = String(row['.id'] ?? '');
        alloc.dhcpServer = serverName;
        alloc.dhcpStatus = String(row.status ?? (parseBool(row.disabled) ? 'disabled' : 'bound'));
        alloc.macAddress = String(row['active-mac-address'] ?? row['mac-address'] ?? alloc.macAddress).trim();
        alloc.hostName = String(row['host-name'] ?? alloc.hostName).trim();
        alloc.dynamic = parseBool(row.dynamic);
        alloc.disabled = parseBool(row.disabled);
        alloc.blocked = parseBool(row.blocked);
        alloc.expiresAfter = String(row['expires-after'] ?? (alloc.dynamic ? '' : 'static')).trim();
        alloc.lastSeen = String(row['last-seen'] ?? '').trim();
        if (!alloc.comment && row.comment) alloc.comment = String(row.comment).trim();
      }

      for (const row of hsHostRows) {
        const address = String(row['to-address'] ?? row.address ?? '').trim();
        const hsServer = String(row.server ?? '').trim();
        const alloc = getOrCreateAlloc(address, [hsPoolLookup.get(hsServer)]);
        if (!alloc) continue;
        alloc.source = alloc.leaseId ? 'dhcp+hotspot' : 'hotspot';
        alloc.hotspotHostId = String(row['.id'] ?? '');
        alloc.hotspotServer = hsServer || alloc.hotspotServer;
        const authorized = parseBool(row.authorized);
        const bypassed = parseBool(row.bypassed);
        alloc.hotspotState = authorized ? 'authorized' : bypassed ? 'bypassed' : 'pending';
        if (!alloc.macAddress && row['mac-address']) {
          alloc.macAddress = String(row['mac-address']).trim();
        }
        alloc.uptime = String(row.uptime ?? alloc.uptime).trim();
        alloc.bytesIn = Math.max(alloc.bytesIn, parseNum(row['bytes-in']));
        alloc.bytesOut = Math.max(alloc.bytesOut, parseNum(row['bytes-out']));
        if (!alloc.comment && row.comment) alloc.comment = String(row.comment).trim();
      }

      for (const row of hsActiveRows) {
        const address = String(row.address ?? '').trim();
        const hsServer = String(row.server ?? '').trim();
        const alloc = getOrCreateAlloc(address, [hsPoolLookup.get(hsServer)]);
        if (!alloc) continue;
        alloc.source = alloc.leaseId ? 'dhcp+hotspot' : 'hotspot';
        alloc.hotspotActiveId = String(row['.id'] ?? '');
        alloc.hotspotServer = hsServer || alloc.hotspotServer;
        alloc.hotspotState = 'authorized';
        alloc.username = String(row.user ?? alloc.username).trim();
        if (!alloc.macAddress && row['mac-address']) {
          alloc.macAddress = String(row['mac-address']).trim();
        }
        alloc.uptime = String(row.uptime ?? alloc.uptime).trim();
        if (row['session-time-left']) {
          alloc.expiresAfter = String(row['session-time-left']).trim();
        }
        alloc.bytesIn = Math.max(alloc.bytesIn, parseNum(row['bytes-in']));
        alloc.bytesOut = Math.max(alloc.bytesOut, parseNum(row['bytes-out']));
        if (!alloc.comment && row.comment) alloc.comment = String(row.comment).trim();
      }

      const allocations = Array.from(allocByKey.values()).sort((a, b) => {
        if (a.poolName !== b.poolName) return a.poolName.localeCompare(b.poolName);
        return a.ipInt - b.ipInt;
      });

      const isActivelyConsumingPoolIp = (a: IpPoolAllocationEntry): boolean => {
        if (a.disabled) return false;
        if (a.source === 'pool-used') return true;
        if (a.hotspotActiveId || a.hotspotState === 'authorized' || a.hotspotState === 'bypassed') {
          return true;
        }
        if (
          a.dhcpStatus === 'bound' ||
          a.dhcpStatus === 'offered' ||
          a.dhcpStatus === 'busy' ||
          a.dhcpStatus === 'conflict'
        ) {
          return true;
        }
        if (a.leaseId && !a.dynamic) return true;
        return false;
      };

      const pools: TrackedIpPool[] = basePools.map((bp) => {
        const poolAllocs = allocations.filter((a) => a.poolName === bp.name);
        const activeIps = new Set<string>();
        let dhcpBoundCount = 0;
        let dhcpStaticCount = 0;
        let dhcpWaitingCount = 0;
        let hotspotActiveCount = 0;
        let hotspotBypassedCount = 0;
        let conflictCount = 0;

        for (const a of poolAllocs) {
          if (isActivelyConsumingPoolIp(a)) activeIps.add(a.address);
          if (a.dhcpStatus === 'bound') dhcpBoundCount += 1;
          if (a.leaseId && !a.dynamic) dhcpStaticCount += 1;
          if (a.dhcpStatus === 'waiting') dhcpWaitingCount += 1;
          if (a.hotspotActiveId || a.hotspotState === 'authorized') hotspotActiveCount += 1;
          if (a.hotspotState === 'bypassed') hotspotBypassedCount += 1;
          if (a.dhcpStatus === 'conflict' || a.dhcpStatus === 'busy') conflictCount += 1;
        }

        const poolUsedSet = poolUsedIpSets.get(bp.name);
        const poolUsedCount = poolUsedSet ? poolUsedSet.size : 0;
        if (poolUsedSet) {
          for (const ip of poolUsedSet) activeIps.add(ip);
        }

        const usedCount = activeIps.size;
        const availableCount = Math.max(0, bp.totalCapacity - usedCount);
        const utilizationPct =
          bp.totalCapacity > 0
            ? Math.min(100, Math.round((usedCount / bp.totalCapacity) * 1000) / 10)
            : 0;
        const status: TrackedIpPool['status'] =
          bp.totalCapacity === 0
            ? 'empty'
            : utilizationPct >= 90
              ? 'critical'
              : utilizationPct >= 75
                ? 'warning'
                : 'healthy';

        return {
          id: bp.id,
          name: bp.name,
          ranges: bp.ranges,
          nextPool: bp.nextPool,
          segments: bp.segments,
          totalCapacity: bp.totalCapacity,
          usedCount,
          availableCount,
          utilizationPct,
          dhcpBoundCount,
          dhcpStaticCount,
          dhcpWaitingCount,
          hotspotActiveCount,
          hotspotBypassedCount,
          poolUsedCount,
          conflictCount,
          consumers: bp.consumers,
          status,
        };
      });

      const totalCapacity = pools.reduce((acc, p) => acc + p.totalCapacity, 0);
      const totalUsed = pools.reduce((acc, p) => acc + p.usedCount, 0);
      const totalAvailable = Math.max(0, totalCapacity - totalUsed);
      const overallUtilizationPct =
        totalCapacity > 0
          ? Math.min(100, Math.round((totalUsed / totalCapacity) * 1000) / 10)
          : 0;

      const payload: IpPoolTrackerData = {
        pools,
        allocations,
        dhcpServers,
        hotspotServers,
        summary: {
          totalPools: pools.length,
          totalCapacity,
          totalUsed,
          totalAvailable,
          overallUtilizationPct,
          dhcpBoundCount: allocations.filter((a) => a.dhcpStatus === 'bound').length,
          dhcpStaticCount: allocations.filter((a) => a.leaseId && !a.dynamic).length,
          hotspotActiveCount: allocations.filter(
            (a) => Boolean(a.hotspotActiveId) || a.hotspotState === 'authorized'
          ).length,
          hotspotHostCount: hsHostRows.length,
          conflictCount: allocations.filter(
            (a) => a.dhcpStatus === 'conflict' || a.dhcpStatus === 'busy'
          ).length,
          warningPoolsCount: pools.filter((p) => p.status === 'warning').length,
          criticalPoolsCount: pools.filter((p) => p.status === 'critical').length,
        },
        sampledAt: new Date().toISOString(),
      };

      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to track IP pool allocations',
      });
    }
  });

  app.post('/api/router/:sessionId/ip-pools', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const name = String(b.name || '').trim();
      if (!name || /[\r\n]/.test(name)) {
        res.status(400).json({ error: 'Valid IP pool name is required.' });
        return;
      }
      const ranges = validateAndNormalizePoolRanges(b.ranges);
      const args: Record<string, string> = { name, ranges };
      if (typeof b.nextPool === 'string' && b.nextPool.trim()) {
        const cleanNext = b.nextPool.trim();
        if (/[\r\n]/.test(cleanNext)) {
          res.status(400).json({ error: 'Invalid overflow pool name.' });
          return;
        }
        args['next-pool'] = cleanNext;
      }
      await runRouterOSCommand(getConnParams(s), '/ip/pool/add', args);
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to create IP pool',
      });
    }
  });

  app.put('/api/router/:sessionId/ip-pools/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const args: Record<string, string> = { '.id': req.params.id };
      if (typeof b.name === 'string') {
        const cleanName = b.name.trim();
        if (!cleanName || /[\r\n]/.test(cleanName)) {
          res.status(400).json({ error: 'Valid IP pool name is required.' });
          return;
        }
        args.name = cleanName;
      }
      if (typeof b.ranges === 'string') {
        args.ranges = validateAndNormalizePoolRanges(b.ranges);
      }
      if (typeof b.nextPool === 'string') {
        const cleanNext = b.nextPool.trim();
        if (/[\r\n]/.test(cleanNext)) {
          res.status(400).json({ error: 'Invalid overflow pool name.' });
          return;
        }
        args['next-pool'] = cleanNext || 'none';
      }
      await runRouterOSCommand(getConnParams(s), '/ip/pool/set', args);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update IP pool',
      });
    }
  });

  app.delete('/api/router/:sessionId/ip-pools/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/ip/pool/remove', {
        '.id': req.params.id,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to remove IP pool',
      });
    }
  });

  app.post('/api/router/:sessionId/ip-pools/release-allocation', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const b = req.body || {};
      const leaseId = typeof b.leaseId === 'string' ? b.leaseId.trim() : '';
      const hotspotActiveId =
        typeof b.hotspotActiveId === 'string' ? b.hotspotActiveId.trim() : '';
      const hotspotHostId = typeof b.hotspotHostId === 'string' ? b.hotspotHostId.trim() : '';

      if (!leaseId && !hotspotActiveId && !hotspotHostId) {
        res.status(400).json({ error: 'No releasable lease or hotspot session ID provided.' });
        return;
      }

      if (hotspotActiveId) {
        await runRouterOSCommand(params, '/ip/hotspot/active/remove', {
          '.id': hotspotActiveId,
        }).catch(() => {});
      }
      if (hotspotHostId) {
        await runRouterOSCommand(params, '/ip/hotspot/host/remove', {
          '.id': hotspotHostId,
        }).catch(() => {});
      }
      if (leaseId) {
        await runRouterOSCommand(params, '/ip/dhcp-server/lease/remove', {
          '.id': leaseId,
        });
      }

      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to release IP allocation',
      });
    }
  });

  // Full PPPoE Management (/ppp/secret, /ppp/profile, /ppp/active, /interface/pppoe-server/server)
  app.get('/api/router/:sessionId/pppoe/secrets', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const rows = await runRouterOSCommand(getConnParams(s), '/ppp/secret/print');
      const secrets: PppoeSecret[] = rows.map((r, idx) => ({
        id: String(r['.id'] ?? idx),
        name: String(r.name ?? ''),
        password: String(r.password ?? ''),
        service: String(r.service ?? 'any'),
        profile: String(r.profile ?? 'default'),
        callerId: String(r['caller-id'] ?? ''),
        localAddress: String(r['local-address'] ?? ''),
        remoteAddress: String(r['remote-address'] ?? ''),
        routes: String(r.routes ?? ''),
        limitBytesIn: parseNum(r['limit-bytes-in']),
        limitBytesOut: parseNum(r['limit-bytes-out']),
        lastLoggedOut: String(r['last-logged-out'] ?? ''),
        lastCallerId: String(r['last-caller-id'] ?? ''),
        comment: String(r.comment ?? ''),
        disabled: parseBool(r.disabled),
      }));
      res.json({ secrets });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load PPPoE secrets' });
    }
  });

  app.post('/api/router/:sessionId/pppoe/secrets', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const name = String(b.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'PPPoE username is required.' });
        return;
      }
      const args: Record<string, string> = {
        name,
        password: String(b.password ?? ''),
        service: String(b.service || 'pppoe').trim(),
        profile: String(b.profile || 'default').trim(),
      };
      if (b.callerId) args['caller-id'] = String(b.callerId).trim();
      if (b.localAddress) args['local-address'] = String(b.localAddress).trim();
      if (b.remoteAddress) args['remote-address'] = String(b.remoteAddress).trim();
      if (b.routes) args.routes = String(b.routes).trim();
      if (Number(b.limitBytesIn) > 0) args['limit-bytes-in'] = String(Math.floor(Number(b.limitBytesIn)));
      if (Number(b.limitBytesOut) > 0) args['limit-bytes-out'] = String(Math.floor(Number(b.limitBytesOut)));
      if (b.comment) args.comment = String(b.comment).trim();
      if (b.disabled) args.disabled = 'yes';
      await runRouterOSCommand(getConnParams(s), '/ppp/secret/add', args);
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create PPPoE secret' });
    }
  });

  app.put('/api/router/:sessionId/pppoe/secrets/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const args: Record<string, string> = { '.id': req.params.id };
      if (typeof b.name === 'string' && b.name.trim()) args.name = b.name.trim();
      if (typeof b.password === 'string') args.password = b.password;
      if (typeof b.service === 'string') args.service = b.service.trim() || 'pppoe';
      if (typeof b.profile === 'string') args.profile = b.profile.trim() || 'default';
      if (typeof b.callerId === 'string') args['caller-id'] = b.callerId.trim();
      if (typeof b.localAddress === 'string') args['local-address'] = b.localAddress.trim();
      if (typeof b.remoteAddress === 'string') args['remote-address'] = b.remoteAddress.trim();
      if (typeof b.routes === 'string') args.routes = b.routes.trim();
      if (typeof b.limitBytesIn === 'number')
        args['limit-bytes-in'] = String(Math.max(0, Math.floor(b.limitBytesIn)));
      if (typeof b.limitBytesOut === 'number')
        args['limit-bytes-out'] = String(Math.max(0, Math.floor(b.limitBytesOut)));
      if (typeof b.comment === 'string') args.comment = b.comment.trim();
      if (typeof b.disabled === 'boolean') args.disabled = b.disabled ? 'yes' : 'no';
      await runRouterOSCommand(getConnParams(s), '/ppp/secret/set', args);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update PPPoE secret' });
    }
  });

  app.delete('/api/router/:sessionId/pppoe/secrets/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/ppp/secret/remove', { '.id': req.params.id });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete PPPoE secret' });
    }
  });

  app.get('/api/router/:sessionId/pppoe/profiles', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const rows = await runRouterOSCommand(getConnParams(s), '/ppp/profile/print');
      const profiles: PppoeProfile[] = rows.map((r, idx) => ({
        id: String(r['.id'] ?? idx),
        name: String(r.name ?? ''),
        localAddress: String(r['local-address'] ?? ''),
        remoteAddress: String(r['remote-address'] ?? ''),
        dnsServer: String(r['dns-server'] ?? ''),
        rateLimit: String(r['rate-limit'] ?? ''),
        onlyOne: String(r['only-one'] ?? 'default'),
        useEncryption: String(r['use-encryption'] ?? 'default'),
        changeTcpMss: String(r['change-tcp-mss'] ?? 'default'),
        parentQueue: String(r['parent-queue'] ?? 'none'),
        comment: String(r.comment ?? ''),
      }));
      res.json({ profiles });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load PPPoE profiles' });
    }
  });

  app.post('/api/router/:sessionId/pppoe/profiles', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const name = String(b.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Profile name is required.' });
        return;
      }
      const args: Record<string, string> = { name };
      if (b.localAddress) args['local-address'] = String(b.localAddress).trim();
      if (b.remoteAddress) args['remote-address'] = String(b.remoteAddress).trim();
      if (b.dnsServer) args['dns-server'] = String(b.dnsServer).trim();
      if (b.rateLimit) args['rate-limit'] = String(b.rateLimit).trim();
      if (b.onlyOne && b.onlyOne !== 'default') args['only-one'] = String(b.onlyOne);
      if (b.useEncryption && b.useEncryption !== 'default')
        args['use-encryption'] = String(b.useEncryption);
      if (b.changeTcpMss && b.changeTcpMss !== 'default')
        args['change-tcp-mss'] = String(b.changeTcpMss);
      if (b.parentQueue && b.parentQueue !== 'none') args['parent-queue'] = String(b.parentQueue).trim();
      if (b.comment) args.comment = String(b.comment).trim();
      await runRouterOSCommand(getConnParams(s), '/ppp/profile/add', args);
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create PPPoE profile' });
    }
  });

  app.put('/api/router/:sessionId/pppoe/profiles/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const args: Record<string, string> = { '.id': req.params.id };
      if (typeof b.name === 'string' && b.name.trim()) args.name = b.name.trim();
      if (typeof b.localAddress === 'string') args['local-address'] = b.localAddress.trim();
      if (typeof b.remoteAddress === 'string') args['remote-address'] = b.remoteAddress.trim();
      if (typeof b.dnsServer === 'string') args['dns-server'] = b.dnsServer.trim();
      if (typeof b.rateLimit === 'string') args['rate-limit'] = b.rateLimit.trim();
      if (typeof b.onlyOne === 'string') args['only-one'] = b.onlyOne;
      if (typeof b.useEncryption === 'string') args['use-encryption'] = b.useEncryption;
      if (typeof b.changeTcpMss === 'string') args['change-tcp-mss'] = b.changeTcpMss;
      if (typeof b.parentQueue === 'string' && b.parentQueue !== 'none')
        args['parent-queue'] = b.parentQueue.trim();
      if (typeof b.comment === 'string') args.comment = b.comment.trim();
      await runRouterOSCommand(getConnParams(s), '/ppp/profile/set', args);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update PPPoE profile' });
    }
  });

  app.delete('/api/router/:sessionId/pppoe/profiles/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/ppp/profile/remove', { '.id': req.params.id });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete PPPoE profile' });
    }
  });

  app.get('/api/router/:sessionId/pppoe/active', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const [activeSettled, ifaceSettled, queueSettled] = await runRouterOSBatch(params, [
        { path: '/ppp/active/print' },
        { path: '/interface/print' },
        { path: '/queue/simple/print' },
      ]);
      if (activeSettled.status === 'rejected') {
        throw activeSettled.reason;
      }
      const activeRows = activeSettled.value;
      const ifaceRows = ifaceSettled.status === 'fulfilled' ? ifaceSettled.value : [];
      const queueRows = queueSettled.status === 'fulfilled' ? queueSettled.value : [];

      const ifaceMap = new Map<string, Record<string, unknown>>();
      for (const ir of ifaceRows) {
        const ifaceName = String(ir.name ?? '');
        if (ifaceName) ifaceMap.set(ifaceName, ir);
      }

      const queueByName = new Map<string, Record<string, unknown>>();
      const queueByIp = new Map<string, Record<string, unknown>>();
      for (const qr of queueRows) {
        if (parseBool(qr.disabled)) continue;
        const qName = String(qr.name ?? '').trim().toLowerCase();
        if (qName) {
          queueByName.set(qName, qr);
        }
        const rawTarget = String(qr.target ?? '').trim();
        if (rawTarget) {
          for (const part of rawTarget.split(',')) {
            const ipOnly = part.trim().replace(/\/32$/, '');
            if (ipOnly && !ipOnly.includes('/')) {
              queueByIp.set(ipOnly, qr);
            }
          }
        }
      }

      // Live monitor-traffic once on dynamic PPPoE interfaces (up to 12) for instant bps
      const monitorTargetNames: string[] = [];
      for (const r of activeRows) {
        const uname = String(r.name ?? '');
        const dyn =
          ifaceMap.get(`<pppoe-${uname}>`) ||
          ifaceMap.get(`pppoe-${uname}`) ||
          ifaceMap.get(`<${uname}>`);
        const dynName = dyn ? String(dyn.name ?? '') : '';
        if (dynName && monitorTargetNames.length < 12) {
          monitorTargetNames.push(dynName);
        }
      }

      const monitorMap = new Map<string, Record<string, unknown>>();
      if (monitorTargetNames.length > 0) {
        const monResults = await runRouterOSBatch(
          params,
          monitorTargetNames.map((name) => ({
            path: '/interface/monitor-traffic',
            args: { interface: name, once: '' },
          }))
        ).catch(() => []);
        monResults.forEach((resItem, idx) => {
          if (resItem.status === 'fulfilled' && resItem.value[0]) {
            monitorMap.set(monitorTargetNames[idx], resItem.value[0]);
          }
        });
      }

      let sessionCache = pppoeActiveRateCache.get(s.id);
      if (!sessionCache) {
        sessionCache = new Map<string, ActiveByteSample>();
        pppoeActiveRateCache.set(s.id, sessionCache);
      }

      const nowMs = Date.now();
      const seenKeys = new Set<string>();

      const active: PppoeActiveSession[] = activeRows.map((r, idx) => {
        const id = String(r['.id'] ?? idx);
        const name = String(r.name ?? '');
        const address = String(r.address ?? '');
        const dynIface =
          ifaceMap.get(`<pppoe-${name}>`) ||
          ifaceMap.get(`pppoe-${name}`) ||
          ifaceMap.get(`<${name}>`);
        const dynName = dynIface ? String(dynIface.name ?? '') : '';
        const monRow = dynName ? monitorMap.get(dynName) : undefined;

        const rxByte = parseNum(dynIface?.['rx-byte']);
        const txByte = parseNum(dynIface?.['tx-byte']);

        const monRx = parseNum(monRow?.['rx-bits-per-second'] ?? dynIface?.['rx-bits-per-second']);
        const monTx = parseNum(monRow?.['tx-bits-per-second'] ?? dynIface?.['tx-bits-per-second']);

        const nameLower = name.trim().toLowerCase();
        const queueRow =
          (nameLower &&
            (queueByName.get(`<pppoe-${nameLower}>`) ||
              queueByName.get(`pppoe-${nameLower}`) ||
              queueByName.get(nameLower))) ||
          (address ? queueByIp.get(address.trim()) : undefined);
        const queueRates = queueRow
          ? parseRouterOsRatePair(queueRow.rate)
          : { rxRate: 0, txRate: 0 };

        const cacheKey = `${id}:${name}:${address}`;
        seenKeys.add(cacheKey);
        const prev = sessionCache!.get(cacheKey);
        const dt = prev ? (nowMs - prev.timestamp) / 1000 : 0;

        let deltaRx = 0;
        let deltaTx = 0;
        if (prev && dt >= 0.25 && dt <= 30) {
          if (rxByte >= prev.bytesIn) deltaRx = Math.round(((rxByte - prev.bytesIn) * 8) / dt);
          if (txByte >= prev.bytesOut) deltaTx = Math.round(((txByte - prev.bytesOut) * 8) / dt);
        }

        const rxBitsPerSecond =
          monRx > 0
            ? monRx
            : queueRates.rxRate > 0
              ? queueRates.rxRate
              : prev && dt < 0.25
                ? prev.rxRate
                : deltaRx;
        const txBitsPerSecond =
          monTx > 0
            ? monTx
            : queueRates.txRate > 0
              ? queueRates.txRate
              : prev && dt < 0.25
                ? prev.txRate
                : deltaTx;

        if (!prev || dt >= 0.25) {
          sessionCache!.set(cacheKey, {
            bytesIn: rxByte,
            bytesOut: txByte,
            timestamp: nowMs,
            rxRate: rxBitsPerSecond,
            txRate: txBitsPerSecond,
          });
        }

        return {
          id,
          name,
          service: String(r.service ?? 'pppoe'),
          callerId: String(r['caller-id'] ?? ''),
          address,
          uptime: String(r.uptime ?? '0s'),
          encoding: String(r.encoding ?? ''),
          sessionId: String(r['session-id'] ?? ''),
          limitBytesIn: parseNum(r['limit-bytes-in']),
          limitBytesOut: parseNum(r['limit-bytes-out']),
          rxByte,
          txByte,
          rxBitsPerSecond,
          txBitsPerSecond,
          radius: parseBool(r.radius),
          comment: String(r.comment ?? ''),
        };
      });

      for (const existingKey of Array.from(sessionCache.keys())) {
        if (!seenKeys.has(existingKey)) {
          sessionCache.delete(existingKey);
        }
      }

      res.json({ active });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load active PPPoE sessions' });
    }
  });

  app.delete('/api/router/:sessionId/pppoe/active/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/ppp/active/remove', { '.id': req.params.id });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to disconnect PPPoE client' });
    }
  });

  app.get('/api/router/:sessionId/pppoe/servers', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const rows = await runRouterOSCommand(getConnParams(s), '/interface/pppoe-server/server/print');
      const servers: PppoeServer[] = rows.map((r, idx) => ({
        id: String(r['.id'] ?? idx),
        serviceName: String(r['service-name'] ?? 'service1'),
        interfaceName: String(r.interface ?? 'ether1'),
        maxMtu: parseNum(r['max-mtu'], 1480),
        maxMru: parseNum(r['max-mru'], 1480),
        keepaliveTimeout: String(r['keepalive-timeout'] ?? '10'),
        defaultProfile: String(r['default-profile'] ?? 'default'),
        oneSessionPerHost: parseBool(r['one-session-per-host']),
        authentication: String(r.authentication ?? 'pap,chap,mschap1,mschap2'),
        disabled: parseBool(r.disabled),
      }));
      res.json({ servers });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load PPPoE servers' });
    }
  });

  app.post('/api/router/:sessionId/pppoe/servers', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const serviceName = String(b.serviceName || '').trim();
      const interfaceName = String(b.interfaceName || '').trim();
      if (!serviceName || !interfaceName) {
        res.status(400).json({ error: 'Service name and interface are required.' });
        return;
      }
      const args: Record<string, string> = {
        'service-name': serviceName,
        interface: interfaceName,
        'max-mtu': String(parseNum(b.maxMtu, 1480)),
        'max-mru': String(parseNum(b.maxMru, 1480)),
        'keepalive-timeout': String(b.keepaliveTimeout || '10').trim(),
        'default-profile': String(b.defaultProfile || 'default').trim(),
        'one-session-per-host': b.oneSessionPerHost ? 'yes' : 'no',
        disabled: b.disabled ? 'yes' : 'no',
      };
      if (b.authentication) args.authentication = String(b.authentication).trim();
      await runRouterOSCommand(getConnParams(s), '/interface/pppoe-server/server/add', args);
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add PPPoE server' });
    }
  });

  app.put('/api/router/:sessionId/pppoe/servers/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const args: Record<string, string> = { '.id': req.params.id };
      if (typeof b.serviceName === 'string' && b.serviceName.trim())
        args['service-name'] = b.serviceName.trim();
      if (typeof b.interfaceName === 'string' && b.interfaceName.trim())
        args.interface = b.interfaceName.trim();
      if (typeof b.maxMtu === 'number') args['max-mtu'] = String(b.maxMtu);
      if (typeof b.maxMru === 'number') args['max-mru'] = String(b.maxMru);
      if (typeof b.keepaliveTimeout === 'string')
        args['keepalive-timeout'] = b.keepaliveTimeout.trim();
      if (typeof b.defaultProfile === 'string') args['default-profile'] = b.defaultProfile.trim();
      if (typeof b.oneSessionPerHost === 'boolean')
        args['one-session-per-host'] = b.oneSessionPerHost ? 'yes' : 'no';
      if (typeof b.authentication === 'string' && b.authentication.trim())
        args.authentication = b.authentication.trim();
      if (typeof b.disabled === 'boolean') args.disabled = b.disabled ? 'yes' : 'no';
      await runRouterOSCommand(getConnParams(s), '/interface/pppoe-server/server/set', args);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update PPPoE server' });
    }
  });

  app.delete('/api/router/:sessionId/pppoe/servers/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/interface/pppoe-server/server/remove', {
        '.id': req.params.id,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete PPPoE server' });
    }
  });

  // Full OpenVPN (OVPN) Management
  // Covers: Server config (/interface/ovpn-server/server), Server bindings (/interface/ovpn-server),
  // Site-to-site client tunnels (/interface/ovpn-client), Active OVPN sessions (/ppp/active),
  // OVPN secrets (/ppp/secret), Certificates (/certificate), and .ovpn profile exporter
  async function loadOvpnLiveCollections(
    s: StoredSession,
    pppActiveRows: Array<Record<string, unknown>>,
    bindingRows: Array<Record<string, unknown>>,
    clientRows: Array<Record<string, unknown>>,
    ifaceRows: Array<Record<string, unknown>>,
    queueRows: Array<Record<string, unknown>>
  ): Promise<{
    active: OvpnActiveSession[];
    bindings: OvpnServerBinding[];
    clients: OvpnClientInterface[];
  }> {
    const params = getConnParams(s);
    const ifaceMap = new Map<string, Record<string, unknown>>();
    for (const ir of ifaceRows) {
      const iname = String(ir.name ?? '');
      if (iname) ifaceMap.set(iname, ir);
    }

    const { byName: queueByName, byIp: queueByIp } = buildQueueLookup(queueRows);
    const ovpnActiveRows = pppActiveRows.filter(
      (r) => String(r.service ?? '').trim().toLowerCase() === 'ovpn'
    );

    // Collect up to 12 interface names for instant live bps sampling
    const monitorTargets: string[] = [];
    const seenMonitor = new Set<string>();
    const addMon = (name: string) => {
      if (name && !seenMonitor.has(name) && monitorTargets.length < 12) {
        seenMonitor.add(name);
        monitorTargets.push(name);
      }
    };

    for (const r of ovpnActiveRows) {
      const uname = String(r.name ?? '');
      const dyn =
        ifaceMap.get(`<ovpn-${uname}>`) ||
        ifaceMap.get(`ovpn-${uname}`) ||
        ifaceMap.get(`<${uname}>`);
      if (dyn?.name) addMon(String(dyn.name));
    }
    for (const cr of clientRows) {
      if (!parseBool(cr.disabled) && cr.name) addMon(String(cr.name));
    }
    for (const br of bindingRows) {
      if (!parseBool(br.disabled) && br.name) addMon(String(br.name));
    }

    const monitorMap = new Map<string, Record<string, unknown>>();
    if (monitorTargets.length > 0) {
      const monRes = await runRouterOSBatch(
        params,
        monitorTargets.map((name) => ({
          path: '/interface/monitor-traffic',
          args: { interface: name, once: '' },
        }))
      ).catch(() => []);
      monRes.forEach((resItem, idx) => {
        if (resItem.status === 'fulfilled' && resItem.value[0]) {
          monitorMap.set(monitorTargets[idx], resItem.value[0]);
        }
      });
    }

    // 1. Active OVPN Sessions
    const activeSeed = ovpnActiveRows.map((r, idx) => {
      const id = String(r['.id'] ?? idx);
      const name = String(r.name ?? '');
      const address = String(r.address ?? '');
      const dynIface =
        ifaceMap.get(`<ovpn-${name}>`) ||
        ifaceMap.get(`ovpn-${name}`) ||
        ifaceMap.get(`<${name}>`);
      const dynName = dynIface ? String(dynIface.name ?? '') : '';
      const monRow = dynName ? monitorMap.get(dynName) : undefined;
      const rxByte = parseNum(dynIface?.['rx-byte']);
      const txByte = parseNum(dynIface?.['tx-byte']);
      const nameLower = name.trim().toLowerCase();
      const queueRow =
        (nameLower &&
          (queueByName.get(`<ovpn-${nameLower}>`) ||
            queueByName.get(`ovpn-${nameLower}`) ||
            queueByName.get(nameLower))) ||
        (address ? queueByIp.get(address.trim()) : undefined);
      const qRates = queueRow ? parseRouterOsRatePair(queueRow.rate) : { rxRate: 0, txRate: 0 };
      const monRx = parseNum(monRow?.['rx-bits-per-second']);
      const monTx = parseNum(monRow?.['tx-bits-per-second']);
      return {
        raw: r,
        id,
        name,
        address,
        rxByte,
        txByte,
        cacheKey: `${id}:${name}:${address}`,
        bytesIn: rxByte,
        bytesOut: txByte,
        directRxBps: monRx > 0 ? monRx : qRates.rxRate,
        directTxBps: monTx > 0 ? monTx : qRates.txRate,
      };
    });
    const activeRateMap = computeCachedRates(ovpnActiveRateCache, s.id, activeSeed);
    const active: OvpnActiveSession[] = activeSeed.map((item) => {
      const rates = activeRateMap.get(item.cacheKey) || { rxRate: 0, txRate: 0 };
      return {
        id: item.id,
        name: item.name,
        service: String(item.raw.service ?? 'ovpn'),
        callerId: String(item.raw['caller-id'] ?? ''),
        address: item.address,
        uptime: String(item.raw.uptime ?? '0s'),
        encoding: String(item.raw.encoding ?? ''),
        sessionId: String(item.raw['session-id'] ?? ''),
        limitBytesIn: parseNum(item.raw['limit-bytes-in']),
        limitBytesOut: parseNum(item.raw['limit-bytes-out']),
        rxByte: item.rxByte,
        txByte: item.txByte,
        rxBitsPerSecond: rates.rxRate,
        txBitsPerSecond: rates.txRate,
        radius: parseBool(item.raw.radius),
        comment: String(item.raw.comment ?? ''),
      };
    });

    // 2. OVPN Server Bindings (/interface/ovpn-server)
    const bindingSeed = bindingRows.map((br, idx) => {
      const id = String(br['.id'] ?? idx);
      const name = String(br.name ?? '');
      const ifRow = ifaceMap.get(name);
      const monRow = monitorMap.get(name);
      const rxByte = parseNum(ifRow?.['rx-byte'] ?? br['rx-byte']);
      const txByte = parseNum(ifRow?.['tx-byte'] ?? br['tx-byte']);
      return {
        raw: br,
        ifRow,
        id,
        name,
        rxByte,
        txByte,
        cacheKey: `${id}:${name}`,
        bytesIn: rxByte,
        bytesOut: txByte,
        directRxBps: parseNum(monRow?.['rx-bits-per-second']),
        directTxBps: parseNum(monRow?.['tx-bits-per-second']),
      };
    });
    const bindingRateMap = computeCachedRates(ovpnBindingRateCache, s.id, bindingSeed);
    const bindings: OvpnServerBinding[] = bindingSeed.map((item) => {
      const rates = bindingRateMap.get(item.cacheKey) || { rxRate: 0, txRate: 0 };
      return {
        id: item.id,
        name: item.name,
        user: String(item.raw.user ?? ''),
        clientAddress: String(item.raw['client-address'] ?? ''),
        mtu: parseNum(item.raw.mtu, 1500),
        running: parseBool(item.raw.running ?? item.ifRow?.running),
        disabled: parseBool(item.raw.disabled ?? item.ifRow?.disabled),
        dynamic: parseBool(item.raw.dynamic ?? item.ifRow?.dynamic),
        comment: String(item.raw.comment ?? ''),
        rxByte: item.rxByte,
        txByte: item.txByte,
        rxBitsPerSecond: rates.rxRate,
        txBitsPerSecond: rates.txRate,
      };
    });

    // 3. OVPN Client Interfaces (/interface/ovpn-client)
    const clientSeed = clientRows.map((cr, idx) => {
      const id = String(cr['.id'] ?? idx);
      const name = String(cr.name ?? '');
      const ifRow = ifaceMap.get(name);
      const monRow = monitorMap.get(name);
      const rxByte = parseNum(ifRow?.['rx-byte'] ?? cr['rx-byte']);
      const txByte = parseNum(ifRow?.['tx-byte'] ?? cr['tx-byte']);
      return {
        raw: cr,
        ifRow,
        id,
        name,
        rxByte,
        txByte,
        cacheKey: `${id}:${name}`,
        bytesIn: rxByte,
        bytesOut: txByte,
        directRxBps: parseNum(monRow?.['rx-bits-per-second']),
        directTxBps: parseNum(monRow?.['tx-bits-per-second']),
      };
    });
    const clientRateMap = computeCachedRates(ovpnClientRateCache, s.id, clientSeed);
    const clients: OvpnClientInterface[] = clientSeed.map((item) => {
      const rates = clientRateMap.get(item.cacheKey) || { rxRate: 0, txRate: 0 };
      const protoRaw = String(item.raw.protocol ?? 'tcp').trim().toLowerCase();
      const modeRaw = String(item.raw.mode ?? 'ip').trim().toLowerCase();
      return {
        id: item.id,
        name: item.name,
        connectTo: String(item.raw['connect-to'] ?? ''),
        port: parseNum(item.raw.port, 1194),
        mode: modeRaw === 'ethernet' ? 'ethernet' : 'ip',
        protocol: protoRaw === 'udp' ? 'udp' : 'tcp',
        user: String(item.raw.user ?? ''),
        password: String(item.raw.password ?? ''),
        profile: String(item.raw.profile ?? 'default'),
        certificate: String(item.raw.certificate ?? 'none'),
        verifyServerCertificate: parseBool(item.raw['verify-server-certificate']),
        auth: String(item.raw.auth ?? 'sha1'),
        cipher: String(item.raw.cipher ?? 'aes256-cbc'),
        addDefaultRoute: parseBool(item.raw['add-default-route']),
        routeNopull: parseBool(item.raw['route-nopull']),
        usePeerDns: parseBool(item.raw['use-peer-dns']),
        running: parseBool(item.raw.running ?? item.ifRow?.running),
        disabled: parseBool(item.raw.disabled ?? item.ifRow?.disabled),
        comment: String(item.raw.comment ?? ''),
        rxByte: item.rxByte,
        txByte: item.txByte,
        rxBitsPerSecond: rates.rxRate,
        txBitsPerSecond: rates.txRate,
      };
    });

    return { active, bindings, clients };
  }

  app.get('/api/router/:sessionId/ovpn/overview', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const [
        srvSettled,
        bindingSettled,
        clientSettled,
        secretSettled,
        pppActiveSettled,
        profileSettled,
        poolSettled,
        certSettled,
        ifaceSettled,
        queueSettled,
      ] = await runRouterOSBatch(params, [
        { path: '/interface/ovpn-server/server/print' },
        { path: '/interface/ovpn-server/print' },
        { path: '/interface/ovpn-client/print' },
        { path: '/ppp/secret/print' },
        { path: '/ppp/active/print' },
        { path: '/ppp/profile/print' },
        { path: '/ip/pool/print' },
        { path: '/certificate/print' },
        { path: '/interface/print' },
        { path: '/queue/simple/print' },
      ]);

      if (srvSettled.status === 'rejected' && secretSettled.status === 'rejected') {
        throw srvSettled.reason;
      }

      const srvRows = srvSettled.status === 'fulfilled' ? srvSettled.value : [];
      const bindingRows = bindingSettled.status === 'fulfilled' ? bindingSettled.value : [];
      const clientRows = clientSettled.status === 'fulfilled' ? clientSettled.value : [];
      const secretRows = secretSettled.status === 'fulfilled' ? secretSettled.value : [];
      const pppActiveRows = pppActiveSettled.status === 'fulfilled' ? pppActiveSettled.value : [];
      const profileRows = profileSettled.status === 'fulfilled' ? profileSettled.value : [];
      const poolRows = poolSettled.status === 'fulfilled' ? poolSettled.value : [];
      const certRows = certSettled.status === 'fulfilled' ? certSettled.value : [];
      const ifaceRows = ifaceSettled.status === 'fulfilled' ? ifaceSettled.value : [];
      const queueRows = queueSettled.status === 'fulfilled' ? queueSettled.value : [];

      const { active, bindings, clients } = await loadOvpnLiveCollections(
        s,
        pppActiveRows,
        bindingRows,
        clientRows,
        ifaceRows,
        queueRows
      );

      const secrets: PppoeSecret[] = secretRows
        .filter((r) => {
          const svc = String(r.service ?? 'any').trim().toLowerCase();
          return svc === 'ovpn' || svc === 'any';
        })
        .map((r, idx) => ({
          id: String(r['.id'] ?? idx),
          name: String(r.name ?? ''),
          password: String(r.password ?? ''),
          service: String(r.service ?? 'ovpn'),
          profile: String(r.profile ?? 'default'),
          callerId: String(r['caller-id'] ?? ''),
          localAddress: String(r['local-address'] ?? ''),
          remoteAddress: String(r['remote-address'] ?? ''),
          routes: String(r.routes ?? ''),
          limitBytesIn: parseNum(r['limit-bytes-in']),
          limitBytesOut: parseNum(r['limit-bytes-out']),
          lastLoggedOut: String(r['last-logged-out'] ?? ''),
          lastCallerId: String(r['last-caller-id'] ?? ''),
          comment: String(r.comment ?? ''),
          disabled: parseBool(r.disabled),
        }));

      const profiles: PppoeProfile[] = profileRows.map((r, idx) => ({
        id: String(r['.id'] ?? idx),
        name: String(r.name ?? ''),
        localAddress: String(r['local-address'] ?? ''),
        remoteAddress: String(r['remote-address'] ?? ''),
        dnsServer: String(r['dns-server'] ?? ''),
        rateLimit: String(r['rate-limit'] ?? ''),
        onlyOne: String(r['only-one'] ?? 'default'),
        useEncryption: String(r['use-encryption'] ?? 'default'),
        changeTcpMss: String(r['change-tcp-mss'] ?? 'default'),
        parentQueue: String(r['parent-queue'] ?? 'none'),
        comment: String(r.comment ?? ''),
      }));

      const pools: IpPool[] = poolRows.map((r, idx) => ({
        id: String(r['.id'] ?? idx),
        name: String(r.name ?? ''),
        ranges: String(r.ranges ?? ''),
      }));

      const certificates: RouterCertificate[] = certRows.map((c, idx) => ({
        id: String(c['.id'] ?? idx),
        name: String(c.name ?? ''),
        commonName: String(c['common-name'] ?? ''),
        fingerprint: String(c.fingerprint ?? ''),
        keySize: String(c['key-size'] ?? ''),
        daysValid: parseNum(c['days-valid'], 365),
        invalidAfter: String(c['invalid-after'] ?? ''),
        trusted: parseBool(c.trusted),
        ca: parseBool(c.ca),
        privateKey: parseBool(c['private-key']),
        keyUsage: String(c['key-usage'] ?? ''),
      }));

      const payload: OvpnOverviewData = {
        server: mapOvpnServerConfig(srvRows[0]),
        bindings,
        clients,
        secrets,
        active,
        profiles,
        pools,
        certificates,
      };
      res.json(payload);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load OpenVPN configuration from router',
      });
    }
  });

  app.get('/api/router/:sessionId/ovpn/live', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const [pppActiveSettled, bindingSettled, clientSettled, ifaceSettled, queueSettled] =
        await runRouterOSBatch(params, [
          { path: '/ppp/active/print' },
          { path: '/interface/ovpn-server/print' },
          { path: '/interface/ovpn-client/print' },
          { path: '/interface/print' },
          { path: '/queue/simple/print' },
        ]);
      if (pppActiveSettled.status === 'rejected') {
        throw pppActiveSettled.reason;
      }
      const live = await loadOvpnLiveCollections(
        s,
        pppActiveSettled.value,
        bindingSettled.status === 'fulfilled' ? bindingSettled.value : [],
        clientSettled.status === 'fulfilled' ? clientSettled.value : [],
        ifaceSettled.status === 'fulfilled' ? ifaceSettled.value : [],
        queueSettled.status === 'fulfilled' ? queueSettled.value : []
      );
      res.json(live);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to poll live OpenVPN tunnels',
      });
    }
  });

  app.put('/api/router/:sessionId/ovpn/server', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const b = req.body || {};

      const baseArgs: Record<string, string> = {};
      if (typeof b.enabled === 'boolean') baseArgs.enabled = b.enabled ? 'yes' : 'no';
      if (b.port !== undefined) {
        const port = Math.min(65535, Math.max(1, Math.floor(parseNum(b.port, 1194))));
        baseArgs.port = String(port);
      }
      if (b.mode === 'ip' || b.mode === 'ethernet') baseArgs.mode = b.mode;
      if (typeof b.defaultProfile === 'string' && b.defaultProfile.trim()) {
        baseArgs['default-profile'] = b.defaultProfile.trim();
      }
      if (typeof b.certificate === 'string' && b.certificate.trim()) {
        baseArgs.certificate = b.certificate.trim();
      }
      if (typeof b.requireClientCertificate === 'boolean') {
        baseArgs['require-client-certificate'] = b.requireClientCertificate ? 'yes' : 'no';
      }
      if (typeof b.auth === 'string' && b.auth.trim()) baseArgs.auth = b.auth.trim();
      if (typeof b.cipher === 'string' && b.cipher.trim()) baseArgs.cipher = b.cipher.trim();
      if (b.netmask !== undefined) {
        const nm = Math.min(32, Math.max(8, Math.floor(parseNum(b.netmask, 24))));
        baseArgs.netmask = String(nm);
      }
      if (typeof b.keepaliveTimeout === 'string' && b.keepaliveTimeout.trim()) {
        baseArgs['keepalive-timeout'] = b.keepaliveTimeout.trim();
      }
      if (b.maxMtu !== undefined) {
        const mtu = Math.min(9000, Math.max(576, Math.floor(parseNum(b.maxMtu, 1500))));
        baseArgs['max-mtu'] = String(mtu);
      }

      const v7Args: Record<string, string> = { ...baseArgs };
      if (b.protocol === 'tcp' || b.protocol === 'udp') v7Args.protocol = b.protocol;
      if (typeof b.tlsVersion === 'string' && b.tlsVersion.trim()) {
        v7Args['tls-version'] = b.tlsVersion.trim();
      }
      if (typeof b.redirectGateway === 'string' && b.redirectGateway.trim()) {
        v7Args['redirect-gateway'] = b.redirectGateway.trim();
      }
      if (typeof b.pushRoutes === 'string') {
        v7Args['push-routes'] = b.pushRoutes.trim();
      }

      try {
        await runRouterOSCommand(params, '/interface/ovpn-server/server/set', v7Args);
      } catch {
        // Fallback cleanly for RouterOS v6 which does not accept v7-specific OVPN server fields
        await runRouterOSCommand(params, '/interface/ovpn-server/server/set', baseArgs);
      }

      const updatedRows = await runRouterOSCommand(params, '/interface/ovpn-server/server/print');
      res.json({ ok: true, server: mapOvpnServerConfig(updatedRows[0]) });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update OpenVPN server settings',
      });
    }
  });

  app.delete('/api/router/:sessionId/ovpn/active/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/ppp/active/remove', { '.id': req.params.id });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to disconnect OpenVPN client',
      });
    }
  });

  // OVPN User Secrets (/ppp/secret with service=ovpn)
  app.post('/api/router/:sessionId/ovpn/secrets', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const name = String(b.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'OpenVPN username is required.' });
        return;
      }
      const args: Record<string, string> = {
        name,
        password: String(b.password ?? ''),
        service: String(b.service || 'ovpn').trim() || 'ovpn',
        profile: String(b.profile || 'default').trim() || 'default',
      };
      if (b.callerId) args['caller-id'] = String(b.callerId).trim();
      if (b.localAddress) args['local-address'] = String(b.localAddress).trim();
      if (b.remoteAddress) args['remote-address'] = String(b.remoteAddress).trim();
      if (b.routes) args.routes = String(b.routes).trim();
      if (Number(b.limitBytesIn) > 0) args['limit-bytes-in'] = String(Math.floor(Number(b.limitBytesIn)));
      if (Number(b.limitBytesOut) > 0) args['limit-bytes-out'] = String(Math.floor(Number(b.limitBytesOut)));
      if (b.comment) args.comment = String(b.comment).trim();
      if (b.disabled) args.disabled = 'yes';
      await runRouterOSCommand(getConnParams(s), '/ppp/secret/add', args);
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to create OpenVPN user secret',
      });
    }
  });

  app.put('/api/router/:sessionId/ovpn/secrets/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const args: Record<string, string> = { '.id': req.params.id };
      if (typeof b.name === 'string' && b.name.trim()) args.name = b.name.trim();
      if (typeof b.password === 'string') args.password = b.password;
      if (typeof b.service === 'string') args.service = b.service.trim() || 'ovpn';
      if (typeof b.profile === 'string') args.profile = b.profile.trim() || 'default';
      if (typeof b.callerId === 'string') args['caller-id'] = b.callerId.trim();
      if (typeof b.localAddress === 'string') args['local-address'] = b.localAddress.trim();
      if (typeof b.remoteAddress === 'string') args['remote-address'] = b.remoteAddress.trim();
      if (typeof b.routes === 'string') args.routes = b.routes.trim();
      if (typeof b.limitBytesIn === 'number')
        args['limit-bytes-in'] = String(Math.max(0, Math.floor(b.limitBytesIn)));
      if (typeof b.limitBytesOut === 'number')
        args['limit-bytes-out'] = String(Math.max(0, Math.floor(b.limitBytesOut)));
      if (typeof b.comment === 'string') args.comment = b.comment.trim();
      if (typeof b.disabled === 'boolean') args.disabled = b.disabled ? 'yes' : 'no';
      await runRouterOSCommand(getConnParams(s), '/ppp/secret/set', args);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update OpenVPN user secret',
      });
    }
  });

  app.delete('/api/router/:sessionId/ovpn/secrets/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/ppp/secret/remove', { '.id': req.params.id });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to delete OpenVPN user secret',
      });
    }
  });

  // Static OVPN Server Bindings (/interface/ovpn-server)
  app.post('/api/router/:sessionId/ovpn/bindings', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const name = String(b.name || '').trim();
      const user = String(b.user || '').trim();
      if (!name || !user) {
        res.status(400).json({ error: 'Binding interface name and OVPN username are required.' });
        return;
      }
      const args: Record<string, string> = {
        name,
        user,
        disabled: b.disabled ? 'yes' : 'no',
      };
      if (b.comment) args.comment = String(b.comment).trim();
      await runRouterOSCommand(getConnParams(s), '/interface/ovpn-server/add', args);
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to create OpenVPN server binding',
      });
    }
  });

  app.put('/api/router/:sessionId/ovpn/bindings/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const args: Record<string, string> = { '.id': req.params.id };
      if (typeof b.name === 'string' && b.name.trim()) args.name = b.name.trim();
      if (typeof b.user === 'string' && b.user.trim()) args.user = b.user.trim();
      if (typeof b.comment === 'string') args.comment = b.comment.trim();
      if (typeof b.disabled === 'boolean') args.disabled = b.disabled ? 'yes' : 'no';
      await runRouterOSCommand(getConnParams(s), '/interface/ovpn-server/set', args);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update OpenVPN server binding',
      });
    }
  });

  app.delete('/api/router/:sessionId/ovpn/bindings/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/interface/ovpn-server/remove', {
        '.id': req.params.id,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to delete OpenVPN server binding',
      });
    }
  });

  // Site-to-Site OVPN Client Tunnels (/interface/ovpn-client)
  app.post('/api/router/:sessionId/ovpn/clients', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const b = req.body || {};
      const name = String(b.name || '').trim();
      const connectTo = String(b.connectTo || '').trim();
      const user = String(b.user || '').trim();
      if (!name || !connectTo || !user) {
        res.status(400).json({
          error: 'Interface name, remote host (connect-to), and username are required.',
        });
        return;
      }
      const baseArgs: Record<string, string> = {
        name,
        'connect-to': connectTo,
        port: String(Math.min(65535, Math.max(1, Math.floor(parseNum(b.port, 1194))))),
        mode: b.mode === 'ethernet' ? 'ethernet' : 'ip',
        user,
        password: String(b.password ?? ''),
        profile: String(b.profile || 'default').trim() || 'default',
        auth: String(b.auth || 'sha256').trim() || 'sha256',
        cipher: String(b.cipher || 'aes256-cbc').trim() || 'aes256-cbc',
        'add-default-route': b.addDefaultRoute ? 'yes' : 'no',
        disabled: b.disabled ? 'yes' : 'no',
      };
      if (b.certificate && String(b.certificate).trim() && b.certificate !== 'none') {
        baseArgs.certificate = String(b.certificate).trim();
      }
      if (b.comment) baseArgs.comment = String(b.comment).trim();

      const v7Args: Record<string, string> = {
        ...baseArgs,
        protocol: b.protocol === 'udp' ? 'udp' : 'tcp',
        'verify-server-certificate': b.verifyServerCertificate ? 'yes' : 'no',
        'route-nopull': b.routeNopull ? 'yes' : 'no',
        'use-peer-dns': b.usePeerDns ? 'yes' : 'no',
      };

      try {
        await runRouterOSCommand(params, '/interface/ovpn-client/add', v7Args);
      } catch {
        await runRouterOSCommand(params, '/interface/ovpn-client/add', baseArgs);
      }
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to create OpenVPN client tunnel',
      });
    }
  });

  app.put('/api/router/:sessionId/ovpn/clients/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const b = req.body || {};
      const baseArgs: Record<string, string> = { '.id': req.params.id };
      if (typeof b.name === 'string' && b.name.trim()) baseArgs.name = b.name.trim();
      if (typeof b.connectTo === 'string' && b.connectTo.trim())
        baseArgs['connect-to'] = b.connectTo.trim();
      if (b.port !== undefined) {
        baseArgs.port = String(Math.min(65535, Math.max(1, Math.floor(parseNum(b.port, 1194)))));
      }
      if (b.mode === 'ip' || b.mode === 'ethernet') baseArgs.mode = b.mode;
      if (typeof b.user === 'string' && b.user.trim()) baseArgs.user = b.user.trim();
      if (typeof b.password === 'string' && b.password.length > 0) baseArgs.password = b.password;
      if (typeof b.profile === 'string' && b.profile.trim()) baseArgs.profile = b.profile.trim();
      if (typeof b.certificate === 'string' && b.certificate.trim())
        baseArgs.certificate = b.certificate.trim();
      if (typeof b.auth === 'string' && b.auth.trim()) baseArgs.auth = b.auth.trim();
      if (typeof b.cipher === 'string' && b.cipher.trim()) baseArgs.cipher = b.cipher.trim();
      if (typeof b.addDefaultRoute === 'boolean')
        baseArgs['add-default-route'] = b.addDefaultRoute ? 'yes' : 'no';
      if (typeof b.comment === 'string') baseArgs.comment = b.comment.trim();
      if (typeof b.disabled === 'boolean') baseArgs.disabled = b.disabled ? 'yes' : 'no';

      const v7Args: Record<string, string> = { ...baseArgs };
      if (b.protocol === 'tcp' || b.protocol === 'udp') v7Args.protocol = b.protocol;
      if (typeof b.verifyServerCertificate === 'boolean') {
        v7Args['verify-server-certificate'] = b.verifyServerCertificate ? 'yes' : 'no';
      }
      if (typeof b.routeNopull === 'boolean') {
        v7Args['route-nopull'] = b.routeNopull ? 'yes' : 'no';
      }
      if (typeof b.usePeerDns === 'boolean') {
        v7Args['use-peer-dns'] = b.usePeerDns ? 'yes' : 'no';
      }

      try {
        await runRouterOSCommand(params, '/interface/ovpn-client/set', v7Args);
      } catch {
        await runRouterOSCommand(params, '/interface/ovpn-client/set', baseArgs);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update OpenVPN client tunnel',
      });
    }
  });

  app.delete('/api/router/:sessionId/ovpn/clients/:id', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      await runRouterOSCommand(getConnParams(s), '/interface/ovpn-client/remove', {
        '.id': req.params.id,
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to delete OpenVPN client tunnel',
      });
    }
  });

  // Generate & sign a RouterOS Certificate (CA / Server / Client)
  app.post('/api/router/:sessionId/ovpn/certificates/generate', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const params = getConnParams(s);
      const b = req.body || {};
      const name = String(b.name || '').trim().replace(/[^a-zA-Z0-9._-]/g, '');
      const commonName = sanitizeOvpnDirectiveLine(b.commonName || name);
      const role = b.role === 'ca' || b.role === 'client' ? b.role : 'server';
      const keySize = ['2048', '4096'].includes(String(b.keySize)) ? String(b.keySize) : '2048';
      const daysValid = Math.min(3650, Math.max(30, Math.floor(parseNum(b.daysValid, 1825))));

      if (!name || !commonName) {
        res.status(400).json({ error: 'Certificate name and common name are required.' });
        return;
      }

      const keyUsage =
        role === 'ca'
          ? 'key-cert-sign,crl-sign'
          : role === 'server'
            ? 'digital-signature,key-encipherment,tls-server'
            : 'tls-client';

      await runRouterOSCommand(params, '/certificate/add', {
        name,
        'common-name': commonName,
        'key-size': keySize,
        'days-valid': String(daysValid),
        'key-usage': keyUsage,
      });

      const signArgs: Record<string, string> = {
        numbers: name,
      };
      if (role !== 'ca' && b.caName && String(b.caName).trim()) {
        signArgs.ca = String(b.caName).trim();
      }
      if (role === 'ca') {
        signArgs['ca-crl-host'] = s.host;
      }

      try {
        await runRouterOSCommand(params, '/certificate/sign', signArgs);
      } catch {
        // Retry without optional ca-crl-host if RouterOS rejects host format
        await runRouterOSCommand(params, '/certificate/sign', {
          numbers: name,
          ...(role !== 'ca' && b.caName ? { ca: String(b.caName).trim() } : {}),
        });
      }

      const certs = await runRouterOSCommand(params, '/certificate/print');
      const created = certs.find((c) => String(c.name ?? '') === name);
      res.status(201).json({
        ok: true,
        ...(created
          ? {
              certificate: {
                id: String(created['.id'] ?? name),
                name: String(created.name ?? name),
                commonName: String(created['common-name'] ?? commonName),
                fingerprint: String(created.fingerprint ?? ''),
                keySize: String(created['key-size'] ?? keySize),
                daysValid: parseNum(created['days-valid'], daysValid),
                invalidAfter: String(created['invalid-after'] ?? ''),
                trusted: parseBool(created.trusted),
                ca: parseBool(created.ca),
                privateKey: parseBool(created['private-key']),
                keyUsage: String(created['key-usage'] ?? keyUsage),
              } satisfies RouterCertificate,
            }
          : {}),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to generate certificate on RouterOS',
      });
    }
  });

  // Build standards-compliant .ovpn Client Config
  app.post('/api/router/:sessionId/ovpn/export-config', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};

      let liveServer: OvpnServerConfig | null = null;
      try {
        const srvRows = await runRouterOSCommand(
          getConnParams(s),
          '/interface/ovpn-server/server/print'
        );
        if (srvRows[0]) liveServer = mapOvpnServerConfig(srvRows[0]);
      } catch {
        // Use caller-supplied settings or defaults if server query fails
      }

      const remoteHost = sanitizeOvpnDirectiveLine(b.remoteHost || s.host);
      if (!remoteHost) {
        res.status(400).json({ error: 'Remote server host or IP is required.' });
        return;
      }

      const port = Math.min(
        65535,
        Math.max(1, Math.floor(parseNum(b.port, liveServer?.port ?? 1194)))
      );
      const protocol =
        b.protocol === 'udp' || (!b.protocol && liveServer?.protocol === 'udp') ? 'udp' : 'tcp';
      const mode =
        b.mode === 'ethernet' || (!b.mode && liveServer?.mode === 'ethernet') ? 'ethernet' : 'ip';

      const ovpnCipher = routerOsCipherToOpenVpn(liveServer?.cipher || 'aes256-cbc');
      const ovpnAuth = routerOsAuthToOpenVpn(liveServer?.auth || 'sha256');
      const username = sanitizeOvpnDirectiveLine(b.username || '');
      const sanitizePemBlock = (raw: unknown): string =>
        String(raw ?? '')
          .replace(/<\/?(?:ca|cert|key|tls-auth|tls-crypt)[^>]*>/gi, '')
          .trim();
      const caCertPem = sanitizePemBlock(b.caCertPem);
      const clientCertPem = sanitizePemBlock(b.clientCertPem);
      const clientKeyPem = sanitizePemBlock(b.clientKeyPem);

      const lines: string[] = [
        `# MikroMon OpenVPN Client Configuration`,
        `# Router: ${sanitizeOvpnDirectiveLine(s.sessionName)} (${remoteHost})`,
        ...(username ? [`# Account: ${username}`] : []),
        `client`,
        `dev ${mode === 'ethernet' ? 'tap' : 'tun'}`,
        `proto ${protocol === 'udp' ? 'udp' : 'tcp-client'}`,
        `remote ${remoteHost} ${port}`,
        `resolv-retry infinite`,
        `nobind`,
        `persist-key`,
        `persist-tun`,
        `remote-cert-tls server`,
        `auth ${ovpnAuth}`,
        `cipher ${ovpnCipher}`,
        `data-ciphers ${ovpnCipher}:AES-256-GCM:AES-128-GCM:AES-256-CBC:AES-128-CBC`,
        `auth-user-pass`,
        `verb 3`,
      ];

      if (b.redirectGateway) {
        lines.push(`redirect-gateway def1`);
      }

      if (typeof b.customRoutes === 'string' && b.customRoutes.trim()) {
        for (const rawLine of b.customRoutes.split(/[\r\n,]+/)) {
          const clean = sanitizeOvpnDirectiveLine(rawLine);
          if (/^\d{1,3}(?:\.\d{1,3}){3}\s+\d{1,3}(?:\.\d{1,3}){3}$/.test(clean)) {
            lines.push(`route ${clean}`);
          }
        }
      }

      if (caCertPem) {
        lines.push('', '<ca>', caCertPem, '</ca>');
      }
      if (clientCertPem && clientKeyPem) {
        lines.push('', '<cert>', clientCertPem, '</cert>', '', '<key>', clientKeyPem, '</key>');
      }

      const safeUserSlug = (username || s.sessionName || 'client')
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-|-$/g, '');
      res.json({
        filename: `${safeUserSlug || 'router'}-mikromon.ovpn`,
        content: `${lines.join('\n')}\n`,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to build OpenVPN profile',
      });
    }
  });

  // Sales Reports & Logs (live from generated & used MikroTik RouterOS vouchers + local ledger)
  app.get('/api/router/:sessionId/reports', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const { reports, generatedVouchers } = await fetchLiveReports(s);
      res.json({
        reports,
        generatedVouchers,
        summary: summarizeSalesReports(reports, generatedVouchers),
      });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Reports unavailable' });
    }
  });

  app.get('/api/router/:sessionId/logs', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const rows = await runRouterOSCommand(getConnParams(s), '/log/print');
      const logs: RouterLogEntry[] = rows
        .slice(-60)
        .reverse()
        .map((l, idx) => ({
          id: String(l['.id'] ?? idx),
          time: String(l.time ?? ''),
          topics: String(l.topics ?? ''),
          message: String(l.message ?? ''),
        }));
      res.json({ logs });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch logs' });
    }
  });

  function validateDiagnosticTarget(raw: unknown): string {
    const target = String(raw || '').trim();
    if (!target || target.length > 253) {
      throw new Error('Target IP address or hostname is required.');
    }
    if (/[\s=\\/?#;&|$`'"\r\n\0]/.test(target)) {
      throw new Error('Target contains invalid characters.');
    }
    const lower = target.toLowerCase();
    if (
      lower === '169.254.169.254' ||
      lower.startsWith('169.254.') ||
      lower === 'metadata.google.internal' ||
      lower === 'metadata'
    ) {
      throw new Error('Cloud metadata addresses are not permitted.');
    }
    const isIp = net.isIP(target) !== 0;
    const isHostname =
      /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/.test(
        target
      );
    if (!isIp && !isHostname) {
      throw new Error('Enter a valid IPv4/IPv6 address or hostname.');
    }
    return target;
  }

  function validateDiagnosticInterface(raw: unknown): string {
    const iface = String(raw || '').trim();
    if (!iface || iface.toLowerCase() === 'auto') return '';
    if (!/^[a-zA-Z0-9._-]{1,64}$/.test(iface)) {
      throw new Error('Invalid interface name.');
    }
    return iface;
  }

  function parseRouterOsRttMs(raw: unknown): number | null {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return Math.round(raw * 100) / 100;
    }
    const str = String(raw ?? '').trim().toLowerCase();
    if (!str || str === '*' || str === 'timeout' || str === '--') return null;

    // HH:MM:SS.sss format
    const hms = str.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
    if (hms) {
      const hrs = Number(hms[1] || 0);
      const mins = Number(hms[2] || 0);
      const secs = Number(hms[3] || 0);
      return Math.round(((hrs * 3600 + mins * 60 + secs) * 1000) * 100) / 100;
    }

    // RouterOS compact duration e.g. "12ms", "4ms321us", "350us", "1s20ms"
    let totalMs = 0;
    let matched = false;
    const secMatch = str.match(/(\d+(?:\.\d+)?)s(?![a-z])/);
    if (secMatch) {
      totalMs += Number(secMatch[1]) * 1000;
      matched = true;
    }
    const msMatch = str.match(/(\d+(?:\.\d+)?)ms/);
    if (msMatch) {
      totalMs += Number(msMatch[1]);
      matched = true;
    }
    const usMatch = str.match(/(\d+(?:\.\d+)?)us/);
    if (usMatch) {
      totalMs += Number(usMatch[1]) / 1000;
      matched = true;
    }
    if (matched) {
      return Math.round(totalMs * 100) / 100;
    }

    const numeric = Number(str);
    if (Number.isFinite(numeric)) {
      return Math.round(numeric * 100) / 100;
    }
    return null;
  }

  // Diagnostic Ping (executes /ping on MikroTik RouterOS)
  app.post('/api/router/:sessionId/diagnostics/ping', async (req, res) => {
    const started = Date.now();
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const target = validateDiagnosticTarget(b.target);
      const iface = validateDiagnosticInterface(b.interfaceName);
      const count = Math.min(8, Math.max(1, Math.round(parseNum(b.count, 4))));
      const size = Math.min(1500, Math.max(28, Math.round(parseNum(b.size, 56))));

      const args: Record<string, string> = {
        address: target,
        count: String(count),
        size: String(size),
      };
      if (iface) args.interface = iface;

      const rows = await runRouterOSCommand(
        getConnParams(s),
        '/ping',
        args,
        Math.max(12000, count * 2500)
      );

      const replies: PingReplyRow[] = rows.map((r, idx) => {
        const timeStr = String(r.time ?? r['avg-rtt'] ?? '').trim();
        const rttMs = parseRouterOsRttMs(timeStr);
        const rawStatus = String(r.status ?? '').trim();
        const isTimeout =
          rawStatus.toLowerCase().includes('timeout') || (rttMs === null && !timeStr);
        return {
          seq: parseNum(r.seq, idx),
          host: String(r.host ?? target),
          size: parseNum(r.size, size),
          ttl: r.ttl !== undefined && String(r.ttl).trim() !== '' ? parseNum(r.ttl, 0) : null,
          time: isTimeout ? 'timeout' : timeStr || `${rttMs ?? 0}ms`,
          rttMs: isTimeout ? null : rttMs,
          status: rawStatus || (isTimeout ? 'timeout' : 'reply'),
        };
      });

      const sent = replies.length > 0 ? replies.length : count;
      const validRtts = replies
        .map((r) => r.rttMs)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      const received = validRtts.length;
      const packetLossPct = sent > 0 ? Math.round(((sent - received) / sent) * 100) : 100;
      const minRttMs = validRtts.length > 0 ? Math.min(...validRtts) : null;
      const maxRttMs = validRtts.length > 0 ? Math.max(...validRtts) : null;
      const avgRttMs =
        validRtts.length > 0
          ? Math.round((validRtts.reduce((a, b2) => a + b2, 0) / validRtts.length) * 100) / 100
          : null;

      const result: PingDiagnosticResult = {
        target,
        interfaceName: iface || undefined,
        sent,
        received,
        packetLossPct,
        minRttMs,
        avgRttMs,
        maxRttMs,
        replies,
        durationMs: Date.now() - started,
      };
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ping diagnostic failed';
      const isValidation =
        msg.includes('required') || msg.includes('invalid') || msg.includes('valid') || msg.includes('metadata');
      res.status(isValidation ? 400 : 502).json({ error: msg });
    }
  });

  // Diagnostic Traceroute (executes /tool/traceroute on MikroTik RouterOS)
  app.post('/api/router/:sessionId/diagnostics/traceroute', async (req, res) => {
    const started = Date.now();
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      const target = validateDiagnosticTarget(b.target);
      const iface = validateDiagnosticInterface(b.interfaceName);
      const maxHops = Math.min(20, Math.max(1, Math.round(parseNum(b.maxHops, 15))));
      const count = Math.min(3, Math.max(1, Math.round(parseNum(b.count, 1))));

      const baseArgs: Record<string, string> = {
        address: target,
        count: String(count),
      };
      if (iface) baseArgs.interface = iface;

      let rows: Array<Record<string, unknown>>;
      try {
        rows = await runRouterOSCommand(
          getConnParams(s),
          '/tool/traceroute',
          { ...baseArgs, 'max-hops': String(maxHops) },
          22000
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('max-hops') || msg.toLowerCase().includes('parameter')) {
          rows = await runRouterOSCommand(getConnParams(s), '/tool/traceroute', baseArgs, 22000);
        } else {
          throw err;
        }
      }

      const hopMap = new Map<number, TracerouteHopRow>();
      rows.forEach((r, idx) => {
        const rawHopId = String(r['.id'] ?? '').replace(/^\*/, '');
        const hopNum = parseNum(
          r.hop ?? r.number ?? (rawHopId ? Number.parseInt(rawHopId, 16) + 1 : idx + 1),
          idx + 1
        );
        const hopIndex = hopNum > 0 ? hopNum : idx + 1;
        const rawAddr = String(r.address ?? '').trim();
        const addr = !rawAddr || rawAddr === '0.0.0.0' ? '*' : rawAddr;
        const last = String(r.last ?? '').trim();
        const avg = String(r.avg ?? '').trim();
        const best = String(r.best ?? '').trim();
        const worst = String(r.worst ?? '').trim();
        const lossRaw = String(r.loss ?? '').trim();
        const loss = lossRaw ? (lossRaw.endsWith('%') ? lossRaw : `${lossRaw}%`) : addr === '*' ? '100%' : '0%';
        const avgMs = parseRouterOsRttMs(avg || last);
        const rawStatus = String(r.status ?? '').trim();

        hopMap.set(hopIndex, {
          hop: hopIndex,
          address: addr,
          loss,
          sent: parseNum(r.sent, count),
          last: last || (addr === '*' ? '*' : '--'),
          avg: avg || (addr === '*' ? '*' : '--'),
          best: best || (addr === '*' ? '*' : '--'),
          worst: worst || (addr === '*' ? '*' : '--'),
          avgMs,
          status: rawStatus || (addr === '*' ? 'timeout' : 'ok'),
        });
      });

      const hops = Array.from(hopMap.values())
        .sort((a, b2) => a.hop - b2.hop)
        .slice(0, maxHops);

      const reachedTarget = hops.some(
        (h) =>
          h.address !== '*' &&
          (h.address.toLowerCase() === target.toLowerCase() || h.status.toLowerCase() === 'done')
      );

      const result: TracerouteDiagnosticResult = {
        target,
        interfaceName: iface || undefined,
        reachedTarget,
        hopCount: hops.length,
        hops,
        durationMs: Date.now() - started,
      };
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Traceroute diagnostic failed';
      const isValidation =
        msg.includes('required') || msg.includes('invalid') || msg.includes('valid') || msg.includes('metadata');
      res.status(isValidation ? 400 : 502).json({ error: msg });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`MikroMon v3 server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
