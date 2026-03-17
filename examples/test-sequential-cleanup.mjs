/**
 * Test sequential subprocess converter cleanup
 */
import { createSubprocessConverter } from '../dist/index.js';
import fs from 'fs/promises';
import { execSync } from 'child_process';

async function getMemoryUsage() {
  const used = process.memoryUsage();
  return {
    heapUsed: Math.round(used.heapUsed / 1024 / 1024),
    heapTotal: Math.round(used.heapTotal / 1024 / 1024),
    rss: Math.round(used.rss / 1024 / 1024),
  };
}

function countNodeChildren() {
  // Count only node processes that are children (exclude the pgrep shell itself)
  try {
    const output = execSync(`pgrep -P ${process.pid} -x node 2>/dev/null | wc -l`, { encoding: 'utf8' });
    return parseInt(output.trim(), 10);
  } catch {
    return 0;
  }
}

async function runConversion(iteration) {
  console.log(`\n--- Iteration ${iteration} ---`);
  
  const memBefore = await getMemoryUsage();
  const childrenBefore = countNodeChildren();
  console.log(`Before: RSS=${memBefore.rss}MB, Heap=${memBefore.heapUsed}MB, Node children=${childrenBefore}`);

  const converter = await createSubprocessConverter({
    wasmPath: './wasm',
    verbose: false,
  });

  const childrenDuring = countNodeChildren();
  console.log(`After init: Node children=${childrenDuring}`);

  // Do a conversion
  const xlsxData = await fs.readFile('tests/Darkslope_Jan17TourItinerary.xlsx');
  const start = Date.now();
  const result = await converter.convert(xlsxData, { 
    inputFormat: 'xlsx',
    outputFormat: 'pdf' 
  }, 'test.xlsx');
  console.log(`Conversion: ${result.data.length} bytes in ${Date.now() - start}ms`);

  // Destroy
  await converter.destroy();
  
  // Give time for cleanup
  await new Promise(r => setTimeout(r, 200));
  
  // Force GC if available
  if (global.gc) global.gc();

  const memAfter = await getMemoryUsage();
  const childrenAfter = countNodeChildren();
  console.log(`After destroy: RSS=${memAfter.rss}MB, Heap=${memAfter.heapUsed}MB, Node children=${childrenAfter}`);
  
  if (childrenAfter > childrenBefore) {
    console.log(`⚠️  WARNING: ${childrenAfter - childrenBefore} node child process(es) leaked!`);
  } else {
    console.log(`✓ Node child processes cleaned up`);
  }
  
  return { memBefore, memAfter, childrenBefore, childrenDuring, childrenAfter };
}

async function main() {
  console.log('Testing sequential subprocess converter cleanup');
  console.log('='.repeat(60));
  console.log(`Parent PID: ${process.pid}`);

  const iterations = 3;
  const results = [];

  for (let i = 1; i <= iterations; i++) {
    const result = await runConversion(i);
    results.push(result);
  }

  console.log('\n' + '='.repeat(60));
  console.log('Summary:');
  
  let hasLeaks = false;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const leaked = r.childrenAfter - r.childrenBefore;
    if (leaked > 0) {
      console.log(`  Iteration ${i + 1}: ❌ ${leaked} leaked process(es)`);
      hasLeaks = true;
    } else {
      console.log(`  Iteration ${i + 1}: ✓ Clean (${r.childrenBefore} -> ${r.childrenDuring} -> ${r.childrenAfter})`);
    }
  }

  const finalChildren = countNodeChildren();
  console.log(`\nFinal node child processes: ${finalChildren}`);
  
  // Memory trend
  const firstRss = results[0].memAfter.rss;
  const lastRss = results[results.length - 1].memAfter.rss;
  const memGrowth = lastRss - firstRss;
  console.log(`Memory growth over ${iterations} iterations: ${memGrowth}MB`);
  
  if (hasLeaks) {
    console.log('\n❌ FAILED: Process leaks detected');
    process.exit(1);
  } else {
    console.log('\n✓ PASSED: All processes cleaned up properly');
    process.exit(0);
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
