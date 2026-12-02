import WebSocket from 'ws';
import { config } from '../config.ts';
import { balanceSubscribe, contractsFor, getPrecision, ping, proposal, multiplierProposal, buy, sell, proposalOpenContract, lastDigitOf } from '../core/digitMath.ts';
import type { Direction, DigitContractKind, MultiplierDirection } from '../core/digitMath.ts';
import { updateSessionBalance } from '../db/store.ts';

const REST_BASE = 'https://api.derivws.com/trading/v1/options';

export interface SessionInfo {
  loginid: string;
  balance: number;
  currency: string;
  mode: 'demo' | 'real';
}

export interface DerivAccountInfo {
  account_id: string | number;
  account_type?: string;
  currency?: string;
  balance?: number;
  status?: string;
}

export async function listDerivAccounts(token: string): Promise<DerivAccountInfo[]> {
  const res = await fetch(`${REST_BASE}/accounts`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Deriv-App-ID': config.derivAppId,
      Accept: 'application/json',
      'User-Agent': 'overunder/0.1 (+local)',
    },
  });
  if (!res.ok) throw new Error(`accounts api HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const payload = (await res.json()) as { data?: DerivAccountInfo[] | DerivAccountInfo };
  const data = payload?.data;
  const list = Array.isArray(data) ? data : data ? [data] : [];
  return list.filter((a) => a && a.account_id != null);
}

async function restOtpUrl(accountId: string | number, token: string): Promise<string> {
  const res = await fetch(`${REST_BASE}/accounts/${encodeURIComponent(String(accountId))}/otp`, {
    method: 'POST',
    body: '',
    headers: {
      Authorization: `Bearer ${token}`,
      'Deriv-App-ID': config.derivAppId,
      Accept: 'application/json',
      'User-Agent': 'overunder/0.1 (+local)',
    },
  });
  if (!res.ok) throw new Error(`otp api HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const payload = (await res.json()) as { data?: { url?: string } };
  const url = payload?.data?.url;
  if (!url || !url.startsWith('wss://api.derivws.com/')) {
    throw new Error('Deriv returned an invalid account connection');
  }
  return url;
}

export interface QuoteResult {
  id: string;
  askPrice: number;
  payout: number;
  spot: number;
  barrier: number;
  direction: DigitContractKind;
  requestSentAt: number;
  receivedAt: number;
  roundTripMs: number;
  basis: 'stake' | 'payout';
}

export interface MultiplierQuoteResult {
  id: string;
  askPrice: number;
  payout: number;
  spot: number;
  direction: MultiplierDirection;
  multiplier: number;
  requestSentAt: number;
  receivedAt: number;
  roundTripMs: number;
  basis: 'stake' | 'payout';
}

export interface ContractUpdate {
  contractId: string;
  status: 'open' | 'won' | 'lost';
  profit: number;
  sellPrice: number;
  buyPrice: number;
  settled: boolean;
  isValidToSell?: boolean;
  currentSpot?: number;
  currentSpotTime?: number;
  exitSpot?: number;
  exitDigit?: number;
  entrySpot?: number;
  entryDigit?: number;
  /** Provider lifecycle epochs retained for reconciliation evidence. */
  dateStart?: number;
  dateExpiry?: number;
  entryTickTime?: number;
  exitTickTime?: number;
}

type Pending = {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  type: string;
  timeout: NodeJS.Timeout;
};

const DEFAULT_TIMEOUT = 8000;

export class DerivPrivateClient {
  private readonly persistBalance: (balance: number) => void;
  /** Supply a player-scoped writer for independent account clients. */
  constructor(options?: { persistBalance?: (balance: number) => void }) {
    this.persistBalance = options?.persistBalance ?? updateSessionBalance;
  }
  private ws: WebSocket | null = null;
  private reqCounter = 1000;
  private pending = new Map<number, Pending>();
  private contractSubs = new Map<string, Set<(u: ContractUpdate) => void>>();
  private pingTimer: NodeJS.Timeout | null = null;
  private lastMessageAt = 0;
  /** All connection attempts share one promise so API calls and the
   * background reconnect timer cannot open competing private sockets. */
  private connectPromise: Promise<SessionInfo> | null = null;
  private reconnectPromise: Promise<SessionInfo> | null = null;
  onSession: ((s: SessionInfo) => void) | null = null;
  onBalance: ((balance: number) => void) | null = null;
  onDisconnect: (() => void) | null = null;
  private connected = false;
  private socketAccountId: string | null = null;

  private rejectPending(reason: string): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timeout);
      p.reject(new Error(`${p.type}: ${reason}`));
    }
    this.pending.clear();
  }

  get isConnected(): boolean {
    return this.connected;
  }

  get connectedAccountId(): string | null {
    return this.connected ? this.socketAccountId : null;
  }

  private nextReqId(): number {
    return this.reqCounter++;
  }

  async connect(token: string, accountId?: string): Promise<SessionInfo> {
    if (this.connected && this.ws?.readyState === WebSocket.OPEN) {
      throw new Error('private socket is already connected; use reconnect to change accounts');
    }
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = this.connectOnce(token, accountId).finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  }

  private async connectOnce(token: string, accountId?: string): Promise<SessionInfo> {
    let lastErr: unknown = new Error('connect failed');
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const accounts = await listDerivAccounts(token);
        if (accounts.length === 0) throw new Error('no Deriv accounts available for this token');
        const requestedAccount = accountId || config.derivAccountId;
        const wanted = requestedAccount
          ? accounts.find((a) => String(a.account_id) === String(requestedAccount))
          : undefined;
        if (requestedAccount && !wanted) throw new Error('requested Deriv account is unavailable for this login');
        const demo = wanted ?? accounts.find((a) => String(a.account_type ?? '').toLowerCase().includes('demo'));
        const account = wanted ?? demo ?? accounts[0];
        const url = await restOtpUrl(account.account_id, token);
        return this.openSocket(url, account);
      } catch (err) {
        lastErr = err;
        if (attempt < 4) await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
    throw lastErr;
  }

  private openSocket(url: string, account: DerivAccountInfo): Promise<SessionInfo> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { perMessageDeflate: false, handshakeTimeout: 15000 });
      this.ws = ws;
      let handshakeDone = false;

      const handshakeTimer = setTimeout(() => {
        if (!handshakeDone) {
          handshakeDone = true;
          reject(new Error('private handshake timeout'));
        }
        try {
          ws.close();
        } catch {
          // ignore
        }
      }, 20000);

      ws.on('open', () => {
        if (this.ws !== ws) return;
        handshakeDone = true;
        clearTimeout(handshakeTimer);
        this.connected = true;
        this.socketAccountId = String(account.account_id);
        this.lastMessageAt = Date.now();
        this.startPing();
        this.send({ balance: 1, subscribe: 1, req_id: this.nextReqId() });
        const info: SessionInfo = {
          loginid: String(account.account_id),
          balance: Number(account.balance ?? 0),
          currency: account.currency || 'USD',
          mode: String(account.account_type ?? '').toLowerCase().includes('demo') ? 'demo' : 'real',
        };
        this.onSession?.(info);
        resolve(info);
      });

      ws.on('message', (raw) => {
        if (this.ws !== ws) return;
        this.lastMessageAt = Date.now();
        try {
          this.handleMessage(JSON.parse(raw.toString()));
        } catch {
          // ignore malformed frames
        }
      });

      ws.on('error', (err) => {
        if (!handshakeDone) {
          handshakeDone = true;
          clearTimeout(handshakeTimer);
          reject(new Error(`private socket error: ${err.message}`));
        }
      });

      ws.on('close', () => {
        if (this.ws !== ws) return;
        this.connected = false;
        this.socketAccountId = null;
        this.stopPing();
        this.rejectPending('private socket closed');
        this.ws = null;
        this.onDisconnect?.();
      });
    });
  }

  private handleMessage(msg: Record<string, any>): void {
    if (msg.msg_type === 'ping') return;
    if (msg.msg_type === 'balance') {
      const rawBalance = msg.balance?.balance;
      const balance = (typeof rawBalance === 'number' || (typeof rawBalance === 'string' && rawBalance.trim() !== '')) ? Number(rawBalance) : NaN;
      if (Number.isFinite(balance) && balance >= 0) {
        this.persistBalance(balance);
        this.onBalance?.(balance);
      }
      return;
    }
    if (msg.msg_type === 'proposal_open_contract') {
      const c = msg.proposal_open_contract;
      if (c?.contract_id) {
        const update = this.normalizeContract(c);
        const subs = this.contractSubs.get(String(c.contract_id));
        if (subs) for (const cb of subs) cb(update);
      }
      if (msg.req_id !== undefined && this.pending.has(msg.req_id)) {
        const p = this.pending.get(msg.req_id)!;
        this.pending.delete(msg.req_id);
        clearTimeout(p.timeout);
        p.resolve(msg);
      }
      return;
    }
    if (msg.error && msg.req_id !== undefined && this.pending.has(msg.req_id)) {
      const p = this.pending.get(msg.req_id)!;
      this.pending.delete(msg.req_id);
      clearTimeout(p.timeout);
      p.reject(new Error(`${p.type}: ${msg.error.message ?? 'unknown'}`));
      return;
    }
    if (msg.req_id !== undefined && this.pending.has(msg.req_id)) {
      const p = this.pending.get(msg.req_id)!;
      this.pending.delete(msg.req_id);
      clearTimeout(p.timeout);
      p.resolve(msg);
    }
  }

  private normalizeContract(c: any): ContractUpdate {
    let status: ContractUpdate['status'] = 'open';
    if (c.is_sold) {
      status = c.status === 'won' ? 'won' : 'lost';
    }
    const exitTick = c.exit_tick;
    const entryTick = c.entry_tick;
    // Deriv legacy contracts expose numeric entry_tick plus entry_tick_time;
    // newer contracts expose entry_spot plus entry_spot_time. Some feeds wrap
    // ticks as { quote, epoch }. Keep a missing timestamp unavailable.
    const tickQuote = (tick: unknown, spot: unknown): number => {
      const value = typeof tick === 'object' && tick !== null
        ? (tick as { quote?: unknown }).quote ?? spot : tick ?? spot;
      return value == null || value === '' ? NaN : Number(value);
    };
    const tickEpoch = (tick: unknown, legacy: unknown, spot: unknown): number => {
      const nested = typeof tick === 'object' && tick !== null ? (tick as { epoch?: unknown }).epoch : undefined;
      const value = nested ?? legacy ?? spot;
      return value == null || value === '' ? NaN : Number(value);
    };
    const exitSpot = tickQuote(exitTick, c.exit_spot);
    const entrySpot = tickQuote(entryTick, c.entry_spot);
    const entryEpoch = tickEpoch(entryTick, c.entry_tick_time, c.entry_spot_time);
    const exitEpoch = tickEpoch(exitTick, c.exit_tick_time, c.exit_spot_time);
    const currentSpot = Number(c.current_spot ?? c.spot ?? NaN);
    const currentSpotTime = Number(c.current_spot_time ?? NaN);
    const precision = getPrecision(c.underlying_symbol ?? c.underlying);
    return {
      contractId: String(c.contract_id),
      status,
      profit: Number(c.profit ?? 0),
      sellPrice: Number(c.sell_price ?? 0),
      buyPrice: Number(c.buy_price ?? 0),
      settled: !!c.is_sold,
      isValidToSell: c.is_valid_to_sell === 1 || c.is_valid_to_sell === true,
      currentSpot: Number.isFinite(currentSpot) ? currentSpot : undefined,
      currentSpotTime: Number.isFinite(currentSpotTime) ? currentSpotTime : undefined,
      exitSpot: Number.isFinite(exitSpot) ? exitSpot : undefined,
      exitDigit: Number.isFinite(exitSpot) ? lastDigitOf(exitSpot, precision) : undefined,
      entrySpot: Number.isFinite(entrySpot) ? entrySpot : undefined,
      entryDigit: Number.isFinite(entrySpot) ? lastDigitOf(entrySpot, precision) : undefined,
      dateStart: Number.isFinite(Number(c.date_start)) ? Number(c.date_start) : undefined,
      dateExpiry: Number.isFinite(Number(c.date_expiry)) ? Number(c.date_expiry) : undefined,
      entryTickTime: Number.isFinite(entryEpoch) && entryEpoch > 0 ? entryEpoch : undefined,
      exitTickTime: Number.isFinite(exitEpoch) && exitEpoch > 0 ? exitEpoch : undefined,
    };
  }

  private request(payload: Record<string, unknown>, type: string, timeoutMs = DEFAULT_TIMEOUT): Promise<unknown> {
    const reqId = this.nextReqId();
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('private socket not open'));
        return;
      }
      const timeout = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error(`${type} timeout`));
      }, timeoutMs);
      this.pending.set(reqId, { resolve, reject, type, timeout });
      this.send({ ...payload, req_id: reqId });
    });
  }

  private send(msg: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  async getQuote(args: {
    direction: DigitContractKind;
    barrier: number;
    amount: number;
    currency: string;
    duration: number;
    durationUnit: 't' | 'm' | 's';
    symbol: string;
    basis?: 'stake' | 'payout';
  }): Promise<QuoteResult> {
    const requestSentAt = Date.now();
    const msg = (await this.request(
      proposal({
        ...args,
        reqId: 0,
      }),
      'proposal',
      10000,
    )) as any;
    const p = msg?.proposal;
    if (!p?.id) throw new Error('proposal unavailable');
    return {
      id: String(p.id),
      askPrice: Number(p.ask_price),
      payout: Number(p.payout),
      spot: Number(p.spot ?? 0),
      barrier: args.barrier,
      direction: args.direction,
      requestSentAt,
      receivedAt: Date.now(),
      roundTripMs: Date.now() - requestSentAt,
      basis: args.basis ?? 'stake',
    };
  }

  async getMultiplierQuote(args: {
    direction: MultiplierDirection;
    amount: number;
    currency: string;
    symbol: string;
    multiplier: number;
    takeProfit?: number;
    stopLoss?: number;
    basis?: 'stake' | 'payout';
  }): Promise<MultiplierQuoteResult> {
    const requestSentAt = Date.now();
    const msg = (await this.request(
      multiplierProposal({ ...args, reqId: 0 }),
      'multiplier proposal',
      10000,
    )) as any;
    const p = msg?.proposal;
    if (!p?.id) throw new Error('multiplier proposal unavailable');
    return {
      id: String(p.id),
      askPrice: Number(p.ask_price),
      payout: Number(p.payout),
      spot: Number(p.spot ?? 0),
      direction: args.direction,
      multiplier: args.multiplier,
      requestSentAt,
      receivedAt: Date.now(),
      roundTripMs: Date.now() - requestSentAt,
      basis: args.basis ?? 'stake',
    };
  }

  async getAvailableContracts(symbol: string): Promise<Array<{ contract_type?: string }>> {
    const msg = (await this.request(contractsFor(symbol, 0), 'contracts_for', 10000)) as any;
    return Array.isArray(msg?.contracts_for?.available) ? msg.contracts_for.available : [];
  }

  async placeBuy(proposalId: string, price: number): Promise<{ contractId: string; payout: number; buyPrice: number; purchaseTime: number }> {
    const msg = (await this.request(buy(proposalId, price, 0), 'buy', 12000)) as any;
    const b = msg?.buy;
    if (!b?.contract_id) throw new Error('buy rejected');
    return {
      contractId: String(b.contract_id),
      payout: Number(b.payout ?? 0),
      buyPrice: Number(b.buy_price ?? price),
      purchaseTime: Number(b.purchase_time ?? Math.floor(Date.now() / 1000)),
    };
  }

  async sellContract(contractId: string, price = 0): Promise<{ contractId: string; soldFor: number; balanceAfter: number | null; transactionId: string; referenceId: string }> {
    const msg = (await this.request(sell(contractId, price, 0), 'sell', 12000)) as any;
    const s = msg?.sell;
    if (!s?.contract_id) throw new Error('sell rejected');
    const balanceAfter = Number(s.balance_after);
    if (Number.isFinite(balanceAfter)) {
      this.persistBalance(balanceAfter);
      this.onBalance?.(balanceAfter);
    }
    return {
      contractId: String(s.contract_id),
      soldFor: Number(s.sold_for ?? 0),
      balanceAfter: Number.isFinite(balanceAfter) ? balanceAfter : null,
      transactionId: String(s.transaction_id ?? ''),
      referenceId: String(s.reference_id ?? ''),
    };
  }

  async settleContract(contractId: string, onUpdate: (u: ContractUpdate) => void): Promise<ContractUpdate> {
    return new Promise((resolve) => {
      let done = false;
      const subs = this.contractSubs.get(contractId) ?? new Set();
      const wrapped = (update: ContractUpdate): void => finish(update);
      subs.add(wrapped);
      this.contractSubs.set(contractId, subs);

      const finish = (update: ContractUpdate): void => {
        if (done) return;
        if (update.settled) {
          done = true;
          clearTimeout(hard);
          subs.delete(wrapped);
          resolve(update);
        } else {
          onUpdate(update);
        }
      };

      // Never let a settlement hang forever: resolve as unsettled so the
      // automation can reconcile/expire the trade instead of stalling on it.
      const hard = setTimeout(() => {
        if (done) return;
        done = true;
        subs.delete(wrapped);
        resolve({ contractId, status: 'open', profit: 0, sellPrice: 0, buyPrice: 0, settled: false });
      }, 8000);

      this.request(proposalOpenContract(contractId, 0, true), 'proposal_open_contract', 20000)
        .then((msg) => {
          const c = (msg as any)?.proposal_open_contract;
          if (c?.contract_id) finish(this.normalizeContract(c));
        })
        .catch(() => {
          if (done) return;
          done = true;
          clearTimeout(hard);
          subs.delete(wrapped);
          resolve({ contractId, status: 'open', profit: 0, sellPrice: 0, buyPrice: 0, settled: false });
        });
    });
  }

  /**
   * Read the broker's current contract state once, without creating a long
   * lived subscription. Account switching uses this authoritative snapshot to
   * distinguish a genuinely open position from an old local pending row.
   */
  async getContractSnapshot(contractId: string): Promise<ContractUpdate> {
    const msg = (await this.request(
      proposalOpenContract(contractId, 0, false),
      'proposal_open_contract',
      DEFAULT_TIMEOUT,
    )) as any;
    const contract = msg?.proposal_open_contract;
    if (!contract?.contract_id) throw new Error('contract snapshot unavailable');
    return this.normalizeContract(contract);
  }

  /** IDs of contracts that Deriv currently considers open for this account. */
  async getOpenContractIds(): Promise<Set<string>> {
    const msg = (await this.request({ portfolio: 1 }, 'portfolio', DEFAULT_TIMEOUT)) as any;
    const contracts = Array.isArray(msg?.portfolio?.contracts) ? msg.portfolio.contracts : [];
    return new Set(contracts
      .map((contract: { contract_id?: unknown; contractId?: unknown }) => contract.contract_id ?? contract.contractId)
      .filter((contractId: unknown): contractId is string | number => contractId !== undefined && contractId !== null)
      .map((contractId: string | number) => String(contractId)));
  }

  disconnect(): void {
    this.stopPing();
    this.connected = false;
    this.socketAccountId = null;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    // Reject rather than merely clearing: callers must never remain stuck
    // forever while a stale socket is being replaced.
    this.rejectPending('private socket disconnected');
    this.contractSubs.clear();
  }

  async reconnect(token: string, accountId?: string): Promise<SessionInfo> {
    if (this.reconnectPromise) return this.reconnectPromise;
    this.reconnectPromise = (async () => {
      this.disconnect();
      // Small delay to ensure old socket is fully closed
      await new Promise((resolve) => setTimeout(resolve, 100));
      return this.connect(token, accountId);
    })().finally(() => {
      this.reconnectPromise = null;
    });
    return this.reconnectPromise;
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN && Date.now() - this.lastMessageAt > 60_000) {
        console.warn('[private] no inbound data for 60s; reconnecting stale account socket');
        this.ws.close();
        return;
      }
      this.send(ping());
    }, 30000);
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }
}
