const KNOWN_SENSITIVE_KEYS = new Set([
    'Author',
    'Subject',
    'Keywords',
    'Creator',
    'Producer',
    'CreationDate',
    'ModDate',
    'SourceModified',
    'Company',
    'Manager',
    'PTEX.Fullbanner',
]);
const BOOKMARK_NAV_KEYS = ['Parent', 'Dest', 'Next', 'Prev', 'First', 'Last', 'Count'];
const ASCII_ENC = new TextEncoder();
const LATIN1_DEC = new TextDecoder('latin1');
const UTF16BE_DEC = new TextDecoder('utf-16be');
function isPdfWhitespace(b) {
    return b === 0x00 || b === 0x09 || b === 0x0a || b === 0x0c || b === 0x0d || b === 0x20;
}
function isPdfDelimiter(b) {
    return (b === 0x28 ||
        b === 0x29 ||
        b === 0x3c ||
        b === 0x3e ||
        b === 0x5b ||
        b === 0x5d ||
        b === 0x7b ||
        b === 0x7d ||
        b === 0x2f ||
        b === 0x25);
}
function isHexDigit(b) {
    return (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x46) || (b >= 0x61 && b <= 0x66);
}
function findAscii(haystack, needle, from = 0, limit = haystack.byteLength) {
    const nLen = needle.byteLength;
    if (nLen === 0 || limit - from < nLen)
        return -1;
    const first = needle[0];
    const maxPos = limit - nLen;
    outer: for (let i = from; i <= maxPos; i++) {
        if (haystack[i] !== first)
            continue;
        for (let j = 1; j < nLen; j++) {
            if (haystack[i + j] !== needle[j])
                continue outer;
        }
        return i;
    }
    return -1;
}
const B_XPACKET_OPEN = ASCII_ENC.encode('<?xpacket');
const B_XPACKET_CLOSE = ASCII_ENC.encode('?>');
const B_XMPMETA_OPEN = ASCII_ENC.encode('<x:xmpmeta');
const B_XMPMETA_CLOSE = ASCII_ENC.encode('</x:xmpmeta>');
const B_ENDSTREAM = ASCII_ENC.encode('endstream');
/**
 * Finds uncompressed XMP blocks (`<?xpacket ... <?xpacket end=...?>` and `<x:xmpmeta ... </x:xmpmeta>`)
 * that do not cross `endstream` boundaries.
 */
export function findRawXmpRanges(bytes) {
    const ranges = [];
    let cursor = 0;
    const len = bytes.byteLength;
    while (cursor < len) {
        const start = findAscii(bytes, B_XPACKET_OPEN, cursor);
        if (start === -1)
            break;
        const firstClose = findAscii(bytes, B_XPACKET_CLOSE, start + B_XPACKET_OPEN.byteLength);
        if (firstClose === -1)
            break;
        let searchFrom = firstClose + 2;
        let packetEnd = -1;
        while (searchFrom < len) {
            const nextPi = findAscii(bytes, B_XPACKET_OPEN, searchFrom);
            if (nextPi === -1)
                break;
            const nextClose = findAscii(bytes, B_XPACKET_CLOSE, nextPi + B_XPACKET_OPEN.byteLength);
            if (nextClose === -1)
                break;
            const piHeader = LATIN1_DEC.decode(bytes.subarray(nextPi, Math.min(nextClose + 2, nextPi + 64)));
            if (/\bend\s*=/.test(piHeader)) {
                packetEnd = nextClose + 2;
                break;
            }
            searchFrom = nextClose + 2;
        }
        if (packetEnd !== -1 && findAscii(bytes, B_ENDSTREAM, start, packetEnd) === -1) {
            ranges.push([start, packetEnd]);
            cursor = packetEnd;
        }
        else {
            cursor = firstClose + 2;
        }
    }
    cursor = 0;
    while (cursor < len) {
        const start = findAscii(bytes, B_XMPMETA_OPEN, cursor);
        if (start === -1)
            break;
        const closeIdx = findAscii(bytes, B_XMPMETA_CLOSE, start + B_XMPMETA_OPEN.byteLength);
        if (closeIdx === -1)
            break;
        const end = closeIdx + B_XMPMETA_CLOSE.byteLength;
        if (findAscii(bytes, B_ENDSTREAM, start, end) === -1) {
            const covered = ranges.some(([rs, re]) => start >= rs && end <= re);
            if (!covered)
                ranges.push([start, end]);
        }
        cursor = end;
    }
    ranges.sort((a, b) => a[0] - b[0]);
    return ranges;
}
function findStreamIntervals(bytes) {
    const intervals = [];
    const bStream = ASCII_ENC.encode('stream');
    let pos = 0;
    const len = bytes.byteLength;
    while (pos < len) {
        const idx = findAscii(bytes, bStream, pos);
        if (idx === -1)
            break;
        const prev = idx > 0 ? bytes[idx - 1] : 0x20;
        const afterIdx = idx + 6;
        const isKeywordBefore = isPdfWhitespace(prev) || prev === 0x3e;
        const hasLf = afterIdx < len && bytes[afterIdx] === 0x0a;
        const hasCrLf = afterIdx + 1 < len && bytes[afterIdx] === 0x0d && bytes[afterIdx + 1] === 0x0a;
        if (!isKeywordBefore || (!hasLf && !hasCrLf)) {
            pos = idx + 6;
            continue;
        }
        const dataStart = hasCrLf ? afterIdx + 2 : afterIdx + 1;
        const lookbackStart = Math.max(0, idx - 512);
        const headerSlice = LATIN1_DEC.decode(bytes.subarray(lookbackStart, idx));
        let streamEnd = -1;
        const lenMatches = [...headerSlice.matchAll(/\/Length\s+(\d+)(?!\s+\d+\s+R)\b/g)];
        if (lenMatches.length > 0) {
            const declaredLen = Number(lenMatches[lenMatches.length - 1][1]);
            if (Number.isFinite(declaredLen) && declaredLen >= 0 && dataStart + declaredLen <= len) {
                const probeEnd = Math.min(len, dataStart + declaredLen + 32);
                const es = findAscii(bytes, B_ENDSTREAM, dataStart + declaredLen, probeEnd);
                if (es !== -1)
                    streamEnd = es + B_ENDSTREAM.byteLength;
            }
        }
        if (streamEnd === -1) {
            const es = findAscii(bytes, B_ENDSTREAM, dataStart);
            if (es === -1)
                break;
            streamEnd = es + B_ENDSTREAM.byteLength;
        }
        intervals.push([dataStart, streamEnd]);
        pos = streamEnd;
    }
    return intervals;
}
function isInIntervals(offset, intervals) {
    let lo = 0;
    let hi = intervals.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const [s, e] = intervals[mid];
        if (offset < s)
            hi = mid - 1;
        else if (offset >= e)
            lo = mid + 1;
        else
            return true;
    }
    return false;
}
function findLiteralStringEnd(bytes, openParenIdx, limit) {
    if (bytes[openParenIdx] !== 0x28)
        return -1;
    let depth = 1;
    let i = openParenIdx + 1;
    while (i < limit) {
        const b = bytes[i];
        if (b === 0x5c) {
            i += 2;
            continue;
        }
        if (b === 0x28)
            depth++;
        else if (b === 0x29) {
            depth--;
            if (depth === 0)
                return i;
        }
        i++;
    }
    return -1;
}
function findHexStringEnd(bytes, openAngleIdx, limit) {
    if (bytes[openAngleIdx] !== 0x3c)
        return -1;
    if (openAngleIdx + 1 < limit && bytes[openAngleIdx + 1] === 0x3c)
        return -1;
    for (let i = openAngleIdx + 1; i < limit; i++) {
        const b = bytes[i];
        if (b === 0x3e)
            return i;
        if (!isHexDigit(b) && !isPdfWhitespace(b))
            return -1;
    }
    return -1;
}
function decodePdfBytes(raw) {
    if (raw.byteLength >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
        return UTF16BE_DEC.decode(raw.subarray(2));
    }
    return LATIN1_DEC.decode(raw);
}
function parsePdfStringAt(bytes, valStart, limit) {
    if (valStart >= limit)
        return null;
    if (bytes[valStart] === 0x28) {
        const end = findLiteralStringEnd(bytes, valStart, limit);
        if (end === -1)
            return null;
        const out = [];
        let i = valStart + 1;
        while (i < end) {
            const b = bytes[i];
            if (b === 0x5c && i + 1 < end) {
                const nxt = bytes[i + 1];
                if (nxt === 0x6e) {
                    out.push(0x0a);
                    i += 2;
                    continue;
                }
                if (nxt === 0x72) {
                    out.push(0x0d);
                    i += 2;
                    continue;
                }
                if (nxt === 0x74) {
                    out.push(0x09);
                    i += 2;
                    continue;
                }
                if (nxt >= 0x30 && nxt <= 0x37) {
                    let oct = String.fromCharCode(nxt);
                    let step = 2;
                    while (step <= 3 && i + step < end && bytes[i + step] >= 0x30 && bytes[i + step] <= 0x37) {
                        oct += String.fromCharCode(bytes[i + step]);
                        step++;
                    }
                    out.push(parseInt(oct, 8) & 0xff);
                    i += step;
                    continue;
                }
                out.push(nxt);
                i += 2;
                continue;
            }
            out.push(b);
            i++;
        }
        return { value: decodePdfBytes(Uint8Array.from(out)), nextPos: end + 1 };
    }
    if (bytes[valStart] === 0x3c && (valStart + 1 >= limit || bytes[valStart + 1] !== 0x3c)) {
        const end = findHexStringEnd(bytes, valStart, limit);
        if (end === -1)
            return null;
        let hex = '';
        for (let i = valStart + 1; i < end; i++) {
            if (isHexDigit(bytes[i]))
                hex += String.fromCharCode(bytes[i]);
        }
        if (hex.length % 2 === 1)
            hex += '0';
        const raw = new Uint8Array(hex.length / 2);
        for (let j = 0; j < raw.byteLength; j++) {
            raw[j] = parseInt(hex.slice(j * 2, j * 2 + 2), 16);
        }
        return { value: decodePdfBytes(raw), nextPos: end + 1 };
    }
    return null;
}
function wipePdfStringInPlace(bytes, valStart, limit) {
    if (valStart >= limit)
        return -1;
    if (bytes[valStart] === 0x28) {
        const end = findLiteralStringEnd(bytes, valStart, limit);
        if (end === -1)
            return -1;
        bytes[valStart] = 0x28;
        bytes[valStart + 1] = 0x29;
        for (let k = valStart + 2; k <= end; k++)
            bytes[k] = 0x20;
        return end + 1;
    }
    if (bytes[valStart] === 0x3c && (valStart + 1 >= limit || bytes[valStart + 1] !== 0x3c)) {
        const end = findHexStringEnd(bytes, valStart, limit);
        if (end === -1)
            return -1;
        bytes[valStart] = 0x3c;
        bytes[valStart + 1] = 0x3e;
        for (let k = valStart + 2; k <= end; k++)
            bytes[k] = 0x20;
        return end + 1;
    }
    return -1;
}
function skipWhitespaceAndComments(bytes, pos, limit) {
    let i = pos;
    while (i < limit) {
        if (isPdfWhitespace(bytes[i]))
            i++;
        else if (bytes[i] === 0x25) {
            while (i < limit && bytes[i] !== 0x0a && bytes[i] !== 0x0d)
                i++;
        }
        else
            break;
    }
    return i;
}
function readPdfName(bytes, slashPos, limit) {
    if (slashPos >= limit || bytes[slashPos] !== 0x2f)
        return null;
    let i = slashPos + 1;
    while (i < limit && !isPdfWhitespace(bytes[i]) && !isPdfDelimiter(bytes[i]))
        i++;
    return { name: LATIN1_DEC.decode(bytes.subarray(slashPos + 1, i)), nextPos: i };
}
function findDictEnd(bytes, dictStart, limit) {
    if (dictStart + 1 >= limit || bytes[dictStart] !== 0x3c || bytes[dictStart + 1] !== 0x3c)
        return -1;
    let depth = 1;
    let i = dictStart + 2;
    while (i < limit) {
        const b = bytes[i];
        if (b === 0x25) {
            while (i < limit && bytes[i] !== 0x0a && bytes[i] !== 0x0d)
                i++;
            continue;
        }
        if (b === 0x28) {
            const sEnd = findLiteralStringEnd(bytes, i, limit);
            if (sEnd === -1)
                return -1;
            i = sEnd + 1;
            continue;
        }
        if (b === 0x3c && i + 1 < limit && bytes[i + 1] === 0x3c) {
            depth++;
            i += 2;
            continue;
        }
        if (b === 0x3e && i + 1 < limit && bytes[i + 1] === 0x3e) {
            depth--;
            if (depth === 0)
                return i + 2;
            i += 2;
            continue;
        }
        i++;
    }
    return -1;
}
function findObjectRanges(latin1Full, objNum, genNum, streams) {
    const out = [];
    const re = new RegExp(`(?:^|[\\x00\\t\\n\\f\\r ])${objNum}\\s+${genNum}\\s+obj\\b`, 'g');
    let m;
    while ((m = re.exec(latin1Full)) !== null) {
        const bodyStart = m.index + m[0].length;
        if (isInIntervals(bodyStart, streams))
            continue;
        const endObjIdx = latin1Full.indexOf('endobj', bodyStart);
        if (endObjIdx === -1)
            continue;
        out.push([bodyStart, endObjIdx]);
    }
    return out;
}
function extractDictStrings(bytes, latin1Full, dictStart, dictEnd, streams, target) {
    let i = dictStart + 2;
    const limit = dictEnd - 2;
    while (i < limit) {
        i = skipWhitespaceAndComments(bytes, i, limit);
        if (i >= limit)
            break;
        if (bytes[i] !== 0x2f) {
            i++;
            continue;
        }
        const keyInfo = readPdfName(bytes, i, limit);
        if (!keyInfo) {
            i++;
            continue;
        }
        const valPos = skipWhitespaceAndComments(bytes, keyInfo.nextPos, limit);
        if (valPos >= limit)
            break;
        if (keyInfo.name === 'Type' || keyInfo.name === 'Trapped') {
            i = valPos + 1;
            continue;
        }
        const parsed = parsePdfStringAt(bytes, valStartOrPos(valPos), limit);
        if (parsed) {
            if (parsed.value.trim().length > 0)
                target[keyInfo.name] = parsed.value;
            i = parsed.nextPos;
            continue;
        }
        const restSlice = latin1Full.slice(valPos, Math.min(limit, valPos + 40));
        const refMatch = restSlice.match(/^(\d+)\s+(\d+)\s+R\b/);
        if (refMatch) {
            const objRanges = findObjectRanges(latin1Full, Number(refMatch[1]), Number(refMatch[2]), streams);
            for (const [obStart, obEnd] of objRanges) {
                const innerVal = skipWhitespaceAndComments(bytes, obStart, obEnd);
                const indirectParsed = parsePdfStringAt(bytes, innerVal, obEnd);
                if (indirectParsed && indirectParsed.value.trim().length > 0) {
                    target[keyInfo.name] = indirectParsed.value;
                }
            }
            i = valPos + refMatch[0].length;
            continue;
        }
        i = valPos + 1;
    }
}
function valStartOrPos(pos) {
    return pos;
}
function wipeInfoDictionaryInPlace(bytes, latin1Full, dictStart, dictEnd, streams) {
    let i = dictStart + 2;
    const limit = dictEnd - 2;
    while (i < limit) {
        i = skipWhitespaceAndComments(bytes, i, limit);
        if (i >= limit)
            break;
        if (bytes[i] !== 0x2f) {
            i++;
            continue;
        }
        const keyInfo = readPdfName(bytes, i, limit);
        if (!keyInfo) {
            i++;
            continue;
        }
        const valPos = skipWhitespaceAndComments(bytes, keyInfo.nextPos, limit);
        if (valPos >= limit)
            break;
        if (keyInfo.name === 'Type' || keyInfo.name === 'Trapped') {
            i = valPos + 1;
            continue;
        }
        const wipedAfter = wipePdfStringInPlace(bytes, valPos, limit);
        if (wipedAfter !== -1) {
            i = wipedAfter;
            continue;
        }
        const restSlice = latin1Full.slice(valPos, Math.min(limit, valPos + 40));
        const refMatch = restSlice.match(/^(\d+)\s+(\d+)\s+R\b/);
        if (refMatch) {
            const objRanges = findObjectRanges(latin1Full, Number(refMatch[1]), Number(refMatch[2]), streams);
            for (const [obStart, obEnd] of objRanges) {
                const innerVal = skipWhitespaceAndComments(bytes, obStart, obEnd);
                wipePdfStringInPlace(bytes, innerVal, obEnd);
            }
            i = valPos + refMatch[0].length;
            continue;
        }
        i = valPos + 1;
    }
}
function hasNonZeroTrailerId(bytes, latin1, streams) {
    const idRe = /\/ID\s*\[/g;
    let m;
    while ((m = idRe.exec(latin1)) !== null) {
        if (isInIntervals(m.index, streams))
            continue;
        let p = m.index + m[0].length;
        const maxEnd = Math.min(bytes.byteLength, p + 512);
        while (p < maxEnd && bytes[p] !== 0x5d) {
            if (bytes[p] === 0x3c && (p + 1 >= maxEnd || bytes[p + 1] !== 0x3c)) {
                const hEnd = findHexStringEnd(bytes, p, maxEnd);
                if (hEnd === -1)
                    break;
                for (let k = p + 1; k < hEnd; k++) {
                    const b = bytes[k];
                    if (isHexDigit(b) && b !== 0x30)
                        return true;
                }
                p = hEnd + 1;
            }
            else if (bytes[p] === 0x28) {
                const lEnd = findLiteralStringEnd(bytes, p, maxEnd);
                if (lEnd === -1)
                    break;
                for (let k = p + 1; k < lEnd; k++) {
                    if (bytes[k] !== 0x30 && !isPdfWhitespace(bytes[k]))
                        return true;
                }
                p = lEnd + 1;
            }
            else {
                p++;
            }
        }
    }
    return false;
}
/**
 * Audits raw PDF bytes for `/Info` dictionary string keys, uncompressed XMP packets, and trailer `/ID` arrays
 * without requiring a DOM or external PDF parser.
 */
export function auditPdfMetadataBytes(bytes) {
    const len = bytes.byteLength;
    const xmpRanges = findRawXmpRanges(bytes);
    const xmpBytes = xmpRanges.reduce((sum, [s, e]) => sum + (e - s), 0);
    const streams = findStreamIntervals(bytes);
    const latin1Full = LATIN1_DEC.decode(bytes);
    const infoFields = {};
    const infoRefRe = /\/Info\s+(\d+)\s+(\d+)\s+R\b/g;
    const seenInfoObjs = new Set();
    let m;
    while ((m = infoRefRe.exec(latin1Full)) !== null) {
        if (isInIntervals(m.index, streams))
            continue;
        const objNum = Number(m[1]);
        const genNum = Number(m[2]);
        const key = `${objNum}:${genNum}`;
        if (seenInfoObjs.has(key))
            continue;
        seenInfoObjs.add(key);
        const objRanges = findObjectRanges(latin1Full, objNum, genNum, streams);
        for (const [obStart, obEnd] of objRanges) {
            const dStart = skipWhitespaceAndComments(bytes, obStart, obEnd);
            if (dStart + 1 < obEnd && bytes[dStart] === 0x3c && bytes[dStart + 1] === 0x3c) {
                const dEnd = findDictEnd(bytes, dStart, obEnd);
                if (dEnd !== -1)
                    extractDictStrings(bytes, latin1Full, dStart, dEnd, streams, infoFields);
            }
        }
    }
    const inlineInfoRe = /\/Info\s*<</g;
    while ((m = inlineInfoRe.exec(latin1Full)) !== null) {
        if (isInIntervals(m.index, streams))
            continue;
        const dStart = m.index + m[0].length - 2;
        const dEnd = findDictEnd(bytes, dStart, len);
        if (dEnd !== -1)
            extractDictStrings(bytes, latin1Full, dStart, dEnd, streams, infoFields);
    }
    const keyRe = /\/(Title|Author|Subject|Keywords|Creator|Producer|CreationDate|ModDate|SourceModified|Company|Manager|PTEX\.Fullbanner)(?=[\s(<])/g;
    while ((m = keyRe.exec(latin1Full)) !== null) {
        if (isInIntervals(m.index, streams))
            continue;
        const fieldName = m[1];
        if (fieldName in infoFields)
            continue;
        if (fieldName === 'Title') {
            const ctx = latin1Full.slice(Math.max(0, m.index - 220), Math.min(len, m.index + 220));
            if (BOOKMARK_NAV_KEYS.some((bk) => ctx.includes(`/${bk}`)))
                continue;
        }
        else if (!KNOWN_SENSITIVE_KEYS.has(fieldName)) {
            continue;
        }
        const valPos = skipWhitespaceAndComments(bytes, m.index + m[0].length, len);
        const parsed = parsePdfStringAt(bytes, valPos, len);
        if (parsed && parsed.value.trim().length > 0)
            infoFields[fieldName] = parsed.value;
    }
    const infoFieldCount = Object.keys(infoFields).length;
    const hasXmp = xmpBytes > 0;
    const hasTrailerId = hasNonZeroTrailerId(bytes, latin1Full, streams);
    return {
        byteLength: len,
        infoFields,
        infoFieldCount,
        hasXmp,
        xmpBytes,
        xmpRanges,
        hasTrailerId,
        hasResidualMetadata: infoFieldCount > 0 || hasXmp || hasTrailerId,
    };
}
/**
 * Losslessly scrubs PDF `/Info` dictionary string fields, uncompressed XMP packets, and trailer `/ID` fingerprints
 * in-place while preserving exact file byte length and 100% of `xref` byte offsets, vector text, hyperlinks, and bookmarks.
 */
export function scrubPdfBytesLossless(input) {
    const before = auditPdfMetadataBytes(input);
    const bytes = input.slice();
    const len = bytes.byteLength;
    for (const [start, end] of before.xmpRanges) {
        bytes.fill(0x20, start, end);
    }
    const streams = findStreamIntervals(bytes);
    const latin1Full = LATIN1_DEC.decode(bytes);
    const infoRefRe = /\/Info\s+(\d+)\s+(\d+)\s+R\b/g;
    const seenInfoObjs = new Set();
    let m;
    while ((m = infoRefRe.exec(latin1Full)) !== null) {
        if (isInIntervals(m.index, streams))
            continue;
        const objNum = Number(m[1]);
        const genNum = Number(m[2]);
        const key = `${objNum}:${genNum}`;
        if (seenInfoObjs.has(key))
            continue;
        seenInfoObjs.add(key);
        const objRanges = findObjectRanges(latin1Full, objNum, genNum, streams);
        for (const [obStart, obEnd] of objRanges) {
            const dStart = skipWhitespaceAndComments(bytes, obStart, obEnd);
            if (dStart + 1 < obEnd && bytes[dStart] === 0x3c && bytes[dStart + 1] === 0x3c) {
                const dEnd = findDictEnd(bytes, dStart, obEnd);
                if (dEnd !== -1)
                    wipeInfoDictionaryInPlace(bytes, latin1Full, dStart, dEnd, streams);
            }
        }
    }
    const inlineInfoRe = /\/Info\s*<</g;
    while ((m = inlineInfoRe.exec(latin1Full)) !== null) {
        if (isInIntervals(m.index, streams))
            continue;
        const dStart = m.index + m[0].length - 2;
        const dEnd = findDictEnd(bytes, dStart, len);
        if (dEnd !== -1)
            wipeInfoDictionaryInPlace(bytes, latin1Full, dStart, dEnd, streams);
    }
    const keyRe = /\/(Title|Author|Subject|Keywords|Creator|Producer|CreationDate|ModDate|SourceModified|Company|Manager|PTEX\.Fullbanner)(?=[\s(<])/g;
    while ((m = keyRe.exec(latin1Full)) !== null) {
        if (isInIntervals(m.index, streams))
            continue;
        const fieldName = m[1];
        if (fieldName === 'Title') {
            const ctx = latin1Full.slice(Math.max(0, m.index - 220), Math.min(len, m.index + 220));
            if (BOOKMARK_NAV_KEYS.some((bk) => ctx.includes(`/${bk}`)))
                continue;
        }
        else if (!KNOWN_SENSITIVE_KEYS.has(fieldName)) {
            continue;
        }
        const valPos = skipWhitespaceAndComments(bytes, m.index + m[0].length, len);
        wipePdfStringInPlace(bytes, valPos, len);
    }
    const idRe = /\/ID\s*\[/g;
    while ((m = idRe.exec(latin1Full)) !== null) {
        if (isInIntervals(m.index, streams))
            continue;
        let p = m.index + m[0].length;
        const maxEnd = Math.min(len, p + 512);
        while (p < maxEnd && bytes[p] !== 0x5d) {
            if (bytes[p] === 0x3c && (p + 1 >= maxEnd || bytes[p + 1] !== 0x3c)) {
                const hEnd = findHexStringEnd(bytes, p, maxEnd);
                if (hEnd === -1)
                    break;
                for (let k = p + 1; k < hEnd; k++) {
                    if (isHexDigit(bytes[k]))
                        bytes[k] = 0x30;
                }
                p = hEnd + 1;
            }
            else if (bytes[p] === 0x28) {
                const lEnd = findLiteralStringEnd(bytes, p, maxEnd);
                if (lEnd === -1)
                    break;
                for (let k = p + 1; k < lEnd; k++)
                    bytes[k] = 0x30;
                p = lEnd + 1;
            }
            else {
                p++;
            }
        }
    }
    const after = auditPdfMetadataBytes(bytes);
    return { bytes, method: 'in-place', before, after };
}
