import type { DeliveryStatus, Stop } from '../types';
import { FINAL_STATUSES } from '../types';
import { uuid } from '../util';

/** Platformonafhankelijke key-value opslag (localStorage, AsyncStorage, SecureStore, geheugen). */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export class MemoryStore implements KeyValueStore {
  private m = new Map<string, string>();
  async getItem(k: string) { return this.m.get(k) ?? null; }
  async setItem(k: string, v: string) { this.m.set(k, v); }
  async removeItem(k: string) { this.m.delete(k); }
}

export type MutationType = 'stop.update' | 'stop.insert' | 'stop.delete' | 'route.upsert' | 'route.patch' | 'route.delete' | 'event.insert' | 'settings.upsert';

export interface Mutation {
  id: string;
  type: MutationType;
  entityId: string;
  payload: Record<string, unknown>;
  /** Versie van de entiteit waarop deze wijziging gebaseerd is (optimistic concurrency). */
  baseVersion?: number;
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export type SyncOutcome =
  | { ok: true }
  | { ok: false; conflict: true; remote: Record<string, unknown> }
  | { ok: false; conflict?: false; retryable: boolean; error: string };

/** Verstuurt één mutatie naar de backend. */
export type MutationSender = (m: Mutation) => Promise<SyncOutcome>;

export interface ConflictResolver {
  (m: Mutation, remote: Record<string, unknown>): { action: 'retry'; payload: Record<string, unknown>; baseVersion?: number } | { action: 'drop' };
}

/**
 * Persistente wachtrij voor offline wijzigingen.
 * - Wijzigingen worden direct lokaal opgeslagen en later in volgorde verzonden.
 * - Opeenvolgende updates van dezelfde entiteit worden samengevoegd (minder netwerkverkeer).
 * - Conflicten worden opgelost via een resolver (standaard: resolveStopConflict).
 */
export class OfflineQueue {
  private items: Mutation[] = [];
  private loaded = false;
  private flushing: Promise<FlushResult> | null = null;
  private listeners = new Set<(pending: number) => void>();

  constructor(private store: KeyValueStore, private key = 'swiftroute.offlineQueue', private maxAttempts = 8) {}

  async load(): Promise<void> {
    if (this.loaded) return;
    const raw = await this.store.getItem(this.key);
    this.items = raw ? (JSON.parse(raw) as Mutation[]) : [];
    this.loaded = true;
  }

  private async persist() {
    await this.store.setItem(this.key, JSON.stringify(this.items));
    this.listeners.forEach((l) => l(this.items.length));
  }

  onChange(l: (pending: number) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  async enqueue(m: Omit<Mutation, 'id' | 'createdAt' | 'attempts'>): Promise<Mutation> {
    await this.load();
    // Coalesce: een nog niet verzonden update van dezelfde entiteit wordt samengevoegd.
    if (m.type === 'stop.update' || m.type === 'route.upsert' || m.type === 'route.patch' || m.type === 'settings.upsert') {
      const existing = this.items.find((x) => x.type === m.type && x.entityId === m.entityId);
      if (existing) {
        existing.payload = { ...existing.payload, ...m.payload };
        await this.persist();
        return existing;
      }
    }
    if (m.type === 'stop.delete') {
      // Verwijder eerdere updates; als de insert nog in de wachtrij zat, valt alles weg.
      const hadInsert = this.items.some((x) => x.type === 'stop.insert' && x.entityId === m.entityId);
      this.items = this.items.filter((x) => x.entityId !== m.entityId);
      if (hadInsert) {
        await this.persist();
        return { ...m, id: uuid(), createdAt: new Date().toISOString(), attempts: 0 };
      }
    }
    const full: Mutation = { ...m, id: uuid(), createdAt: new Date().toISOString(), attempts: 0 };
    this.items.push(full);
    await this.persist();
    return full;
  }

  async pending(): Promise<Mutation[]> {
    await this.load();
    return [...this.items];
  }

  get size(): number {
    return this.items.length;
  }

  /** Verstuur alle wachtende wijzigingen. Veilig om gelijktijdig aan te roepen. */
  flush(send: MutationSender, resolve: ConflictResolver = defaultResolver): Promise<FlushResult> {
    if (!this.flushing) this.flushing = this.doFlush(send, resolve).finally(() => (this.flushing = null));
    return this.flushing;
  }

  private async doFlush(send: MutationSender, resolve: ConflictResolver): Promise<FlushResult> {
    await this.load();
    const result: FlushResult = { sent: 0, conflictsResolved: 0, dropped: 0, failed: 0, remaining: 0 };
    while (this.items.length) {
      const m = this.items[0];
      let outcome: SyncOutcome;
      try {
        outcome = await send(m);
      } catch (e) {
        outcome = { ok: false, retryable: true, error: e instanceof Error ? e.message : String(e) };
      }
      if (outcome.ok) {
        this.items.shift();
        result.sent++;
      } else if (outcome.conflict) {
        const r = resolve(m, outcome.remote);
        if (r.action === 'drop') {
          this.items.shift();
          result.dropped++;
        } else {
          m.payload = r.payload;
          m.baseVersion = r.baseVersion;
          m.attempts++;
          result.conflictsResolved++;
          if (m.attempts >= this.maxAttempts) {
            this.items.shift();
            result.dropped++;
          }
        }
      } else {
        m.attempts++;
        m.lastError = outcome.error;
        if (!outcome.retryable || m.attempts >= this.maxAttempts) {
          this.items.shift();
          result.dropped++;
        } else {
          result.failed++;
          break; // netwerk weg: stop en probeer later opnieuw (volgorde behouden)
        }
      }
      await this.persist();
    }
    await this.persist();
    result.remaining = this.items.length;
    return result;
  }
}

export interface FlushResult {
  sent: number;
  conflictsResolved: number;
  dropped: number;
  failed: number;
  remaining: number;
}

const STATUS_RANK: Record<DeliveryStatus, number> = {
  pending: 0,
  retry: 1,
  en_route: 2,
  not_home: 3,
  wrong_address: 3,
  refused: 3,
  delivered: 4,
};

/**
 * Conflictoplossing voor stops:
 *  - Afgeronde statussen winnen van niet-afgeronde (een afgeleverd pakket wordt nooit teruggezet naar "open").
 *  - Bij gelijke rang wint de meest recente wijziging (last-write-wins op updatedAt).
 *  - Overige velden (notities, afleverbewijs) worden samengevoegd.
 */
export function resolveStopConflict(local: Partial<Stop>, remote: Partial<Stop>): { merged: Partial<Stop>; winner: 'local' | 'remote' } {
  const ls = local.status, rs = remote.status;
  let winner: 'local' | 'remote';
  if (ls && rs && ls !== rs) {
    const lr = STATUS_RANK[ls], rr = STATUS_RANK[rs];
    const lFinal = FINAL_STATUSES.includes(ls), rFinal = FINAL_STATUSES.includes(rs);
    if (lFinal !== rFinal) winner = lFinal ? 'local' : 'remote';
    else if (lr !== rr) winner = lr > rr ? 'local' : 'remote';
    else winner = (local.updatedAt ?? '') >= (remote.updatedAt ?? '') ? 'local' : 'remote';
  } else {
    winner = (local.updatedAt ?? '') >= (remote.updatedAt ?? '') ? 'local' : 'remote';
  }
  const base = winner === 'local' ? { ...remote, ...local } : { ...local, ...remote };
  const notes = [remote.notes, local.notes].filter(Boolean) as string[];
  const mergedNotes = notes.length > 1 && notes[0] !== notes[1] ? notes.join(' / ') : notes[0];
  return {
    merged: { ...base, notes: mergedNotes, proof: local.proof ?? remote.proof, version: Math.max(local.version ?? 0, remote.version ?? 0) + 1 },
    winner,
  };
}

const defaultResolver: ConflictResolver = (m, remote) => {
  if (m.type === 'stop.update') {
    const { merged } = resolveStopConflict(m.payload as Partial<Stop>, remote as Partial<Stop>);
    return { action: 'retry', payload: merged as Record<string, unknown>, baseVersion: remote.version as number };
  }
  if (m.type === 'stop.delete' || m.type === 'route.delete') return { action: 'retry', payload: m.payload, baseVersion: remote.version as number };
  // route.upsert: lokale wijziging bovenop de nieuwste serverversie
  return { action: 'retry', payload: { ...remote, ...m.payload }, baseVersion: remote.version as number };
};
