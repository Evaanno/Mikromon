import type {
  ExpiredMode,
  GenerateUsersPayload,
  HotspotUser,
  VoucherCharset,
} from '../src/types/mikrotik.ts';

const CHARSETS: Record<VoucherCharset, string> = {
  abcd: 'abcdefghijkmnpqrstuvwxyz',
  ABCD: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  aBcD: 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ',
  '1234': '0123456789',
  a1b2: 'abcdefghjkmnpqrstuvwxyz23456789',
  A1B2: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
};

export function randomCode(length: number, charset: VoucherCharset): string {
  const chars = CHARSETS[charset] || CHARSETS.a1b2;
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

export function parseDurationSeconds(dur?: string): number {
  if (!dur) return 0;
  const trimmed = dur.trim().toLowerCase();
  if (!trimmed || trimmed === 'unlimited' || trimmed === 'none') return 0;

  let total = 0;
  const unitRegex = /(\d+)\s*(w|d|h|m|s)/g;
  let matched = false;
  let match: RegExpExecArray | null;
  while ((match = unitRegex.exec(trimmed)) !== null) {
    matched = true;
    const val = Number(match[1]);
    const unit = match[2];
    if (unit === 'w') total += val * 7 * 86400;
    else if (unit === 'd') total += val * 86400;
    else if (unit === 'h') total += val * 3600;
    else if (unit === 'm') total += val * 60;
    else if (unit === 's') total += val;
  }

  const hmsMatch = trimmed.match(/(\d+):(\d{2}):(\d{2})/);
  if (hmsMatch) {
    matched = true;
    total += Number(hmsMatch[1]) * 3600 + Number(hmsMatch[2]) * 60 + Number(hmsMatch[3]);
  }

  return matched ? total : 0;
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

export function normalizeRouterOsDateTime(raw?: string): { date: string; time: string } {
  const input = (raw || '').trim();
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const fallbackDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (!input) {
    return { date: fallbackDate, time: '00:00:00' };
  }

  // Modern RouterOS >= 7.10: "2026-12-14 10:25:30" or "2026-12-14"
  const isoMatch = input.match(/^(\d{4}-\d{2}-\d{2})(?:[\sT]+(\d{2}:\d{2}:\d{2}))?/);
  if (isoMatch) {
    return {
      date: isoMatch[1],
      time: isoMatch[2] || '00:00:00',
    };
  }

  // Legacy RouterOS v5/v6/v7.0-7.9: "dec/14/2026 10:25:30" or "dec/14/2026"
  const legacyMatch = input.match(/^([a-z]{3})\/(\d{1,2})\/(\d{4})(?:\s+(\d{2}:\d{2}:\d{2}))?/i);
  if (legacyMatch) {
    const mon = MONTH_MAP[legacyMatch[1].toLowerCase()] || '01';
    const day = legacyMatch[2].padStart(2, '0');
    const year = legacyMatch[3];
    return {
      date: `${year}-${mon}-${day}`,
      time: legacyMatch[4] || '00:00:00',
    };
  }

  const timeOnly = input.match(/(\d{2}:\d{2}:\d{2})/);
  return {
    date: fallbackDate,
    time: timeOnly ? timeOnly[1] : '00:00:00',
  };
}

export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function computeExpiryDateTime(startMs: number, validity?: string): string | undefined {
  const secs = parseDurationSeconds(validity);
  if (secs <= 0) return undefined;
  return formatDateTime(startMs + secs * 1000);
}

export function buildMikhmonOnLoginScript(profile: {
  name: string;
  validity: string;
  price: number;
  sellingPrice: number;
  expiredMode: ExpiredMode;
  lockUser: boolean;
  lockServer: boolean;
}): string {
  const modeMap: Record<ExpiredMode, string> = {
    rem: 'Remove',
    ntf: 'Notice',
    remc: 'Remove & Record',
    ntfc: 'Notice & Record',
  };
  const lockCmd = profile.lockUser
    ? ':local mac $"mac-address"; /ip hotspot user set mac-address=$mac [find where name=$user]; '
    : '';
  const serverCmd = profile.lockServer
    ? '/ip hotspot user set server=$interface [find where name=$user]; '
    : '';
  const recordCmd =
    profile.expiredMode === 'remc' || profile.expiredMode === 'ntfc'
      ? `:local price "${profile.sellingPrice}"; /system script add name=("mikhmon-" . $user . "-" . $date) source=$price comment="mikhmon"; `
      : '';
  const expireAction =
    profile.expiredMode === 'rem' || profile.expiredMode === 'remc'
      ? '/ip hotspot user remove [find where name=$user];'
      : '/ip hotspot user set comment="EXPIRED" [find where name=$user];';

  return (
    `:put (",${modeMap[profile.expiredMode]},${profile.price},${profile.validity},${profile.sellingPrice},"); ` +
    `:local date [/system clock get date]; :local time [/system clock get time]; ` +
    `${lockCmd}${serverCmd}${recordCmd}` +
    `:if ([/system scheduler find name=$user]="") do={ ` +
    `/system scheduler add name=$user interval=${profile.validity || '1d'} on-event="${expireAction} /system scheduler remove [find name=$user]" ` +
    `comment=("Mikhmon-${profile.name}") }`
  );
}

export function buildBatchVoucherUsers(
  payload: GenerateUsersPayload,
  existingNames: Set<string>,
  defaultValidity = '1d'
): HotspotUser[] {
  const qty = Math.min(500, Math.max(1, Number(payload.qty) || 1));
  const len = Math.min(12, Math.max(3, Number(payload.nameLength) || 6));
  const limitBytes = payload.dataLimitMb > 0 ? payload.dataLimitMb * 1024 * 1024 : 0;
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const batchComment =
    payload.comment?.trim() || `vc-${today.slice(5, 10)}-${randomCode(3, '1234')}`;

  const created: HotspotUser[] = [];
  let attempts = 0;

  while (created.length < qty && attempts < qty * 12) {
    attempts++;
    const code = `${payload.prefix || ''}${randomCode(len, payload.charset)}`;
    if (existingNames.has(code)) continue;
    existingNames.add(code);

    const password =
      payload.userMode === 'vc' ? code : randomCode(Math.max(4, len), payload.charset);

    created.push({
      id: `*u${Date.now().toString(36)}${attempts}`,
      server: payload.server || 'all',
      name: code,
      password,
      profile: payload.profile || 'default',
      macAddress: '',
      uptime: '00:00:00',
      limitUptime: payload.timeLimit?.trim() || defaultValidity,
      limitBytesTotal: limitBytes,
      bytesIn: 0,
      bytesOut: 0,
      comment: batchComment,
      disabled: false,
      createdAt: today,
    });
  }

  return created;
}
