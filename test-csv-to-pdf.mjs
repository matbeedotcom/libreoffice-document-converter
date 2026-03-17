import { createSubprocessConverter } from './dist/server.js';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

async function main() {
  console.log('[Test] Creating subprocess converter...');
  
  const converter = await createSubprocessConverter({
    wasmPath: join(__dirname, 'wasm'),
    verbose: true,
    onProgress: (p) => console.log(`[Progress] ${p.phase} - ${p.percent}% - ${p.message}`),
  });

  console.log('[Test] Converter ready!');

  try {
    // Read the CSV file
    const csvPath = join(__dirname, 'tests/sample.csv');
    const csvData = readFileSync(csvPath);
    console.log(`[Test] Read CSV file: ${csvData.length} bytes`);

    // Convert to PDF
    console.log('[Test] Converting CSV to PDF...');
    const startTime = Date.now();
    
    const result = await converter.convert(
      csvData,
      { outputFormat: 'pdf', inputFormat: 'csv' },
      'sample.csv'
    );

    const elapsed = Date.now() - startTime;
    console.log(`[Test] Conversion completed in ${elapsed}ms`);
    console.log(`[Test] Output: ${result.filename}, ${result.data.length} bytes, ${result.mimeType}`);

    // Save the PDF
    const outputPath = join(__dirname, 'tests/sample-output.pdf');
    writeFileSync(outputPath, result.data);
    console.log(`[Test] Saved PDF to: ${outputPath}`);

    // Verify it's a valid PDF
    const pdfHeader = Buffer.from(result.data.slice(0, 5)).toString('ascii');
    console.log(`[Test] PDF header: ${pdfHeader}`);
    
    if (pdfHeader === '%PDF-') {
      console.log('[Test] ✅ SUCCESS: Valid PDF generated!');
    } else {
      console.log('[Test] ❌ FAILED: Output is not a valid PDF');
    }

  } catch (error) {
    console.error('[Test] ❌ FAILED:', error.message);
    console.error(error.stack);
  } finally {
    console.log('[Test] Destroying converter...');
    await converter.destroy();
    console.log('[Test] Done!');
  }
}

main().catch(console.error);
