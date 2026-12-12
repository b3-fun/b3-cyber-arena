import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { BattleRecord } from "./types.ts";

export class BattleStore {
  readonly db: DatabaseSync;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS battles (
        id TEXT PRIMARY KEY,
        scenario_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_battles_created ON battles(created_at DESC);
    `);
  }

  save(battle: BattleRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO battles (id, scenario_id, status, created_at, payload)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        payload = excluded.payload
    `);
    stmt.run(battle.id, battle.scenario_id, battle.status, battle.created_at, JSON.stringify(battle));
  }

  get(id: string): BattleRecord | null {
    const row = this.db.prepare("SELECT payload FROM battles WHERE id = ?").get(id) as
      | { payload: string }
      | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.payload) as BattleRecord;
    } catch {
      return null;
    }
  }

  list(limit = 20): BattleRecord[] {
    const rows = this.db
      .prepare("SELECT payload FROM battles ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Array<{ payload: string }>;
    const out: BattleRecord[] = [];
    for (const r of rows) {
      try {
        out.push(JSON.parse(r.payload) as BattleRecord);
      } catch {
        // skip corrupted row
      }
    }
    return out;
  }

  delete(id: string): boolean {
    const res = this.db.prepare("DELETE FROM battles WHERE id = ?").run(id);
    return Number(res.changes || 0) > 0;
  }

  close(): void {
    this.db.close();
  }
}
