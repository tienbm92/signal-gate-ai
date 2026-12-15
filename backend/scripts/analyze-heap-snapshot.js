#!/usr/bin/env node
/**
 * Heap Snapshot Analyzer — Parse .heapsnapshot and find top memory consumers
 */

const fs = require('fs');
const path = require('path');

const SNAPSHOT_DIR = path.join(__dirname, '..', 'heap-snapshots');

function analyzeSnapshot(filepath) {
  console.log(`\n=== Analyzing: ${path.basename(filepath)} ===`);
  console.log(`File size: ${(fs.statSync(filepath).size / 1024 / 1024).toFixed(2)} MB\n`);

  const raw = fs.readFileSync(filepath, 'utf8');
  const data = JSON.parse(raw);

  const nodes = data.nodes;
  const edges = data.edges;
  const strings = data.strings;

  // Parse node structure — Chrome DevTools snapshot format
  const nodeFields = data.snapshot.meta.node_fields;
  const nodeTypes = data.snapshot.meta.node_types[0];
  const edgeFields = data.snapshot.meta.edge_fields;

  const nodeSize = nodeFields.length; // fields per node

  console.log(`Nodes: ${data.snapshot.nodeCount}`);
  console.log(`Edges: ${data.snapshot.edgeCount}`);
  console.log(`Node fields: ${nodeFields.join(', ')}`);
  console.log('');

  // Analyze by constructor/function name
  const byConstructor = new Map();
  const byType = new Map();
  const byRetainer = new Map();

  for (let i = 0; i < nodes.length; i += nodeSize) {
    const typeIdx = nodes[i + nodeFields.indexOf('type')];
    const nameIdx = nodes[i + nodeFields.indexOf('name')];
    const id = nodes[i + nodeFields.indexOf('id')];
    const selfSize = nodes[i + nodeFields.indexOf('self_size')];
    const edgeCount = nodes[i + nodeFields.indexOf('edge_count')];

    const name = strings[nameIdx] || '(anonymous)';
    const typeName = nodeTypes[typeIdx] || 'unknown';

    if (selfSize > 0) {
      // Group by constructor name
      if (!byConstructor.has(name)) {
        byConstructor.set(name, { count: 0, totalSize: 0 });
      }
      const entry = byConstructor.get(name);
      entry.count++;
      entry.totalSize += selfSize;

      // Group by type
      if (!byType.has(typeName)) {
        byType.set(typeName, { count: 0, totalSize: 0 });
      }
      const typeEntry = byType.get(typeName);
      typeEntry.count++;
      typeEntry.totalSize += selfSize;
    }
  }

  // Sort by total size
  const sortedByConstructor = [...byConstructor.entries()]
    .sort((a, b) => b[1].totalSize - a[1].totalSize)
    .slice(0, 30);

  const sortedByType = [...byType.entries()]
    .sort((a, b) => b[1].totalSize - a[1].totalSize);

  console.log('=== Top 30 by Constructor Name (self_size) ===');
  console.log('Name'.padEnd(50) + 'Count'.padStart(10) + 'Size'.padStart(15));
  console.log('-'.repeat(75));
  for (const [name, data] of sortedByConstructor) {
    console.log(
      name.substring(0, 48).padEnd(50) +
      String(data.count).padStart(10) +
      `${(data.totalSize / 1024 / 1024).toFixed(3)} MB`.padStart(15)
    );
  }

  console.log('\n=== By Type ===');
  for (const [type, data] of sortedByType) {
    console.log(
      type.padEnd(30) +
      String(data.count).padStart(10) +
      `${(data.totalSize / 1024 / 1024).toFixed(3)} MB`.padStart(15)
    );
  }

  // Find large objects (> 100KB self_size)
  const largeObjects = [];
  for (let i = 0; i < nodes.length; i += nodeSize) {
    const selfSize = nodes[i + nodeFields.indexOf('self_size')];
    const nameIdx = nodes[i + nodeFields.indexOf('name')];
    const name = strings[nameIdx] || '(anonymous)';
    
    if (selfSize > 100 * 1024) { // > 100KB
      largeObjects.push({ name, size: selfSize });
    }
  }

  largeObjects.sort((a, b) => b.size - a.size);
  
  if (largeObjects.length > 0) {
    console.log('\n=== Large Objects (> 100KB) ===');
    for (const obj of largeObjects.slice(0, 20)) {
      console.log(`  ${obj.name.substring(0, 60).padEnd(62)} ${(obj.size / 1024).toFixed(1)} KB`);
    }
  }

  // Find large strings
  const largeStrings = [];
  for (let i = 0; i < nodes.length; i += nodeSize) {
    const typeIdx = nodes[i + nodeFields.indexOf('type')];
    const selfSize = nodes[i + nodeFields.indexOf('self_size')];
    const nameIdx = nodes[i + nodeFields.indexOf('name')];
    const typeName = nodeTypes[typeIdx] || '';
    
    if (typeName === 'string' && selfSize > 10 * 1024) { // > 10KB strings
      largeStrings.push({ 
        preview: strings[nameIdx]?.substring(0, 100) || '(empty)', 
        size: selfSize 
      });
    }
  }

  largeStrings.sort((a, b) => b.size - a.size);
  
  if (largeStrings.length > 0) {
    console.log('\n=== Large Strings (> 10KB) ===');
    for (const s of largeStrings.slice(0, 20)) {
      console.log(`  ${(s.size / 1024).toFixed(1)} KB | ${s.preview.substring(0, 80)}`);
    }
  }

  // Find large arrays
  const largeArrays = [];
  for (let i = 0; i < nodes.length; i += nodeSize) {
    const typeIdx = nodes[i + nodeFields.indexOf('type')];
    const selfSize = nodes[i + nodeFields.indexOf('self_size')];
    const nameIdx = nodes[i + nodeFields.indexOf('name')];
    const typeName = nodeTypes[typeIdx] || '';
    const name = strings[nameIdx] || '';
    
    if ((typeName === 'array' || name.includes('Array')) && selfSize > 10 * 1024) {
      largeArrays.push({ name: name || typeName, size: selfSize });
    }
  }

  largeArrays.sort((a, b) => b.size - a.size);
  
  if (largeArrays.length > 0) {
    console.log('\n=== Large Arrays (> 10KB) ===');
    for (const a of largeArrays.slice(0, 20)) {
      console.log(`  ${(a.size / 1024).toFixed(1)} KB | ${a.name.substring(0, 60)}`);
    }
  }

  // Summary
  const totalSelfSize = sortedByConstructor.reduce((sum, [, d]) => sum + d.totalSize, 0);
  console.log(`\n=== Summary ===`);
  console.log(`Total self_size: ${(totalSelfSize / 1024 / 1024).toFixed(2)} MB`);
  console.log(`Total nodes: ${data.snapshot.nodeCount}`);
  console.log(`Total strings: ${strings.length}`);
}

// Analyze all snapshots or specific one
const args = process.argv.slice(2);
const snapshots = args.length > 0
  ? args.map(a => path.resolve(a))
  : fs.readdirSync(SNAPSHOT_DIR)
      .filter(f => f.endsWith('.heapsnapshot'))
      .sort()
      .map(f => path.join(SNAPSHOT_DIR, f));

if (snapshots.length === 0) {
  console.log('No heap snapshots found in', SNAPSHOT_DIR);
  process.exit(1);
}

for (const snap of snapshots) {
  if (fs.existsSync(snap)) {
    analyzeSnapshot(snap);
  } else {
    console.log(`File not found: ${snap}`);
  }
}
