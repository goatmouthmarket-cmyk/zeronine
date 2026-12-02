import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MultiplayerStore } from '../src/execution/multiplayerStore.ts';

type Row = Record<string, unknown>;
type QueryResult = { rows: Row[]; rowCount?: number };

const insertRefusal = () => Object.assign(
  new Error('new row violates check constraint "contracts_direction_check"'),
  { code: '23514' },
);

function storeWith(pool: unknown): MultiplayerStore {
  const store = new MultiplayerStore('postgresql://user:pass@db.example.com:5432/postgres');
  (store as unknown as { pool: unknown }).pool = pool;
  return store;
}

test('a parity reservation repairs the legacy direction check and retries once', async () => {
  const statements: string[] = [];
  let inserts = 0;
  const client = {
    query: async (sql: string): Promise<QueryResult> => {
      statements.push(sql);
      if (/pg_get_constraintdef/.test(sql)) {
        return { rows: [{ def: "CHECK ((direction = ANY (ARRAY[''::text, 'over'::text, 'under'::text])))" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  const pool = {
    query: async (sql: string): Promise<QueryResult> => {
      statements.push(sql);
      inserts += 1;
      if (inserts === 1) throw insertRefusal();
      return { rows: [{ id: 'reservation-1' }], rowCount: 1 };
    },
    connect: async () => client,
    on() {},
    end: async () => {},
  };
  const store = storeWith(pool);
  const id = await store.reserve('deriv:1', 'idem-key-1', { market: 'R_100', direction: 'odd', barrier: 0, stake: 1, mode: 'demo' });
  assert.equal(id, 'reservation-1');
  assert.equal(inserts, 2, 'the reservation is retried exactly once');
  const repair = statements.find(statement => /add constraint contracts_direction_check/.test(statement));
  assert.ok(repair, 'the direction check is rebuilt');
  for (const direction of ['over', 'under', 'even', 'odd', 'matches', 'differs']) {
    assert.ok(repair!.includes(`'${direction}'`), `the repaired check accepts ${direction}`);
  }
  await store.close();
});

test('an already-active contract still surfaces as the unique violation', async () => {
  const pool = {
    query: async (): Promise<QueryResult> => { throw Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' }); },
    connect: async () => ({ query: async () => ({ rows: [], rowCount: 0 }), release() {} }),
    on() {},
    end: async () => {},
  };
  const store = storeWith(pool);
  await assert.rejects(
    () => store.reserve('deriv:1', 'idem-key-2', { market: 'R_100', direction: 'even', barrier: 0, stake: 1, mode: 'demo' }),
    (error: { code?: string }) => error.code === '23505',
  );
  await store.close();
});

test('the migration that ships the schema change matches the runtime repair', () => {
  const migration = readFileSync('supabase/migrations/202612020001_multiplayer_digit_directions.sql', 'utf8');
  assert.match(migration, /drop constraint if exists contracts_direction_check/);
  assert.match(migration, /direction in \('', 'over', 'under', 'even', 'odd', 'matches', 'differs'\)/);
  const trading = readFileSync('src/api/playerTrading.ts', 'utf8');
  assert.match(trading, /code === '23505'/, 'only a duplicate reservation is reported as an open contract');
});
