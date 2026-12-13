import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { auditPdfMetadataBytes, scrubPdfBytesLossless } from '../dist/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(__dirname, '../bin/cli.mjs');

function buildFixturePdf() {
  const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description dc:creator="Jane Doe" xmp:CreatorTool="Acrobat Pro"/></rdf:RDF></x:xmpmeta>\n<?xpacket end="w"?>`;
  const parts = [];
  const offsets = [];
  let len = 0;
  const push = (str) => {
    parts.push(str);
    len += Buffer.byteLength(str, 'latin1');
  };

  push('%PDF-1.4\n');
  offsets[1] = len;
  push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Outlines 5 0 R /Metadata 6 0 R >>\nendobj\n');
  offsets[2] = len;
  push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  offsets[3] = len;
  push('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n');
  const streamBody = 'BT /F1 12 Tf 72 720 Td (Hello Vector Text - /Author inside stream stays untouched) Tj ET';
  offsets[4] = len;
  push(`4 0 obj\n<< /Length ${streamBody.length} >>\nstream\n${streamBody}\nendstream\nendobj\n`);
  offsets[5] = len;
  push('5 0 obj\n<< /Title (Chapter 1 Bookmark) /Parent 1 0 R /Count 0 >>\nendobj\n');
  offsets[6] = len;
  push(`6 0 obj\n<< /Type /Metadata /Subtype /XML /Length ${xmp.length} >>\nstream\n${xmp}\nendstream\nendobj\n`);
  offsets[7] = len;
  push('7 0 obj\n<< /Title (Confidential Q4 Board Deck) /Author (Jane Doe) /Creator (Microsoft Word) /Producer <4163726F626174> /CustomDept (Legal-M&A) >>\nendobj\n');

  const xrefStart = len;
  push('xref\n0 8\n0000000000 65535 f \n');
  for (let i = 1; i <= 7; i++) {
    push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  push(`trailer\n<< /Size 8 /Root 1 0 R /Info 7 0 R /ID [<9F8E7D6C5B4A39281706F5E4D3C2B1A0> <11223344556677889900AABBCCDDEEFF>] >>\nstartxref\n${xrefStart}\n%%EOF\n`);

  return new Uint8Array(Buffer.from(parts.join(''), 'latin1'));
}

test('auditPdfMetadataBytes detects /Info strings, XMP packets, and trailer /ID while ignoring streams and bookmarks', () => {
  const pdf = buildFixturePdf();
  const audit = auditPdfMetadataBytes(pdf);

  assert.equal(audit.infoFields.Author, 'Jane Doe');
  assert.equal(audit.infoFields.Title, 'Confidential Q4 Board Deck');
  assert.equal(audit.infoFields.Producer, 'Acrobat');
  assert.equal(audit.infoFields.CustomDept, 'Legal-M&A');
  assert.equal(audit.infoFieldCount, 5);
  assert.equal(audit.hasXmp, true);
  assert.ok(audit.xmpBytes > 100);
  assert.equal(audit.hasTrailerId, true);
  assert.equal(audit.hasResidualMetadata, true);
});

test('scrubPdfBytesLossless wipes /Info, XMP, and /ID in-place while preserving exact byte length, xref offsets, streams, and bookmark titles', () => {
  const pdf = buildFixturePdf();
  const res = scrubPdfBytesLossless(pdf);

  assert.equal(res.bytes.byteLength, pdf.byteLength);
  assert.equal(res.after.infoFieldCount, 0);
  assert.equal(res.after.hasXmp, false);
  assert.equal(res.after.hasTrailerId, false);
  assert.equal(res.after.hasResidualMetadata, false);

  const text = Buffer.from(res.bytes).toString('latin1');
  assert.ok(!text.includes('Jane Doe'));
  assert.ok(!text.includes('Confidential Q4 Board Deck'));
  assert.ok(!text.includes('Legal-M&A'));
  assert.ok(!text.includes('9F8E7D6C5B4A39281706F5E4D3C2B1A0'));
  assert.ok(text.includes('Chapter 1 Bookmark'), 'Outline bookmark /Title must remain intact');
  assert.ok(text.includes('Hello Vector Text - /Author inside stream stays untouched'), 'Page content stream must remain intact');
});

test('CLI audits and scrubs a PDF file end-to-end', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-scrub-test-'));
  const inFile = path.join(dir, 'in.pdf');
  const outFile = path.join(dir, 'out.pdf');
  fs.writeFileSync(inFile, buildFixturePdf());

  execFileSync(process.execPath, [cliPath, inFile, '-o', outFile]);
  const auditJson = JSON.parse(execFileSync(process.execPath, [cliPath, '--audit', outFile, '--json'], { encoding: 'utf8' }));
  assert.equal(auditJson.hasResidualMetadata, false);

  fs.rmSync(dir, { recursive: true, force: true });
});
