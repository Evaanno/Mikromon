import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

export interface RouterConnectionParams {
  host: string;
  port: number;
  username: string;
  password: string;
  useTls: boolean;
  mode: 'api' | 'rest';
}

const restHttpAgent = new http.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 16,
  maxFreeSockets: 8,
});

const restHttpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 16,
  maxFreeSockets: 8,
  rejectUnauthorized: false,
});

export function validateRouterTarget(host: string, port: number): void {
  const trimmed = (host || '').trim().toLowerCase();
  if (!trimmed) {
    throw new Error('Router host/IP address is required.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Router port must be between 1 and 65535.');
  }
  const blockedHosts = new Set([
    'localhost',
    '127.0.0.1',
    '0.0.0.0',
    '::1',
    '169.254.169.254',
    'metadata.google.internal',
    'metadata',
  ]);
  if (blockedHosts.has(trimmed) || trimmed.startsWith('127.') || trimmed.startsWith('169.254.')) {
    throw new Error('Loopback and cloud metadata addresses are not permitted.');
  }
  if (/[\s/\\?#]/.test(trimmed)) {
    throw new Error('Invalid characters in router host.');
  }
}

function encodeLength(len: number): Buffer {
  if (len < 0x80) {
    return Buffer.from([len]);
  }
  if (len < 0x4000) {
    const val = len | 0x8000;
    return Buffer.from([(val >> 8) & 0xff, val & 0xff]);
  }
  if (len < 0x200000) {
    const val = len | 0xc00000;
    return Buffer.from([(val >> 16) & 0xff, (val >> 8) & 0xff, val & 0xff]);
  }
  if (len < 0x10000000) {
    const val = len | 0xe0000000;
    return Buffer.from([(val >> 24) & 0xff, (val >> 16) & 0xff, (val >> 8) & 0xff, val & 0xff]);
  }
  return Buffer.from([0xf0, (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
}

function encodeSentence(words: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const w of words) {
    const wordBuf = Buffer.from(w, 'utf8');
    parts.push(encodeLength(wordBuf.length), wordBuf);
  }
  parts.push(Buffer.from([0x00]));
  return Buffer.concat(parts);
}

function decodeLength(buf: Buffer, offset: number): { length: number; nextOffset: number } | null {
  if (offset >= buf.length) return null;
  const b0 = buf[offset];
  if ((b0 & 0x80) === 0) {
    return { length: b0, nextOffset: offset + 1 };
  }
  if ((b0 & 0xc0) === 0x80) {
    if (offset + 1 >= buf.length) return null;
    return { length: ((b0 & 0x3f) << 8) + buf[offset + 1], nextOffset: offset + 2 };
  }
  if ((b0 & 0xe0) === 0xc0) {
    if (offset + 2 >= buf.length) return null;
    return {
      length: ((b0 & 0x1f) << 16) + (buf[offset + 1] << 8) + buf[offset + 2],
      nextOffset: offset + 3,
    };
  }
  if ((b0 & 0xf0) === 0xe0) {
    if (offset + 3 >= buf.length) return null;
    return {
      length: ((b0 & 0x0f) << 24) + (buf[offset + 1] << 16) + (buf[offset + 2] << 8) + buf[offset + 3],
      nextOffset: offset + 4,
    };
  }
  if (offset + 4 >= buf.length) return null;
  if ((b0 & 0xf8) !== 0xf0) {
    throw new Error('Unexpected non-RouterOS API response (verify API port vs API-SSL/TLS).');
  }
  const len =
    (((buf[offset + 1] << 24) >>> 0) +
      (buf[offset + 2] << 16) +
      (buf[offset + 3] << 8) +
      buf[offset + 4]) >>>
    0;
  if (len > 10 * 1024 * 1024) {
    throw new Error('RouterOS frame length exceeded limit (check API vs API-SSL/TLS setting).');
  }
  return {
    length: len,
    nextOffset: offset + 5,
  };
}

class RouterOSBinaryClient {
  private socket: net.Socket | tls.TLSSocket | null = null;
  private buffer = Buffer.alloc(0);
  private currentSentence: string[] = [];
  private waiters: Array<{
    resolve: (sentences: string[][]) => void;
    reject: (err: Error) => void;
    collected: string[][];
  }> = [];

  isHealthy(): boolean {
    return Boolean(this.socket && !this.socket.destroyed && this.socket.writable);
  }

  private async openSocket(params: RouterConnectionParams): Promise<void> {
    this.buffer = Buffer.alloc(0);
    this.currentSentence = [];
    this.waiters = [];

    await new Promise<void>((resolve, reject) => {
      const timeoutMs = 4500;
      const isIp = net.isIP(params.host) !== 0;
      const socket = params.useTls
        ? tls.connect({
            host: params.host,
            port: params.port,
            rejectUnauthorized: false,
            ...(isIp ? {} : { servername: params.host }),
          })
        : net.createConnection({ host: params.host, port: params.port });

      socket.setNoDelay(true);
      socket.setKeepAlive(true, 15_000);

      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`Connection timed out after ${timeoutMs}ms (${params.host}:${params.port})`));
      }, timeoutMs);

      const readyEvent = params.useTls ? 'secureConnect' : 'connect';
      socket.once(readyEvent, () => {
        clearTimeout(timer);
        this.socket = socket;
        resolve();
      });

      socket.once('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`RouterOS socket error: ${err.message}`));
      });

      socket.on('data', (chunk: Buffer) => {
        try {
          this.onData(chunk);
        } catch (err) {
          while (this.waiters.length > 0) {
            const w = this.waiters.shift();
            w?.reject(err instanceof Error ? err : new Error('RouterOS protocol decode error'));
          }
          socket.destroy();
        }
      });

      socket.on('close', () => {
        this.socket = null;
        while (this.waiters.length > 0) {
          const w = this.waiters.shift();
          w?.reject(new Error('RouterOS connection closed unexpectedly.'));
        }
      });
    });
  }

  private async authenticateChallenge(username: string, password: string, challengeHex: string): Promise<void> {
    const challengeBytes = Buffer.from(challengeHex.trim(), 'hex');
    const md5 = crypto
      .createHash('md5')
      .update(Buffer.concat([Buffer.from([0x00]), Buffer.from(password, 'utf8'), challengeBytes]))
      .digest('hex');
    await this.send(['/login', `=name=${username}`, `=response=00${md5}`]);
  }

  async connect(params: RouterConnectionParams): Promise<void> {
    validateRouterTarget(params.host, params.port);
    await this.openSocket(params);

    try {
      // First attempt: RouterOS >= 6.43 / 7.x single-step login AND RouterOS 6.3x-6.42 challenge trigger
      const loginRes = await this.send([
        '/login',
        `=name=${params.username}`,
        `=password=${params.password}`,
      ]);
      const doneRow = loginRes.find((s) => s[0] === '!done');
      const retAttr = doneRow?.find((a) => a.startsWith('=ret='));
      if (retAttr) {
        await this.authenticateChallenge(params.username, params.password, retAttr.slice(5));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Login failed';
      if (msg.includes('timed out')) {
        throw new Error(
          `RouterOS /login timed out on ${params.host}:${params.port}. Check that IP > Services "api" is enabled (or toggle TLS if using "api-ssl").`
        );
      }

      // Fallback for legacy RouterOS v5.x / early v6.x where sending =name=/=password= in step 1 traps
      if (!this.socket || this.socket.destroyed) {
        this.close();
        await this.openSocket(params);
      }

      try {
        const challengeRes = await this.send(['/login']);
        const doneRow = challengeRes.find((s) => s[0] === '!done');
        const retAttr = doneRow?.find((a) => a.startsWith('=ret='));
        if (retAttr) {
          await this.authenticateChallenge(params.username, params.password, retAttr.slice(5));
          return;
        }
      } catch {
        // Throw original meaningful auth error below
      }
      throw err;
    }
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    let offset = 0;

    while (offset < this.buffer.length) {
      const decoded = decodeLength(this.buffer, offset);
      if (!decoded) break;
      if (decoded.nextOffset + decoded.length > this.buffer.length) break;

      const word = this.buffer.subarray(decoded.nextOffset, decoded.nextOffset + decoded.length).toString('utf8');
      offset = decoded.nextOffset + decoded.length;

      if (word.length === 0) {
        if (this.currentSentence.length > 0) {
          this.handleSentence(this.currentSentence);
          this.currentSentence = [];
        }
      } else {
        this.currentSentence.push(word);
      }
    }

    if (offset > 0) {
      this.buffer = this.buffer.subarray(offset);
    }
  }

  private handleSentence(sentence: string[]): void {
    const waiter = this.waiters[0];
    if (!waiter) {
      return;
    }

    waiter.collected.push(sentence);
    const kind = sentence[0];
    if (kind === '!done' || kind === '!fatal') {
      this.waiters.shift();
      const trap = waiter.collected.find((s) => s[0] === '!trap' || s[0] === '!fatal');
      if (trap) {
        const msg = trap.find((w) => w.startsWith('=message='))?.slice(9) || 'RouterOS API error';
        waiter.reject(new Error(msg));
      } else {
        waiter.resolve(waiter.collected);
      }
    }
  }

  send(words: string[], timeoutMs = 6500): Promise<string[][]> {
    return new Promise((resolve, reject) => {
      if (!this.socket || this.socket.destroyed || !this.socket.writable) {
        reject(new Error('Not connected to RouterOS.'));
        return;
      }

      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.resolve === wrappedResolve);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error(`RouterOS command timed out: ${words[0]}`));
      }, timeoutMs);

      const wrappedResolve = (sentences: string[][]) => {
        clearTimeout(timer);
        resolve(sentences);
      };
      const wrappedReject = (err: Error) => {
        clearTimeout(timer);
        reject(err);
      };

      this.waiters.push({ resolve: wrappedResolve, reject: wrappedReject, collected: [] });
      this.socket.write(encodeSentence(words));
    });
  }

  async command(words: string[], timeoutMs = 6500): Promise<Array<Record<string, string>>> {
    const sentences = await this.send(words, timeoutMs);
    const rows: Array<Record<string, string>> = [];
    for (const sentence of sentences) {
      if (sentence[0] !== '!re') continue;
      const obj: Record<string, string> = {};
      for (const word of sentence.slice(1)) {
        if (word.startsWith('=')) {
          const eqIdx = word.indexOf('=', 1);
          if (eqIdx > 1) {
            const key = word.slice(1, eqIdx);
            const val = word.slice(eqIdx + 1);
            obj[key] = val;
          }
        }
      }
      rows.push(obj);
    }
    return rows;
  }

  close(): void {
    if (this.socket && !this.socket.destroyed) {
      this.socket.end();
      this.socket.destroy();
    }
    this.socket = null;
  }
}

interface PooledBinaryEntry {
  key: string;
  client: RouterOSBinaryClient;
  busy: boolean;
  lastUsedAt: number;
}

const MAX_POOLED_PER_KEY = 3;
const BINARY_POOL_IDLE_TTL_MS = 35_000;
const binaryPool = new Map<string, PooledBinaryEntry[]>();

function makePoolKey(params: RouterConnectionParams): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify([
        params.host.trim().toLowerCase(),
        params.port,
        params.username,
        params.password,
        params.useTls,
      ])
    )
    .digest('hex');
}

function isRetryableSocketError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return (
    msg.includes('connection closed') ||
    msg.includes('not connected') ||
    msg.includes('econnreset') ||
    msg.includes('epipe') ||
    msg.includes('socket error')
  );
}

async function acquireBinaryClient(
  params: RouterConnectionParams,
  preferPooled = true
): Promise<{ client: RouterOSBinaryClient; release: (discard?: boolean) => void; reused: boolean }> {
  const key = makePoolKey(params);
  let bucket = binaryPool.get(key) || [];

  if (preferPooled) {
    // Prune dead idle entries
    bucket = bucket.filter((entry) => {
      if (!entry.busy && !entry.client.isHealthy()) {
        entry.client.close();
        return false;
      }
      return true;
    });
    binaryPool.set(key, bucket);

    const idle = bucket.find((e) => !e.busy && e.client.isHealthy());
    if (idle) {
      idle.busy = true;
      idle.lastUsedAt = Date.now();
      return {
        client: idle.client,
        reused: true,
        release: (discard = false) => releaseEntry(idle, discard),
      };
    }
  }

  const client = new RouterOSBinaryClient();
  await client.connect(params);

  if (preferPooled && bucket.length < MAX_POOLED_PER_KEY) {
    const entry: PooledBinaryEntry = {
      key,
      client,
      busy: true,
      lastUsedAt: Date.now(),
    };
    bucket.push(entry);
    binaryPool.set(key, bucket);
    return {
      client,
      reused: false,
      release: (discard = false) => releaseEntry(entry, discard),
    };
  }

  return {
    client,
    reused: false,
    release: () => client.close(),
  };
}

function releaseEntry(entry: PooledBinaryEntry, discard: boolean): void {
  if (discard || !entry.client.isHealthy()) {
    entry.client.close();
    const bucket = binaryPool.get(entry.key) || [];
    const next = bucket.filter((e) => e !== entry);
    if (next.length > 0) binaryPool.set(entry.key, next);
    else binaryPool.delete(entry.key);
    return;
  }
  entry.busy = false;
  entry.lastUsedAt = Date.now();
}

const sweepTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of binaryPool.entries()) {
    const kept = bucket.filter((entry) => {
      if (!entry.busy && (now - entry.lastUsedAt > BINARY_POOL_IDLE_TTL_MS || !entry.client.isHealthy())) {
        entry.client.close();
        return false;
      }
      return true;
    });
    if (kept.length > 0) binaryPool.set(key, kept);
    else binaryPool.delete(key);
  }
}, 15_000);
sweepTimer.unref?.();

async function executeRestCommand(
  params: RouterConnectionParams,
  apiPath: string,
  args: Record<string, string> = {},
  timeoutMs = 6000
): Promise<Array<Record<string, unknown>>> {
  const cleanPath = apiPath.replace(/^\//, '');
  const isPrintNoArgs = apiPath.endsWith('/print') && Object.keys(args).length === 0;
  const method = isPrintNoArgs ? 'GET' : 'POST';
  const restEndpoint = isPrintNoArgs ? cleanPath.replace(/\/print$/, '') : cleanPath;
  const authHeader = 'Basic ' + Buffer.from(`${params.username}:${params.password}`).toString('base64');

  const bodyPayload = method === 'GET' ? undefined : JSON.stringify(args);
  const headers: Record<string, string> = {
    Authorization: authHeader,
    Accept: 'application/json',
  };
  if (bodyPayload !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = String(Buffer.byteLength(bodyPayload));
  }

  const requester = params.useTls ? https : http;
  const isIp = net.isIP(params.host) !== 0;

  return await new Promise((resolve, reject) => {
    const req = requester.request(
      {
        host: params.host,
        port: params.port,
        path: `/rest/${restEndpoint}`,
        method,
        headers,
        agent: params.useTls ? restHttpsAgent : restHttpAgent,
        timeout: timeoutMs,
        ...(params.useTls
          ? {
              rejectUnauthorized: false,
              ...(isIp ? {} : { servername: params.host }),
            }
          : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          const status = res.statusCode || 500;
          if (status === 404 && text.includes('<!DOCTYPE')) {
            reject(
              new Error(
                'RouterOS REST API endpoint returned 404. REST API requires RouterOS v7.1+; switch Connection Mode to "RouterOS API (8728/8729)" for RouterOS v5/v6.'
              )
            );
            return;
          }
          if (status < 200 || status >= 300) {
            try {
              const parsedErr = JSON.parse(text) as { detail?: string; message?: string; error?: string };
              const msg = parsedErr.detail || parsedErr.message || parsedErr.error || text;
              reject(new Error(`RouterOS REST HTTP ${status}: ${msg || res.statusMessage}`));
            } catch {
              reject(new Error(`RouterOS REST HTTP ${status}: ${text || res.statusMessage}`));
            }
            return;
          }
          if (!text.trim()) {
            resolve([]);
            return;
          }
          try {
            const data = JSON.parse(text);
            resolve(Array.isArray(data) ? data : data ? [data] : []);
          } catch {
            resolve([]);
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`RouterOS REST request timed out (${params.host}:${params.port})`));
    });
    req.on('error', (err) => {
      reject(new Error(`RouterOS REST connection error: ${err.message}`));
    });
    if (bodyPayload !== undefined) {
      req.write(bodyPayload);
    }
    req.end();
  });
}

export async function runRouterOSCommand(
  params: RouterConnectionParams,
  apiPath: string,
  args: Record<string, string> = {},
  timeoutMs?: number
): Promise<Array<Record<string, unknown>>> {
  validateRouterTarget(params.host, params.port);

  if (params.mode === 'rest') {
    return await executeRestCommand(params, apiPath, args, timeoutMs);
  }

  const words = [apiPath, ...Object.entries(args).map(([k, v]) => `=${k}=${v}`)];
  const lease = await acquireBinaryClient(params, true);
  let discarded = false;
  try {
    return await lease.client.command(words, timeoutMs);
  } catch (err) {
    if (lease.reused && isRetryableSocketError(err)) {
      discarded = true;
      lease.release(true);
      const fresh = await acquireBinaryClient(params, false);
      try {
        return await fresh.client.command(words, timeoutMs);
      } finally {
        fresh.release(true);
      }
    }
    if (isRetryableSocketError(err)) {
      discarded = true;
    }
    throw err;
  } finally {
    if (!discarded) lease.release(false);
    else lease.release(true);
  }
}

export interface RouterOSBatchCall {
  path: string;
  args?: Record<string, string>;
}

export async function runRouterOSBatch(
  params: RouterConnectionParams,
  calls: RouterOSBatchCall[]
): Promise<Array<PromiseSettledResult<Array<Record<string, unknown>>>>> {
  validateRouterTarget(params.host, params.port);

  if (params.mode === 'rest') {
    return await Promise.allSettled(
      calls.map((c) => executeRestCommand(params, c.path, c.args || {}))
    );
  }

  const runOnClient = async (
    client: RouterOSBinaryClient
  ): Promise<Array<PromiseSettledResult<Array<Record<string, unknown>>>>> => {
    const results: Array<PromiseSettledResult<Array<Record<string, unknown>>>> = [];
    for (let i = 0; i < calls.length; i += 1) {
      const c = calls[i];
      try {
        const words = [c.path, ...Object.entries(c.args || {}).map(([k, v]) => `=${k}=${v}`)];
        const value = await client.command(words);
        results.push({ status: 'fulfilled', value });
      } catch (reason) {
        if (i === 0 && isRetryableSocketError(reason)) {
          throw reason;
        }
        results.push({ status: 'rejected', reason });
      }
    }
    return results;
  };

  try {
    const lease = await acquireBinaryClient(params, true);
    let discarded = false;
    try {
      return await runOnClient(lease.client);
    } catch (err) {
      if (lease.reused && isRetryableSocketError(err)) {
        discarded = true;
        lease.release(true);
        const fresh = await acquireBinaryClient(params, false);
        try {
          return await runOnClient(fresh.client);
        } finally {
          fresh.release(true);
        }
      }
      if (isRetryableSocketError(err)) discarded = true;
      throw err;
    } finally {
      lease.release(discarded);
    }
  } catch (connErr) {
    return calls.map(() => ({ status: 'rejected', reason: connErr }));
  }
}
