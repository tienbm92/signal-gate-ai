#!/usr/bin/env node
/**
 * V2 Database Migration Script
 *
 * Usage: npx ts-node src/db/migrate-v2.ts
 */

import * as fs from 'fs';
import * as path from 'path';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';

const DB_PATH = path.join(__dirname, '../data/signal-gate.db');
const MIGRATION_SQL = path.join(__dirname, 'migrations/v2-entry.sql');

async function runMigration(): Promise<void> {
  console.log('🔧 [V2 Migration] Starting...');

  // Check if DB exists
  if (!fs.existsSync(DB_PATH)) {
    console.error(`❌ [V2 Migration] Database not found: ${DB_PATH}`);
    process.exit(1);
  }

  // Backup database
  const backupPath = DB_PATH.replace('.db', '.db.backup-v2');
  console.log(`💾 [V2 Migration] Creating backup: ${backupPath}`);
  fs.copyFileSync(DB_PATH, backupPath);

  // Load migration SQL
  console.log('📄 [V2 Migration] Reading migration SQL...');
  const migrationSql = fs.readFileSync(MIGRATION_SQL, 'utf-8');

  // Open database with native sqlite3
  console.log('🔧 [V2 Migration] Loading database...');
  const db = await open({
    filename: DB_PATH,
    driver: sqlite3.Database
  });

  try {
    // Enable WAL mode
    await db.exec("PRAGMA journal_mode=WAL");
    await db.exec("PRAGMA foreign_keys=ON");

    // Run migration
    console.log('🚀 [V2 Migration] Executing SQL...');
    await db.exec(migrationSql);

    // Save changes (automatic in native sqlite3)
    console.log('💾 [V2 Migration] Saving database...');
    await db.exec("PRAGMA wal_checkpoint(PASSIVE)");

    // Verify tables created
    console.log('🔍 [V2 Migration] Verifying tables...');
    const tables = ['pending_predictions', 'entry_score_logs', 'contra_position_logs', 'sr_levels'];
    for (const table of tables) {
      const row = await db.get(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`, [table]);
      if (row) {
        console.log(`✅ [V2 Migration] Table '${table}' created successfully`);
      } else {
        console.error(`❌ [V2 Migration] Table '${table}' NOT created!`);
      }
    }

    console.log('✅ [V2 Migration] Completed successfully!');
    console.log(`📦 Backup saved at: ${backupPath}`);

  } catch (error) {
    console.error('❌ [V2 Migration] Failed:', error);
    console.log('🔄 [V2 Migration] Restoring from backup...');
    fs.copyFileSync(backupPath, DB_PATH);
    console.log('✅ [V2 Migration] Restored from backup');
    process.exit(1);
  } finally {
    await db.close();
  }
}

runMigration();
