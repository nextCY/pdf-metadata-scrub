export interface PdfMetadataAudit {
    byteLength: number;
    infoFields: Record<string, string>;
    infoFieldCount: number;
    hasXmp: boolean;
    xmpBytes: number;
    xmpRanges: Array<[number, number]>;
    hasTrailerId: boolean;
    hasResidualMetadata: boolean;
}
export interface PdfScrubResult {
    bytes: Uint8Array;
    method: 'in-place';
    before: PdfMetadataAudit;
    after: PdfMetadataAudit;
}
/**
 * Finds uncompressed XMP blocks (`<?xpacket ... <?xpacket end=...?>` and `<x:xmpmeta ... </x:xmpmeta>`)
 * that do not cross `endstream` boundaries.
 */
export declare function findRawXmpRanges(bytes: Uint8Array): Array<[number, number]>;
/**
 * Audits raw PDF bytes for `/Info` dictionary string keys, uncompressed XMP packets, and trailer `/ID` arrays
 * without requiring a DOM or external PDF parser.
 */
export declare function auditPdfMetadataBytes(bytes: Uint8Array): PdfMetadataAudit;
/**
 * Losslessly scrubs PDF `/Info` dictionary string fields, uncompressed XMP packets, and trailer `/ID` fingerprints
 * in-place while preserving exact file byte length and 100% of `xref` byte offsets, vector text, hyperlinks, and bookmarks.
 */
export declare function scrubPdfBytesLossless(input: Uint8Array): PdfScrubResult;
