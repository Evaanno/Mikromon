import fs from 'node:fs';
import path from 'node:path';
import type {
  GeneratedVoucherEntry,
  RouterSession,
  SalesReportEntry,
} from '../src/types/mikrotik.ts';

export interface StoredSession extends RouterSession {
  password: string;
}

export interface StoredAdminAccount {
  username: string;
  passwordHash: string;
  salt: string;
  displayName?: string;
  email?: string;
  roleTitle?: string;
  tokenVersion?: number;
  createdAt: string;
  updatedAt?: string;
}

export interface SupersededEnvPasscode {
  salt: string;
  hash: string;
  rotatedAt: string;
}

interface PersistedStore {
  adminAccount?: StoredAdminAccount;
  accounts: StoredAdminAccount[];
  supersededEnvPasscode?: SupersededEnvPasscode;
  sessions: StoredSession[];
  reportsBySession: Record<string, SalesReportEntry[]>;
  generatedBySession: Record<string, GeneratedVoucherEntry[]>;
  voucherDatesBySession?: Record<string, Record<string, string>>;
}

const DATA_DIR = process.env.MIKROMON_DATA_DIR
  ? path.resolve(process.env.MIKROMON_DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'mikromon-store.json');

function isValidAccount(raw: unknown): raw is StoredAdminAccount {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Partial<StoredAdminAccount>;
  return (
    typeof r.username === 'string' &&
    r.username.length > 0 &&
    typeof r.passwordHash === 'string' &&
    typeof r.salt === 'string'
  );
}

function ensureStoreLoaded(): PersistedStore {
  try {
    if (!fs.existsSync(STORE_PATH)) {
      return { accounts: [], sessions: [], reportsBySession: {}, generatedBySession: {} };
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    if (!raw.trim()) {
      return { accounts: [], sessions: [], reportsBySession: {}, generatedBySession: {} };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedStore>;
    const validSessions = Array.isArray(parsed.sessions)
      ? parsed.sessions.filter(
          (s): s is StoredSession =>
            Boolean(s) &&
            typeof s.id === 'string' &&
            typeof s.sessionName === 'string' &&
            (s.mode === 'api' || s.mode === 'rest')
        )
      : [];
    const reportsBySession =
      parsed.reportsBySession && typeof parsed.reportsBySession === 'object'
        ? parsed.reportsBySession
        : {};
    const generatedBySession =
      parsed.generatedBySession && typeof parsed.generatedBySession === 'object'
        ? parsed.generatedBySession
        : {};
    const adminAccount = isValidAccount(parsed.adminAccount) ? parsed.adminAccount : undefined;
    const rawAccounts = Array.isArray(parsed.accounts) ? parsed.accounts.filter(isValidAccount) : [];
    const accounts: StoredAdminAccount[] = [...rawAccounts];
    if (
      adminAccount &&
      !accounts.some((a) => a.username.toLowerCase() === adminAccount.username.toLowerCase())
    ) {
      accounts.unshift(adminAccount);
    }

    const supersededEnvPasscode =
      parsed.supersededEnvPasscode &&
      typeof parsed.supersededEnvPasscode.salt === 'string' &&
      typeof parsed.supersededEnvPasscode.hash === 'string'
        ? parsed.supersededEnvPasscode
        : undefined;

    const voucherDatesBySession =
      parsed.voucherDatesBySession && typeof parsed.voucherDatesBySession === 'object'
        ? parsed.voucherDatesBySession
        : {};

    return {
      adminAccount: adminAccount || accounts[0],
      accounts,
      supersededEnvPasscode,
      sessions: validSessions,
      reportsBySession,
      generatedBySession,
      voucherDatesBySession,
    };
  } catch {
    return {
      accounts: [],
      sessions: [],
      reportsBySession: {},
      generatedBySession: {},
      voucherDatesBySession: {},
    };
  }
}

function writeStore(store: PersistedStore): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

const state: PersistedStore = ensureStoreLoaded();

export function getStoredAdmin(): StoredAdminAccount | null {
  return state.accounts[0] ?? state.adminAccount ?? null;
}

export function listStoredAccounts(): StoredAdminAccount[] {
  return state.accounts;
}

export function findStoredAccount(username: string): StoredAdminAccount | null {
  const clean = username.trim().toLowerCase();
  if (!clean) return null;
  return state.accounts.find((a) => a.username.toLowerCase() === clean) ?? null;
}

export function claimStoredAdminOnce(account: StoredAdminAccount): StoredAdminAccount {
  if (state.accounts.length > 0 || state.adminAccount) {
    throw new Error('Admin account has already been configured.');
  }
  state.adminAccount = account;
  state.accounts.push(account);
  writeStore(state);
  return account;
}

export function addStoredAccount(account: StoredAdminAccount): StoredAdminAccount {
  if (findStoredAccount(account.username)) {
    throw new Error('An account with this username already exists.');
  }
  if (!state.adminAccount && state.accounts.length === 0) {
    state.adminAccount = account;
  }
  state.accounts.push(account);
  writeStore(state);
  return account;
}

export function updateStoredAccount(
  username: string,
  updater: (account: StoredAdminAccount) => void
): StoredAdminAccount {
  const found = findStoredAccount(username);
  if (!found) {
    throw new Error('Account not found.');
  }
  updater(found);
  if (state.accounts[0] === found) {
    state.adminAccount = found;
  }
  writeStore(state);
  return found;
}

export function updateStoredAdmin(updater: (account: StoredAdminAccount) => void): StoredAdminAccount {
  const primary = getStoredAdmin();
  if (!primary) {
    throw new Error('Admin account is not configured yet.');
  }
  return updateStoredAccount(primary.username, updater);
}

export function getSupersededEnvPasscode(): SupersededEnvPasscode | null {
  return state.supersededEnvPasscode ?? null;
}

export function setSupersededEnvPasscode(entry: SupersededEnvPasscode): void {
  state.supersededEnvPasscode = entry;
  writeStore(state);
}

export function listStoredSessions(): StoredSession[] {
  return state.sessions;
}

export function getStoredSession(id: string): StoredSession {
  const found = state.sessions.find((s) => s.id === id);
  if (!found) {
    throw new Error(`Router session "${id}" not found.`);
  }
  return found;
}

export function addStoredSession(session: StoredSession): StoredSession {
  state.sessions.push(session);
  writeStore(state);
  return session;
}

export function updateStoredSession(id: string, updater: (s: StoredSession) => void): StoredSession {
  const session = getStoredSession(id);
  updater(session);
  writeStore(state);
  return session;
}

export function deleteStoredSession(id: string): boolean {
  const idx = state.sessions.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  state.sessions.splice(idx, 1);
  delete state.reportsBySession[id];
  delete state.generatedBySession[id];
  if (state.voucherDatesBySession) {
    delete state.voucherDatesBySession[id];
  }
  writeStore(state);
  return true;
}

export function getVoucherCreatedDates(sessionId: string): Record<string, string> {
  return state.voucherDatesBySession?.[sessionId] || {};
}

export function recordVoucherCreatedDates(
  sessionId: string,
  entries: Array<{ username: string; date: string }>,
  overwrite = false
): void {
  if (entries.length === 0) return;
  if (!state.voucherDatesBySession) {
    state.voucherDatesBySession = {};
  }
  const map = state.voucherDatesBySession[sessionId] || {};
  let changed = false;
  for (const { username, date } of entries) {
    const key = username.trim().toLowerCase();
    if (!key || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (overwrite || !map[key]) {
      if (map[key] !== date) {
        map[key] = date;
        changed = true;
      }
    }
  }
  if (!changed) return;
  state.voucherDatesBySession[sessionId] = map;
  writeStore(state);
}

function deduplicateReportsByFirstActivation(entries: SalesReportEntry[]): SalesReportEntry[] {
  const byUser = new Map<string, SalesReportEntry>();
  // Sort oldest -> newest first so the earliest (first) activation date wins
  const chronological = [...entries].sort((a, b) =>
    `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)
  );
  for (const r of chronological) {
    const key = r.username.toLowerCase();
    if (!key) continue;
    if (!byUser.has(key)) {
      byUser.set(key, r);
    }
  }
  return Array.from(byUser.values()).sort((a, b) =>
    `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)
  );
}

export function getSessionReports(sessionId: string): SalesReportEntry[] {
  return deduplicateReportsByFirstActivation(state.reportsBySession[sessionId] || []);
}

export function appendSessionReports(sessionId: string, entries: SalesReportEntry[]): void {
  if (entries.length === 0) return;
  const current = state.reportsBySession[sessionId] || [];
  state.reportsBySession[sessionId] = deduplicateReportsByFirstActivation([
    ...current,
    ...entries,
  ]).slice(0, 3000);
  writeStore(state);
}

export function upsertUsedVoucherReports(sessionId: string, entries: SalesReportEntry[]): void {
  if (entries.length === 0) return;
  const current = deduplicateReportsByFirstActivation(state.reportsBySession[sessionId] || []);
  const byUser = new Map<string, SalesReportEntry>();

  for (const r of current) {
    byUser.set(r.username.toLowerCase(), r);
  }

  let changed = current.length !== (state.reportsBySession[sessionId] || []).length;
  for (const entry of entries) {
    const key = entry.username.toLowerCase();
    if (!key) continue;
    const existing = byUser.get(key);
    if (!existing) {
      // Newly activated voucher: record first-activation income date & time
      byUser.set(key, { ...entry, source: entry.source || 'used-voucher' });
      changed = true;
    } else if (
      (existing.sellingPrice <= 0 && entry.sellingPrice > 0) ||
      (existing.price <= 0 && entry.price > 0) ||
      (!existing.profile && entry.profile)
    ) {
      // Backfill missing pricing/profile metadata without changing original first-activation date/time
      byUser.set(key, {
        ...existing,
        profile: existing.profile || entry.profile,
        price: existing.price > 0 ? existing.price : entry.price,
        sellingPrice: existing.sellingPrice > 0 ? existing.sellingPrice : entry.sellingPrice,
      });
      changed = true;
    }
  }

  if (!changed) return;
  state.reportsBySession[sessionId] = Array.from(byUser.values())
    .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`))
    .slice(0, 3000);
  writeStore(state);
}

export function getGeneratedVouchers(sessionId: string): GeneratedVoucherEntry[] {
  return state.generatedBySession[sessionId] || [];
}

export function upsertGeneratedVouchers(
  sessionId: string,
  entries: GeneratedVoucherEntry[]
): void {
  if (entries.length === 0) return;
  const current = state.generatedBySession[sessionId] || [];
  const byUser = new Map<string, GeneratedVoucherEntry>();

  for (const g of current) {
    byUser.set(g.username.toLowerCase(), g);
  }

  let changed = false;
  for (const entry of entries) {
    const key = entry.username.toLowerCase();
    const existing = byUser.get(key);
    if (!existing) {
      byUser.set(key, entry);
      changed = true;
    } else if (
      (entry.sellingPrice > 0 && existing.sellingPrice !== entry.sellingPrice) ||
      (entry.price > 0 && existing.price !== entry.price)
    ) {
      byUser.set(key, {
        ...existing,
        profile: entry.profile || existing.profile,
        price: entry.price > 0 ? entry.price : existing.price,
        sellingPrice: entry.sellingPrice > 0 ? entry.sellingPrice : existing.sellingPrice,
      });
      changed = true;
    }
  }

  if (!changed) return;
  state.generatedBySession[sessionId] = Array.from(byUser.values())
    .sort((a, b) =>
      `${b.generatedDate} ${b.generatedTime}`.localeCompare(`${a.generatedDate} ${a.generatedTime}`)
    )
    .slice(0, 5000);
  writeStore(state);
}

export function removeUnusedGeneratedVouchers(sessionId: string, usernames: string[]): void {
  if (usernames.length === 0) return;
  const targets = new Set(usernames.map((u) => u.trim().toLowerCase()).filter(Boolean));
  if (targets.size === 0) return;

  // Never purge vouchers that have already been activated and recorded as income
  const usedUsers = new Set(
    (state.reportsBySession[sessionId] || []).map((r) => r.username.trim().toLowerCase())
  );

  let changed = false;
  const currentGen = state.generatedBySession[sessionId] || [];
  const filteredGen = currentGen.filter((g) => {
    const key = g.username.trim().toLowerCase();
    if (targets.has(key) && !usedUsers.has(key)) {
      changed = true;
      return false;
    }
    return true;
  });

  if (filteredGen.length !== currentGen.length) {
    state.generatedBySession[sessionId] = filteredGen;
  }

  const dateMap = state.voucherDatesBySession?.[sessionId];
  if (dateMap) {
    for (const key of targets) {
      if (!usedUsers.has(key) && key in dateMap) {
        delete dateMap[key];
        changed = true;
      }
    }
  }

  if (changed) {
    writeStore(state);
  }
}
