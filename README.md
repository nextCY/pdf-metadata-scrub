# pdf-metadata-scrub

Zero-dependency **lossless PDF metadata auditor and in-place binary scrubber** (TypeScript/ESM library + Node.js CLI) for Node.js, Cloudflare Workers, Deno, Bun, and browsers.

Most PDF sanitizers re-serialize the entire object graph, shifting byte offsets or stripping navigation structures. `pdf-metadata-scrub` operates directly on a `Uint8Array` buffer **without changing file byte length or a single `xref` table offset**:

1. **Uncompressed XMP packets** (`<?xpacket ...?>` and `<x:xmpmeta>...</x:xmpmeta>`) are overwritten in-place with ASCII spaces (`0x20`), leaving surrounding stream `/Length` declarations valid.
2. **Document `/Info` dictionary string fields** (`/Title`, `/Author`, `/Subject`, `/Keywords`, `/Creator`, `/Producer`, `/CreationDate`, `/ModDate`, `/Company`, `/Manager`, `/PTEX.Fullbanner`, plus custom `/Info` keys across incremental PDF revisions) are replaced in-place with empty literal/hex strings (`()` / `<>`) padded with `0x20`—while leaving binary `stream ... endstream` payloads and PDF Outline/Bookmark `/Title` entries untouched.
3. **Trailer `/ID [<...> <...>]` tracking fingerprints** are neutralized in-place (`<0000...>`).

> **Interactive Browser Tools (100% Client-Side, Zero Upload):**
> - Lossless metadata removal in the browser: **[Remove PDF Metadata](https://moremoretools.com/remove-pdf-metadata/)**
> - Full page-to-image rasterization (when hidden text layers, AcroForm inputs, or comments must also be destroyed): **[Flatten PDF](https://moremoretools.com/flatten-pdf/)**
> - Architectural breakdown of all 4 PDF metadata/layer surfaces: **[Flatten PDF vs. Remove Metadata: Hidden Layers, XMP & Redaction Traps](https://moremoretools.com/blog/flatten-pdf-vs-remove-metadata-hidden-layers/)**

---

## When to Use Lossless Scrubbing vs. Full Page Flattening

| Capability | Lossless Scrub (`pdf-metadata-scrub`) | Full Raster Flatten ([Flatten PDF](https://moremoretools.com/flatten-pdf/)) |
| --- | --- | --- |
| Wipes `/Info` dictionary & custom `/Info` keys | Yes (in-place) | Yes (rebuilt clean container) |
| Wipes uncompressed XMP XML packets | Yes (in-place `0x20` fill) | Yes |
| Neutralizes trailer `/ID` fingerprints | Yes (`<0000...>`) | Yes |
| Preserves selectable vector text, fonts, hyperlinks & bookmarks | **Yes (100% byte-offset preserved)** | No (pages become flat 150–300 DPI images) |
| Destroys AcroForm fields, sticky notes, hidden OCG layers & covered vector text | **No** (use page flattening for redaction) | **Yes** |

> **Important limitation:** Compressed PDF 1.5+ object streams (`/Type /ObjStm` with `/FlateDecode`) store object dictionaries inside zlib streams; inspect the returned `after.hasResidualMetadata` flag or pair with full page flattening when dealing with untrusted redacted documents.

---

## Installation

```bash
npm install pdf-metadata-scrub
```

---

## CLI Usage

```bash
# Audit /Info keys, uncompressed XMP byte count, and trailer /ID without modifying the file
npx pdf-metadata-scrub --audit document.pdf

# Scrub metadata losslessly in-place into a clean copy
npx pdf-metadata-scrub document.pdf -o document-clean.pdf

# Emit structured JSON before/after audit report
npx pdf-metadata-scrub document.pdf -o document-clean.pdf --json
```

---

## Programmatic API (TypeScript / ESM)

```ts
import { auditPdfMetadataBytes, scrubPdfBytesLossless } from 'pdf-metadata-scrub';

const rawBytes = new Uint8Array(await file.arrayBuffer());

const audit = auditPdfMetadataBytes(rawBytes);
console.log(audit.infoFields);    // { Author: 'Jane Doe', Creator: 'Microsoft Word', ... }
console.log(audit.xmpBytes);      // e.g. 3482
console.log(audit.hasTrailerId);  // true

const { bytes, after } = scrubPdfBytesLossless(rawBytes);
console.log(bytes.byteLength === rawBytes.byteLength); // true (exact xref byte offsets preserved)
console.log(after.hasResidualMetadata);                // false
```

---

## Development & Tests

```bash
npm run build
npm test
```

## License

[MIT](LICENSE)
