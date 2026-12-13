import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from './migrations.js';
import { seedDatabase } from './seed.js';

export interface QuietFailDbOptions {
  dbPath?: string;
  seed?: boolean;
}

export function resolveDbPath(overridePath?: string): string {
  if (overridePath) {
    return overridePath;
  }
  if (process.env.QUIETFAIL_DB_PATH) {
    return process.env.QUIETFAIL_DB_PATH;
  }
  return path.resolve(process.cwd(), 'data', 'quietfail.db');
}

export function openDatabase(options: QuietFailDbOptions = {}): DatabaseSync {
  const dbPath = resolveDbPath(options.dbPath);

  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }

  runMigrations(db);

  if (options.seed !== false) {
    seedDatabase(db);
  }

  return db;
}
