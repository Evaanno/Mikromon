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
  DhcpLease,
  GenerateUsersPayload,
  GeneratedVoucherEntry,
  HotspotCookie,
  HotspotProfile,
  HotspotServerProfile,
  HotspotUser,
  IpBinding,
  IpBindingType,
  IpPool,
  PingDiagnosticResult,
  PingReplyRow,
  PppoeActiveSession,
  PppoeProfile,
  PppoeSecret,
  PppoeServer,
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

function mapRouterOSInterfaces(rows: Array<Record<string, unknown>>): RouterInterface[] {
  return rows.map((r, idx) => ({
    id: String(r['.id'] ?? r.id ?? `*i${idx}`),
    name: String(r.name ?? `ether${idx + 1}`),
    type: String(r.type ?? 'ether'),
    macAddress: String(r['mac-address'] ?? r.macAddress ?? ''),
    running: parseBool(r.running),
    disabled: parseBool(r.disabled),
    comment: String(r.comment ?? ''),
    rxByte: parseNum(r['rx-byte']),
    txByte: parseNum(r['tx-byte']),
    rxPacket: parseNum(r['rx-packet']),
    txPacket: parseNum(r['tx-packet']),
    rxBitsPerSecond: parseNum(r['rx-bits-per-second']),
    txBitsPerSecond: parseNum(r['tx-bits-per-second']),
    linkDowns: parseNum(r['link-downs']),
  }));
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
  s: StoredSession
): Promise<{ reports: SalesReportEntry[]; generatedVouchers: GeneratedVoucherEntry[] }> {
  const localReports = getSessionReports(s.id);
  const localGenerated = getGeneratedVouchers(s.id);
  const now = new Date();
  const fallbackDate = formatLocalDate(now);
  const fallbackTime = formatLocalTime(now);

  try {
    const params = getConnParams(s);
    const [scriptSettled, userSettled, profileSettled, activeSettled, schedSettled] =
      await runRouterOSBatch(params, [
        { path: '/system/script/print' },
        { path: '/ip/hotspot/user/print' },
        { path: '/ip/hotspot/user/profile/print' },
        { path: '/ip/hotspot/active/print' },
        { path: '/system/scheduler/print' },
      ]);

    const scriptRows = scriptSettled.status === 'fulfilled' ? scriptSettled.value : [];
    const userRows = userSettled.status === 'fulfilled' ? userSettled.value : [];
    const profileRows = profileSettled.status === 'fulfilled' ? profileSettled.value : [];
    const activeRows = activeSettled.status === 'fulfilled' ? activeSettled.value : [];
    const schedRows = schedSettled.status === 'fulfilled' ? schedSettled.value : [];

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
      ]);

      if (resSettled.status === 'rejected') {
        throw resSettled.reason;
      }

      const resRows = resSettled.value;
      const healthRows = healthSettled.status === 'fulfilled' ? healthSettled.value : [];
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

      const { reports, generatedVouchers } = await fetchLiveReports(s);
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
      try {
        monitorRows = await runRouterOSCommand(params, '/interface/monitor-traffic', {
          interface: targetList.join(','),
          once: '',
        });
      } catch {
        // Legacy RouterOS v5/early v6 only accepts a single interface per monitor-traffic call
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

  app.get('/api/router/:sessionId/queues', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const rows = await runRouterOSCommand(getConnParams(s), '/queue/simple/print');
      const queues: SimpleQueue[] = rows.map((r, idx) => ({
        id: String(r['.id'] ?? idx),
        name: String(r.name ?? ''),
        target: String(r.target ?? ''),
        maxLimit: String(r['max-limit'] ?? '0/0'),
        burstLimit: String(r['burst-limit'] ?? '0/0'),
        rate: String(r.rate ?? '0/0'),
        bytes: String(r.bytes ?? '0/0'),
        packets: String(r.packets ?? '0/0'),
        disabled: parseBool(r.disabled),
        comment: String(r.comment ?? ''),
      }));
      res.json({ queues });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to list queues' });
    }
  });

  app.post('/api/router/:sessionId/queues', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const b = req.body || {};
      if (!String(b.name || '').trim()) {
        res.status(400).json({ error: 'Queue name is required.' });
        return;
      }
      const args: Record<string, string> = {
        name: String(b.name).trim(),
        target: String(b.target || '0.0.0.0/0').trim(),
        'max-limit': String(b.maxLimit || '10M/10M').trim(),
      };
      if (b.burstLimit) args['burst-limit'] = String(b.burstLimit).trim();
      if (b.comment) args.comment = String(b.comment).trim();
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
      if (typeof b.name === 'string') args.name = b.name.trim();
      if (typeof b.target === 'string') args.target = b.target.trim();
      if (typeof b.maxLimit === 'string') args['max-limit'] = b.maxLimit.trim();
      if (typeof b.burstLimit === 'string') args['burst-limit'] = b.burstLimit.trim();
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
      const rows = await runRouterOSCommand(getConnParams(s), '/ip/hotspot/active/print');
      const nowMs = Date.now();
      const active: ActiveSession[] = rows.map((r, idx) => {
        const uptime = String(r.uptime ?? '0s');
        const sessionTimeLeft = String(r['session-time-left'] ?? 'unlimited');
        const upSecs = parseDurationSeconds(uptime);
        const leftSecs = parseDurationSeconds(sessionTimeLeft);
        return {
          id: String(r['.id'] ?? idx),
          server: String(r.server ?? 'hotspot1'),
          user: String(r.user ?? ''),
          address: String(r.address ?? ''),
          macAddress: String(r['mac-address'] ?? ''),
          uptime,
          sessionTimeLeft,
          idleTime: String(r['idle-time'] ?? '0s'),
          bytesIn: parseNum(r['bytes-in']),
          bytesOut: parseNum(r['bytes-out']),
          rxRate: 0,
          txRate: 0,
          loginBy: String(r['login-by'] ?? 'http-chap'),
          profile: String(r.profile ?? ''),
          startedAt: formatDateTime(nowMs - upSecs * 1000),
          expiresAt: leftSecs > 0 ? formatDateTime(nowMs + leftSecs * 1000) : undefined,
        };
      });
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

  // IP Pools (/ip/pool)
  app.get('/api/router/:sessionId/ip-pools', async (req, res) => {
    try {
      const s = getStoredSession(req.params.sessionId);
      const rows = await runRouterOSCommand(getConnParams(s), '/ip/pool/print');
      const pools: IpPool[] = rows.map((r, idx) => ({
        id: String(r['.id'] ?? idx),
        name: String(r.name ?? ''),
        ranges: String(r.ranges ?? ''),
      }));
      res.json({ pools });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load IP pools' });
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
      const [activeSettled, ifaceSettled] = await runRouterOSBatch(params, [
        { path: '/ppp/active/print' },
        { path: '/interface/print' },
      ]);
      if (activeSettled.status === 'rejected') {
        throw activeSettled.reason;
      }
      const activeRows = activeSettled.value;
      const ifaceRows = ifaceSettled.status === 'fulfilled' ? ifaceSettled.value : [];
      const ifaceMap = new Map<string, Record<string, unknown>>();
      for (const ir of ifaceRows) {
        const ifaceName = String(ir.name ?? '');
        if (ifaceName) ifaceMap.set(ifaceName, ir);
      }

      const active: PppoeActiveSession[] = activeRows.map((r, idx) => {
        const name = String(r.name ?? '');
        const dynIface =
          ifaceMap.get(`<pppoe-${name}>`) ||
          ifaceMap.get(`pppoe-${name}`) ||
          ifaceMap.get(`<${name}>`);

        return {
          id: String(r['.id'] ?? idx),
          name,
          service: String(r.service ?? 'pppoe'),
          callerId: String(r['caller-id'] ?? ''),
          address: String(r.address ?? ''),
          uptime: String(r.uptime ?? '0s'),
          encoding: String(r.encoding ?? ''),
          sessionId: String(r['session-id'] ?? ''),
          limitBytesIn: parseNum(r['limit-bytes-in']),
          limitBytesOut: parseNum(r['limit-bytes-out']),
          rxByte: parseNum(dynIface?.['rx-byte']),
          txByte: parseNum(dynIface?.['tx-byte']),
          rxBitsPerSecond: parseNum(dynIface?.['rx-bits-per-second']),
          txBitsPerSecond: parseNum(dynIface?.['tx-bits-per-second']),
          radius: parseBool(r.radius),
          comment: String(r.comment ?? ''),
        };
      });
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
