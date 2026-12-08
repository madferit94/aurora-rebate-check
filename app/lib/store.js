// 앱이 실행되며 생긴 기록(요청 상태·승인·작업·이력)을 저장한다.
// AXHub에서는 DATABASE_URL 로 PostgreSQL 에 저장하고, 내 컴퓨터에서는 메모리에만 둔다.

function emptyState() {
  return { seq: 0, corrections: [], cases: {}, tasks: [], log: [], payments: {} };
}

function createStore() {
  const url = process.env.DATABASE_URL;
  let pool = null;
  let cache = null;
  let queue = Promise.resolve();

  async function ensureLoaded() {
    if (cache) return cache;
    if (!url) {
      cache = emptyState();
      return cache;
    }
    const { Pool } = require("pg");
    // AXHub DB 는 SSL 을 쓰지 않는다.
    pool = new Pool({ connectionString: url, ssl: false, max: 3 });
    await pool.query(
      "CREATE TABLE IF NOT EXISTS app_state (id integer PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())",
    );
    const found = await pool.query("SELECT data FROM app_state WHERE id = 1");
    cache = found.rows.length ? found.rows[0].data : emptyState();
    return cache;
  }

  async function save() {
    if (!pool) return;
    await pool.query(
      "INSERT INTO app_state (id, data, updated_at) VALUES (1, $1, now()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()",
      [JSON.stringify(cache)],
    );
  }

  // 한 번에 하나씩만 바꾼다. 바꾸다 실패하면 저장하지 않고 이전 상태로 돌린다.
  function update(fn) {
    const run = queue.then(async () => {
      const state = await ensureLoaded();
      const backup = JSON.stringify(state);
      try {
        const result = await fn(state);
        await save();
        return result;
      } catch (error) {
        cache = JSON.parse(backup);
        throw error;
      }
    });
    queue = run.catch(() => {});
    return run;
  }

  async function read() {
    await queue;
    return ensureLoaded();
  }

  return { read, update, kind: url ? "PostgreSQL" : "메모리(재시작하면 사라짐)" };
}

module.exports = { createStore, emptyState };
