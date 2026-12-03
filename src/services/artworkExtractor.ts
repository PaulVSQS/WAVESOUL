/**
 * artworkExtractor.ts — Extracts embedded album art from local audio files.
 * Uses the native FileReader + ID3 tag parsing via ArrayBuffer inspection.
 * Falls back gracefully if no artwork is embedded.
 */

/**
 * Attempts to extract an album art Data URL from an audio File.
 * Supports MP3 (ID3v2) and M4A/AAC (MP4 atoms).
 * Returns null if no artwork found or on any error.
 */
export async function extractArtworkFromFile(file: File): Promise<string | null> {
  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    // ID3v2 tag detection: starts with "ID3"
    if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
      return extractID3Art(bytes);
    }

    // MP4/M4A: look for 'ftyp' atom near start
    const header = String.fromCharCode(...bytes.slice(4, 8));
    if (header === 'ftyp' || header === 'moov') {
      return extractMP4Art(bytes);
    }

    return null;
  } catch {
    return null;
  }
}

function extractID3Art(bytes: Uint8Array): string | null {
  // ID3v2 header: 10 bytes
  // bytes[3] = major version, bytes[4] = revision
  // bytes[5] = flags, bytes[6-9] = syncsafe size

  const size = ((bytes[6] & 0x7f) << 21) |
               ((bytes[7] & 0x7f) << 14) |
               ((bytes[8] & 0x7f) << 7)  |
               (bytes[9] & 0x7f);

  let offset = 10;
  const end = Math.min(10 + size, bytes.length);

  while (offset < end - 10) {
    const frameId = String.fromCharCode(bytes[offset], bytes[offset+1], bytes[offset+2], bytes[offset+3]);
    const frameSize = (bytes[offset+4] << 24) | (bytes[offset+5] << 16) | (bytes[offset+6] << 8) | bytes[offset+7];

    if (frameSize <= 0 || frameSize > end - offset) break;

    // APIC = Attached Picture frame
    if (frameId === 'APIC') {
      return parseAPICFrame(bytes, offset + 10, frameSize);
    }

    offset += 10 + frameSize;
  }

  return null;
}

function parseAPICFrame(bytes: Uint8Array, start: number, size: number): string | null {
  try {
    let offset = start;
    // text encoding (1 byte)
    offset++;

    // MIME type (null-terminated ASCII)
    let mimeEnd = offset;
    while (mimeEnd < start + size && bytes[mimeEnd] !== 0) mimeEnd++;
    const mimeType = String.fromCharCode(...bytes.slice(offset, mimeEnd));
    offset = mimeEnd + 1;

    // picture type (1 byte) — 0x03 = front cover, but we take any
    offset++;

    // description (null-terminated, possibly UTF-16)
    while (offset < start + size && bytes[offset] !== 0) offset++;
    offset++; // skip null terminator

    // the actual image data
    const imgBytes = bytes.slice(offset, start + size);
    if (imgBytes.length === 0) return null;

    const detectedMime = mimeType || detectMimeFromBytes(imgBytes);
    const blob = new Blob([imgBytes], { type: detectedMime });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

function extractMP4Art(bytes: Uint8Array): string | null {
  // Search for 'covr' atom
  for (let i = 0; i < bytes.length - 12; i++) {
    if (bytes[i] === 0x63 && bytes[i+1] === 0x6f && bytes[i+2] === 0x76 && bytes[i+3] === 0x72) {
      // Found 'covr', look for 'data' atom inside
      for (let j = i + 8; j < Math.min(i + 2048, bytes.length - 8); j++) {
        if (bytes[j] === 0x64 && bytes[j+1] === 0x61 && bytes[j+2] === 0x74 && bytes[j+3] === 0x61) {
          // 'data' atom found — skip 8 bytes (size+id) + 4 bytes type flags + 4 bytes locale = 16 bytes
          const dataStart = j + 16;
          const atomSize = (bytes[j-4] << 24) | (bytes[j-3] << 16) | (bytes[j-2] << 8) | bytes[j-1];
          const dataEnd = j + (atomSize > 16 ? atomSize : 1024);
          const imgBytes = bytes.slice(dataStart, Math.min(dataEnd, bytes.length));
          if (imgBytes.length > 0) {
            const mime = detectMimeFromBytes(imgBytes);
            const blob = new Blob([imgBytes], { type: mime });
            return URL.createObjectURL(blob);
          }
        }
      }
    }
  }
  return null;
}

function detectMimeFromBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'image/gif';
  return 'image/jpeg';
}
