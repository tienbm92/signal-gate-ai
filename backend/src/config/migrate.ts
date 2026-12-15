/**
 * Migration script: YAML → JSON config extraction.
 *
 * Checks for existing YAML domain config files in config/.
 * If none exist (they don't for the new domain structure),
 * generates default JSON files from the balanced preset.
 *
 * Usage: npx ts-node backend/src/config/migrate.ts
 */

import * as fs from 'fs';
import * as path from 'path';
import { PRESETS } from './presets';
import { DomainConfigLoader } from './domainLoader';

// ─── Config ───────────────────────────────────────────────────────────────

const PROJECT_ROOT = path.resolve(__dirname, '../../../');
const CONFIG_DIR = path.join(PROJECT_ROOT, 'config');
const PRESET_NAME = 'balanced';

// Domain schema keys and their corresponding JSON output files
const DOMAIN_SCHEMA_KEYS = [
    'mfr',
    'direction',
    'signal',
    'decision',
    'entry',
    'position',
    'learning',
];

// ─── Migration ────────────────────────────────────────────────────────────

function migrate(): void {
    console.log('=== Config Migration: YAML → JSON ===\n');

    // Check if config directory exists
    if (!fs.existsSync(CONFIG_DIR)) {
        console.log(`Creating config directory: ${CONFIG_DIR}`);
        fs.mkdirSync(CONFIG_DIR, { recursive: true });
    }

    // Check for existing YAML domain config files
    const yamlFiles = fs.readdirSync(CONFIG_DIR).filter((f) => f.endsWith('.yaml') || f.endsWith('.yml'));
    console.log(`Found ${yamlFiles.length} YAML file(s) in config/:`);
    yamlFiles.forEach((f) => console.log(`  - ${f}`));
    console.log('');

    // None of these are domain-specific configs for our new structure
    const domainYamlFiles = yamlFiles.filter((f) =>
        DOMAIN_SCHEMA_KEYS.some((key) => f.startsWith(key))
    );

    if (domainYamlFiles.length > 0) {
        console.log('Found domain-specific YAML files:');
        domainYamlFiles.forEach((f) => console.log(`  - ${f}`));
        console.log('TODO: Parse and migrate these YAML files to JSON.\n');
        console.log('Note: This script currently generates defaults from presets.');
        console.log('Manual migration is needed for custom YAML configs.\n');
    } else {
        console.log('No domain-specific YAML configs found.');
        console.log('Generating defaults from preset: ' + PRESET_NAME + '\n');
    }

    // Generate JSON from preset
    const preset = PRESETS[PRESET_NAME];
    const loader = new DomainConfigLoader(CONFIG_DIR);
    let generated = 0;
    let skipped = 0;

    for (const schemaKey of DOMAIN_SCHEMA_KEYS) {
        const jsonPath = path.join(CONFIG_DIR, `${schemaKey}.json`);

        if (fs.existsSync(jsonPath)) {
            console.log(`  SKIP  ${schemaKey}.json — already exists`);
            skipped++;
            continue;
        }

        const data = (preset as any)[schemaKey];
        if (!data) {
            console.log(`  WARN  No preset data for '${schemaKey}' — skipping`);
            skipped++;
            continue;
        }

        // Validate before writing
        const validated = loader.validate(schemaKey, data);
        if (validated.success === false) {
            console.log(`  ERROR ${schemaKey}.json — validation failed: ${validated.error}`);
            continue;
        }

        fs.writeFileSync(jsonPath, JSON.stringify(validated.data, null, 2), 'utf-8');
        console.log(`  WRITE ${schemaKey}.json — ${Object.keys(validated.data).length} top-level keys`);
        generated++;
    }

    console.log(`\nDone: ${generated} generated, ${skipped} skipped`);
    console.log(`JSON files are in: ${CONFIG_DIR}`);
}

// ─── Run ──────────────────────────────────────────────────────────────────

migrate();
