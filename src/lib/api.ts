import type {
  ActiveSession,
  ArpEntry,
  AuthStatus,
  AuthUser,
  CableTestResult,
  DhcpLease,
  FullQueuesPayload,
  GenerateUsersPayload,
  GeneratedVoucherEntry,
  HotspotCookie,
  HotspotProfile,
  HotspotServerProfile,
  HotspotUser,
  IpBinding,
  IpPool,
  IpPoolTrackerData,
  OvpnActiveSession,
  OvpnClientInterface,
  OvpnOverviewData,
  OvpnServerBinding,
  OvpnServerConfig,
  PingDiagnosticResult,
  PppoeActiveSession,
  PppoeProfile,
  PppoeSecret,
  PppoeServer,
  QueueTreeEntry,
  QueueTypeEntry,
  RouterCertificate,
  RouterInterface,
  RouterLogEntry,
  RouterOverview,
  RouterSession,
  SalesReportEntry,
  SalesReportSummary,
  SimpleQueue,
  SystemResource,
  TracerouteDiagnosticResult,
  TrafficSample,
  WanCandidate,
} from '../types/mikrotik';

let memoryAuthToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

export function onUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function requestJson<T>(
  url: string,
  options?: RequestInit,
  timeoutMs = 15000
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options?.headers as Record<string, string>) || {}),
  };
  if (memoryAuthToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${memoryAuthToken}`;
  }

  const controller = new AbortController();
  const externalSignal = options?.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError' && !externalSignal?.aborted) {
      throw new Error('Router request timed out. Check router connectivity and try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (!res.ok) {
        throw new Error(`Request failed (${res.status})`);
      }
      throw new Error('Invalid JSON response from server.');
    }
  }
  if (!res.ok) {
    if (
      res.status === 401 &&
      !url.startsWith('/api/auth/login') &&
      !url.startsWith('/api/auth/setup') &&
      !url.startsWith('/api/auth/signup')
    ) {
      memoryAuthToken = null;
      unauthorizedHandler?.();
    }
    throw new Error(
      typeof data.error === 'string' && data.error ? data.error : `Request failed (${res.status})`
    );
  }
  return data as T;
}

export const authApi = {
  status: () => requestJson<AuthStatus>('/api/auth/status'),
  setup: (payload: {
    username: string;
    displayName?: string;
    email?: string;
    password: string;
    confirmPassword: string;
  }) =>
    requestJson<{ token: string; user: AuthUser }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  signup: (payload: {
    username: string;
    displayName?: string;
    email?: string;
    password: string;
    confirmPassword: string;
  }) =>
    requestJson<{ token: string; user: AuthUser }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { username: string; password: string }) =>
    requestJson<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  me: () => requestJson<{ user: AuthUser }>('/api/auth/me'),
  updateProfile: (payload: {
    username?: string;
    displayName?: string;
    email?: string;
    roleTitle?: string;
    currentPassword?: string;
    newPassword?: string;
    confirmNewPassword?: string;
  }) =>
    requestJson<{ user: AuthUser; token?: string }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  logout: () =>
    requestJson<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
    }),
};

export const mikrotikApi = {
  listSessions: () => requestJson<{ sessions: RouterSession[] }>('/api/sessions'),

  createSession: (payload: Partial<RouterSession>) =>
    requestJson<{ session: RouterSession }>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSession: (id: string, payload: Partial<RouterSession>) =>
    requestJson<{ session: RouterSession }>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteSession: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getSessionPassword: (id: string) =>
    requestJson<{ password: string }>(
      `/api/sessions/${encodeURIComponent(id)}/password`
    ),

  testSession: (id: string) =>
    requestJson<{
      connected: boolean;
      mode: string;
      identity: string;
      boardName: string;
      version: string;
      detectedDnsName?: string;
      detectedWanInterface?: string;
      wanMethod?: string;
      wanCandidates?: WanCandidate[];
      serverProfiles?: HotspotServerProfile[];
      message: string;
    }>(`/api/sessions/${encodeURIComponent(id)}/test`, { method: 'POST' }),

  detectHotspotConfig: (payload: {
    sessionId?: string;
    mode?: 'api' | 'rest';
    host?: string;
    port?: number;
    username?: string;
    password?: string;
    useTls?: boolean;
  }) =>
    requestJson<{
      identity: string;
      detectedDnsName: string;
      detectedWanInterface?: string;
      wanMethod?: string;
      wanCandidates?: WanCandidate[];
      serverProfiles: HotspotServerProfile[];
    }>('/api/sessions/detect-hotspot', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  detectWanInterface: (payload: {
    sessionId?: string;
    mode?: 'api' | 'rest';
    host?: string;
    port?: number;
    username?: string;
    password?: string;
    useTls?: boolean;
  }) =>
    requestJson<{
      detectedWanInterface: string;
      wanMethod: string;
      wanCandidates: WanCandidate[];
      interfaces: RouterInterface[];
    }>('/api/sessions/detect-wan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getOverview: (sessionId: string) =>
    requestJson<RouterOverview>(`/api/router/${encodeURIComponent(sessionId)}/overview`),

  getTrafficSample: (sessionId: string, iface: string, includeResource = false) =>
    requestJson<{
      sample: TrafficSample;
      interfaces?: RouterInterface[];
      resource?: SystemResource;
      sampledAt?: string;
    }>(
      `/api/router/${encodeURIComponent(sessionId)}/traffic?iface=${encodeURIComponent(iface)}${
        includeResource ? '&includeResource=1' : ''
      }`
    ),

  getSystemResources: (sessionId: string) =>
    requestJson<{ resource: SystemResource; sampledAt: string }>(
      `/api/router/${encodeURIComponent(sessionId)}/resources`
    ),

  getInterfaces: (sessionId: string) =>
    requestJson<{ interfaces: RouterInterface[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/interfaces`
    ),

  getInterfacesLinkStatus: (sessionId: string) =>
    requestJson<{ interfaces: RouterInterface[]; checkedAt: string }>(
      `/api/router/${encodeURIComponent(sessionId)}/interfaces/link-status`
    ),

  runCableTest: (sessionId: string, interfaceName: string) =>
    requestJson<CableTestResult>(
      `/api/router/${encodeURIComponent(sessionId)}/interfaces/cable-test`,
      { method: 'POST', body: JSON.stringify({ interfaceName }) },
      25000
    ),

  updateInterface: (
    sessionId: string,
    id: string,
    payload: { name?: string; comment?: string; disabled?: boolean }
  ) =>
    requestJson<{ interface?: RouterInterface; ok?: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/interfaces/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  getQueues: (sessionId: string) =>
    requestJson<{ queues: SimpleQueue[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/queues`
    ),

  getFullQueues: (sessionId: string) =>
    requestJson<FullQueuesPayload>(
      `/api/router/${encodeURIComponent(sessionId)}/queues/full`
    ),

  createQueue: (sessionId: string, payload: Partial<SimpleQueue>) =>
    requestJson<{ queue?: SimpleQueue; ok?: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/queues`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateQueue: (sessionId: string, id: string, payload: Partial<SimpleQueue>) =>
    requestJson<{ queue?: SimpleQueue; ok?: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/queues/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  deleteQueue: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/queues/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  moveSimpleQueue: (sessionId: string, id: string, destination: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/queues/${encodeURIComponent(id)}/move`,
      { method: 'POST', body: JSON.stringify({ destination }) }
    ),

  resetSimpleQueueCounters: (sessionId: string, id?: string) =>
    requestJson<{ ok: boolean }>(
      id
        ? `/api/router/${encodeURIComponent(sessionId)}/queues/${encodeURIComponent(id)}/reset-counters`
        : `/api/router/${encodeURIComponent(sessionId)}/queues/reset-all-counters`,
      { method: 'POST' }
    ),

  createQueueTree: (sessionId: string, payload: Partial<QueueTreeEntry>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/queue-trees`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateQueueTree: (sessionId: string, id: string, payload: Partial<QueueTreeEntry>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/queue-trees/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  deleteQueueTree: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/queue-trees/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  resetQueueTreeCounters: (sessionId: string, id?: string) =>
    requestJson<{ ok: boolean }>(
      id
        ? `/api/router/${encodeURIComponent(sessionId)}/queue-trees/${encodeURIComponent(id)}/reset-counters`
        : `/api/router/${encodeURIComponent(sessionId)}/queue-trees/reset-all-counters`,
      { method: 'POST' }
    ),

  createQueueType: (sessionId: string, payload: Partial<QueueTypeEntry>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/queue-types`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateQueueType: (sessionId: string, id: string, payload: Partial<QueueTypeEntry>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/queue-types/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  deleteQueueType: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/queue-types/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  getProfiles: (sessionId: string) =>
    requestJson<{ profiles: HotspotProfile[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/profiles`
    ),

  createProfile: (sessionId: string, payload: Partial<HotspotProfile>) =>
    requestJson<{ profile?: HotspotProfile; ok?: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/profiles`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateProfile: (sessionId: string, id: string, payload: Partial<HotspotProfile>) =>
    requestJson<{ profile?: HotspotProfile; ok?: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/profiles/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  deleteProfile: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/profiles/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  getUsers: (sessionId: string) =>
    requestJson<{ users: HotspotUser[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/users`
    ),

  addUser: (sessionId: string, payload: Partial<HotspotUser>) =>
    requestJson<{ user?: HotspotUser; ok?: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/users`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  generateUsers: (sessionId: string, payload: GenerateUsersPayload) =>
    requestJson<{ users: HotspotUser[]; count: number }>(
      `/api/router/${encodeURIComponent(sessionId)}/users/generate`,
      { method: 'POST', body: JSON.stringify(payload) },
      45000
    ),

  updateUser: (
    sessionId: string,
    id: string,
    payload: Partial<HotspotUser> & { resetCounters?: boolean }
  ) =>
    requestJson<{ user?: HotspotUser; ok?: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/users/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  deleteUser: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/users/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  bulkDeleteUsers: (sessionId: string, ids: string[]) =>
    requestJson<{ deleted: number }>(
      `/api/router/${encodeURIComponent(sessionId)}/users/bulk-delete`,
      { method: 'POST', body: JSON.stringify({ ids }) },
      45000
    ),

  getActiveSessions: (sessionId: string) =>
    requestJson<{ active: ActiveSession[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/active`
    ),

  kickActiveSession: (sessionId: string, activeId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/active/${encodeURIComponent(activeId)}`,
      { method: 'DELETE' }
    ),

  getIpBindings: (sessionId: string) =>
    requestJson<{ bindings: IpBinding[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/ip-bindings`
    ),

  createIpBinding: (sessionId: string, payload: Partial<IpBinding>) =>
    requestJson<{ binding?: IpBinding; ok?: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ip-bindings`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateIpBinding: (sessionId: string, id: string, payload: Partial<IpBinding>) =>
    requestJson<{ binding?: IpBinding; ok?: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ip-bindings/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  deleteIpBinding: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ip-bindings/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  getArpEntries: (sessionId: string) =>
    requestJson<{ arp: ArpEntry[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/arp`
    ),

  createArpEntry: (sessionId: string, payload: Partial<ArpEntry>) =>
    requestJson<{ entry?: ArpEntry; ok?: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/arp`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateArpEntry: (
    sessionId: string,
    id: string,
    payload: Partial<ArpEntry> & { makeStatic?: boolean }
  ) =>
    requestJson<{ entry?: ArpEntry; ok?: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/arp/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  deleteArpEntry: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/arp/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  getDhcpLeases: (sessionId: string) =>
    requestJson<{ leases: DhcpLease[]; dhcpServers?: string[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/dhcp-leases`
    ),

  createDhcpLease: (sessionId: string, payload: Partial<DhcpLease>) =>
    requestJson<{ lease?: DhcpLease; ok?: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/dhcp-leases`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateDhcpLease: (
    sessionId: string,
    id: string,
    payload: Partial<DhcpLease> & { makeStatic?: boolean }
  ) =>
    requestJson<{ lease?: DhcpLease; ok?: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/dhcp-leases/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  deleteDhcpLease: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/dhcp-leases/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  getHotspotServerProfiles: (sessionId: string) =>
    requestJson<{
      profiles: HotspotServerProfile[];
      detectedDnsName: string;
      hotspotServers?: string[];
    }>(`/api/router/${encodeURIComponent(sessionId)}/hotspot-server-profiles`),

  updateHotspotServerProfile: (
    sessionId: string,
    id: string,
    payload: {
      dnsName?: string;
      httpCookieLifetime?: string;
      macCookieEnabled?: boolean;
      cookieEnabled?: boolean;
      loginBy?: string[];
    }
  ) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/hotspot-server-profiles/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  getMacCookies: (sessionId: string) =>
    requestJson<{ cookies: HotspotCookie[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/cookies`
    ),

  createMacCookie: (
    sessionId: string,
    payload: { user: string; macAddress: string; domain?: string; expiresIn?: string }
  ) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/cookies`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  deleteMacCookie: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/cookies/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  bulkDeleteMacCookies: (sessionId: string, ids: string[]) =>
    requestJson<{ deleted: number }>(
      `/api/router/${encodeURIComponent(sessionId)}/cookies/bulk-delete`,
      { method: 'POST', body: JSON.stringify({ ids }) }
    ),

  getIpPools: (sessionId: string) =>
    requestJson<{ pools: IpPool[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/ip-pools`
    ),

  getIpPoolTracker: (sessionId: string) =>
    requestJson<IpPoolTrackerData>(
      `/api/router/${encodeURIComponent(sessionId)}/ip-pools/tracker`
    ),

  createIpPool: (
    sessionId: string,
    payload: { name: string; ranges: string; nextPool?: string }
  ) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ip-pools`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateIpPool: (
    sessionId: string,
    id: string,
    payload: { name?: string; ranges?: string; nextPool?: string }
  ) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ip-pools/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  deleteIpPool: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ip-pools/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  releaseIpAllocation: (
    sessionId: string,
    payload: { leaseId?: string; hotspotActiveId?: string; hotspotHostId?: string }
  ) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ip-pools/release-allocation`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  getPppoeSecrets: (sessionId: string) =>
    requestJson<{ secrets: PppoeSecret[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/pppoe/secrets`
    ),

  createPppoeSecret: (sessionId: string, payload: Partial<PppoeSecret>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/pppoe/secrets`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updatePppoeSecret: (sessionId: string, id: string, payload: Partial<PppoeSecret>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/pppoe/secrets/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  deletePppoeSecret: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/pppoe/secrets/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  getPppoeProfiles: (sessionId: string) =>
    requestJson<{ profiles: PppoeProfile[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/pppoe/profiles`
    ),

  createPppoeProfile: (sessionId: string, payload: Partial<PppoeProfile>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/pppoe/profiles`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updatePppoeProfile: (sessionId: string, id: string, payload: Partial<PppoeProfile>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/pppoe/profiles/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  deletePppoeProfile: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/pppoe/profiles/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  getPppoeActive: (sessionId: string) =>
    requestJson<{ active: PppoeActiveSession[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/pppoe/active`
    ),

  disconnectPppoeActive: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/pppoe/active/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  getPppoeServers: (sessionId: string) =>
    requestJson<{ servers: PppoeServer[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/pppoe/servers`
    ),

  createPppoeServer: (sessionId: string, payload: Partial<PppoeServer>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/pppoe/servers`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updatePppoeServer: (sessionId: string, id: string, payload: Partial<PppoeServer>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/pppoe/servers/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  deletePppoeServer: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/pppoe/servers/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  getReports: (sessionId: string) =>
    requestJson<{
      reports: SalesReportEntry[];
      generatedVouchers?: GeneratedVoucherEntry[];
      summary?: SalesReportSummary;
    }>(`/api/router/${encodeURIComponent(sessionId)}/reports`),

  getLogs: (sessionId: string) =>
    requestJson<{ logs: RouterLogEntry[] }>(
      `/api/router/${encodeURIComponent(sessionId)}/logs`
    ),

  runPing: (
    sessionId: string,
    payload: { target: string; count?: number; size?: number; interfaceName?: string }
  ) =>
    requestJson<PingDiagnosticResult>(
      `/api/router/${encodeURIComponent(sessionId)}/diagnostics/ping`,
      { method: 'POST', body: JSON.stringify(payload) },
      45000
    ),

  runTraceroute: (
    sessionId: string,
    payload: { target: string; maxHops?: number; count?: number; interfaceName?: string }
  ) =>
    requestJson<TracerouteDiagnosticResult>(
      `/api/router/${encodeURIComponent(sessionId)}/diagnostics/traceroute`,
      { method: 'POST', body: JSON.stringify(payload) },
      45000
    ),

  getOvpnOverview: (sessionId: string) =>
    requestJson<OvpnOverviewData>(
      `/api/router/${encodeURIComponent(sessionId)}/ovpn/overview`
    ),

  getOvpnLive: (sessionId: string) =>
    requestJson<{
      active: OvpnActiveSession[];
      bindings: OvpnServerBinding[];
      clients: OvpnClientInterface[];
    }>(`/api/router/${encodeURIComponent(sessionId)}/ovpn/live`),

  updateOvpnServer: (sessionId: string, payload: Partial<OvpnServerConfig>) =>
    requestJson<{ ok: boolean; server?: OvpnServerConfig }>(
      `/api/router/${encodeURIComponent(sessionId)}/ovpn/server`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  disconnectOvpnActive: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ovpn/active/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  createOvpnSecret: (sessionId: string, payload: Partial<PppoeSecret>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ovpn/secrets`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateOvpnSecret: (sessionId: string, id: string, payload: Partial<PppoeSecret>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ovpn/secrets/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  deleteOvpnSecret: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ovpn/secrets/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  createOvpnBinding: (sessionId: string, payload: Partial<OvpnServerBinding>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ovpn/bindings`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateOvpnBinding: (sessionId: string, id: string, payload: Partial<OvpnServerBinding>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ovpn/bindings/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  deleteOvpnBinding: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ovpn/bindings/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  createOvpnClient: (sessionId: string, payload: Partial<OvpnClientInterface>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ovpn/clients`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateOvpnClient: (sessionId: string, id: string, payload: Partial<OvpnClientInterface>) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ovpn/clients/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  deleteOvpnClient: (sessionId: string, id: string) =>
    requestJson<{ ok: boolean }>(
      `/api/router/${encodeURIComponent(sessionId)}/ovpn/clients/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  generateOvpnCertificate: (
    sessionId: string,
    payload: {
      name: string;
      commonName: string;
      role: 'ca' | 'server' | 'client';
      caName?: string;
      keySize?: string;
      daysValid?: number;
    }
  ) =>
    requestJson<{ ok: boolean; certificate?: RouterCertificate }>(
      `/api/router/${encodeURIComponent(sessionId)}/ovpn/certificates/generate`,
      { method: 'POST', body: JSON.stringify(payload) },
      45000
    ),

  exportOvpnConfig: (
    sessionId: string,
    payload: {
      remoteHost?: string;
      port?: number;
      protocol?: 'tcp' | 'udp';
      mode?: 'ip' | 'ethernet';
      username?: string;
      password?: string;
      redirectGateway?: boolean;
      customRoutes?: string;
      caCertPem?: string;
      clientCertPem?: string;
      clientKeyPem?: string;
    }
  ) =>
    requestJson<{ filename: string; content: string }>(
      `/api/router/${encodeURIComponent(sessionId)}/ovpn/export-config`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),
};
