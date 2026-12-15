#!/usr/bin/env node
/**
 * Heap Snapshot Capture Script
 * 
 * Capture heap snapshot và analyze top objects
 * Chạy standalone, không cần bot đang chạy
 */

const v8 = require('v8');
const fs = require('fs');
const path = require('path');

const SNAPSHOT_DIR = path.join(__dirname, 'heap-snapshots');
const TIMESTAMP = new Date().toISOString().replace(/[:.]/g, '-');
const SNAPSHOT_FILE = path.join(SNAPSHOT_DIR, `heap-snapshot-${TIMESTAMP}.heapsnapshot`);
const ANALYSIS_FILE = path.join(SNAPSHOT_DIR, `heap-analysis-${TIMESTAMP}.json`);

// Ensure directory exists
if (!fs.existsSync(SNAPSHOT_DIR)) {
  fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
}

console.log('[HeapCapture] Capturing heap snapshot...');

// Capture heap snapshot (Chrome DevTools format)
v8.writeHeapSnapshot(SNAPSHOT_FILE);
console.log(`[HeapCapture] Snapshot saved: ${SNAPSHOT_FILE}`);
console.log(`[HeapCapture] Size: ${(fs.statSync(SNAPSHOT_FILE).size / 1024 / 1024).toFixed(2)} MB`);

// Analyze heap
const heapStats = v8.getHeapStatistics();
const heapSpaceStats = v8.getHeapSpaceStatistics();

const analysis = {
  timestamp: new Date().toISOString(),
  heapStatistics: {
    total_heap_size: `${(heapStats.total_heap_size / 1024 / 1024).toFixed(2)} MB`,
    total_heap_size_executable: `${(heapStats.total_heap_size_executable / 1024 / 1024).toFixed(2)} MB`,
    total_physical_size: `${(heapStats.total_physical_size / 1024 / 1024).toFixed(2)} MB`,
    total_available_size: `${(heapStats.total_available_size / 1024 / 1024).toFixed(2)} MB`,
    used_heap_size: `${(heapStats.used_heap_size / 1024 / 1024).toFixed(2)} MB`,
    heap_size_limit: `${(heapStats.heap_size_limit / 1024 / 1024).toFixed(2)} MB`,
    malloced_memory: `${(heapStats.malloced_memory / 1024 / 1024).toFixed(2)} MB`,
    does_zap_garbage: heapStats.does_zap_garbage,
  },
  heapSpaceStatistics: heapSpaceStats.map(space => ({
    space_name: space.space_name,
    space_size: `${(space.space_size / 1024 / 1024).toFixed(2)} MB`,
    space_used_size: `${(space.space_used_size / 1024 / 1024).toFixed(2)} MB`,
    space_available_size: `${(space.space_available_size / 1024 / 1024).toFixed(2)} MB`,
    physical_space_size: `${(space.physical_space_size / 1024 / 1024).toFixed(2)} MB`,
  })),
  memoryUsage: process.memoryUsage(),
};

// Save analysis
fs.writeFileSync(ANALYSIS_FILE, JSON.stringify(analysis, null, 2));
console.log(`[HeapCapture] Analysis saved: ${ANALYSIS_FILE}`);

// Print summary
console.log('\n=== Heap Summary ===');
console.log(`Used: ${analysis.heapStatistics.used_heap_size}`);
console.log(`Total: ${analysis.heapStatistics.total_heap_size}`);
console.log(`Limit: ${analysis.heapStatistics.heap_size_limit}`);
console.log(`Physical: ${analysis.heapStatistics.total_physical_size}`);
console.log('\n=== Heap Spaces ===');
heapSpaceStats.forEach(space => {
  console.log(`${space.space_name}: ${(space.space_used_size / 1024 / 1024).toFixed(2)} MB used`);
});

console.log('\n[HeapCapture] Complete');
console.log(`Snapshot: ${SNAPSHOT_FILE}`);
console.log(`Analysis: ${ANALYSIS_FILE}`);
