#!/usr/bin/env node
import fs from 'node:fs';
import { auditPdfMetadataBytes, scrubPdfBytesLossless } from '../dist/index.js';

function usage() {
  console.log(`pdf-metadata-scrub — Zero-dependency lossless PDF metadata & XMP scrubber

Usage:
  pdf-metadata-scrub --audit <input.pdf> [--json]
  pdf-metadata-scrub <input.pdf> -o <clean.pdf> [--json]

Options:
  --audit      Inspect /Info fields, XMP byte count, and trailer /ID without writing
  -o, --out    Output file path for scrubbed PDF
  --json       Print structured JSON audit/scrub report
  -h, --help   Show this help message`);
}

const args = process.argv.slice(2);
if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
  usage();
  process.exit(0);
}

let inputPath = null;
let outPath = null;
let auditOnly = false;
let asJson = false;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--audit') auditOnly = true;
  else if (a === '--json') asJson = true;
  else if (a === '-o' || a === '--out') outPath = args[++i];
  else if (!a.startsWith('-')) inputPath = a;
}

if (!inputPath) {
  console.error('Error: missing input PDF path.');
  usage();
  process.exit(1);
}

const raw = new Uint8Array(fs.readFileSync(inputPath));

if (auditOnly) {
  const report = auditPdfMetadataBytes(raw);
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`File size: ${report.byteLength} bytes`);
    console.log(`/Info fields (${report.infoFieldCount}): ${report.infoFieldCount ? JSON.stringify(report.infoFields) : 'none'}`);
    console.log(`Uncompressed XMP: ${report.hasXmp ? `yes (${report.xmpBytes} bytes)` : 'no'}`);
    console.log(`Non-zero trailer /ID: ${report.hasTrailerId ? 'yes' : 'no'}`);
  }
  process.exit(0);
}

if (!outPath) {
  console.error('Error: specify -o <clean.pdf> when scrubbing, or pass --audit.');
  process.exit(1);
}

const result = scrubPdfBytesLossless(raw);
fs.writeFileSync(outPath, result.bytes);

if (asJson) {
  console.log(JSON.stringify({ method: result.method, before: result.before, after: result.after }, null, 2));
} else {
  console.log(`Wrote ${outPath} (${result.bytes.byteLength} bytes, exact xref offsets preserved)`);
  console.log(`Scrubbed /Info fields: ${result.before.infoFieldCount} -> ${result.after.infoFieldCount}`);
  console.log(`Scrubbed XMP bytes: ${result.before.xmpBytes} -> ${result.after.xmpBytes}`);
  console.log(`Non-zero trailer /ID: ${result.before.hasTrailerId} -> ${result.after.hasTrailerId}`);
}
