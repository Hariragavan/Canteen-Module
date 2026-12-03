/**
 * Pure JavaScript ISO/IEC 19794-2 Finger Minutiae Record (FMR) Parser & Geometric Matcher.
 * Enables genuine minutiae-level matching across ISO-compliant optical sensors without
 * relying on insecure string length heuristics.
 */

export function parseIso19794_2(base64Template) {
  if (!base64Template || typeof base64Template !== 'string') return null;

  let cleanB64 = base64Template.trim();
  if (cleanB64.startsWith('data:')) {
    const idx = cleanB64.indexOf(',');
    if (idx !== -1) cleanB64 = cleanB64.slice(idx + 1);
  }

  let buf;
  try {
    buf = Buffer.from(cleanB64, 'base64');
  } catch {
    return null;
  }

  if (buf.length < 30) return null;

  // Verify ISO 19794-2 standard "FMR\0" header magic bytes (0x46, 0x4D, 0x52, 0x00)
  if (buf[0] !== 0x46 || buf[1] !== 0x4d || buf[2] !== 0x52 || buf[3] !== 0x00) {
    return null;
  }

  // Standard ISO 19794-2 Record Header is 24 bytes (bytes 0..23):
  // Bytes 14..15 = image width, bytes 16..17 = image height
  // Finger View Header starts at byte 24 (4 bytes: position, view/impression, quality, minutiae count)
  const width = buf.readUInt16BE(14) || 300;
  const height = buf.readUInt16BE(16) || 400;
  const fingerQuality = buf[26] || 60;
  const minutiaeCount = buf[27] || 0;

  if (minutiaeCount === 0 || buf.length < 28 + minutiaeCount * 6) {
    return null;
  }

  const minutiae = [];
  let offset = 28;
  for (let i = 0; i < minutiaeCount; i++) {
    const word1 = buf.readUInt16BE(offset);
    const word2 = buf.readUInt16BE(offset + 2);
    const type = (word1 >> 14) & 0x03;
    const x = word1 & 0x3fff;
    const y = word2 & 0x3fff;
    const angle = (buf[offset + 4] / 256) * 360;
    const quality = buf[offset + 5];
    minutiae.push({ x, y, angle, type, quality });
    offset += 6;
  }

  return {
    format: 'ISO_19794_2',
    width,
    height,
    quality: fingerQuality,
    minutiae,
  };
}

function angleDiffDeg(a, b) {
  let d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Compute geometric minutiae similarity score (0..100) between two parsed ISO 19794-2 FMR records
 * using translation- and slight-rotation-invariant local triangulation alignment.
 */
export function matchIsoMinutiae(fmrA, fmrB) {
  const mA = fmrA?.minutiae || [];
  const mB = fmrB?.minutiae || [];
  if (mA.length < 4 || mB.length < 4) return 0;

  // Limit candidate anchor sampling for fast O(N*M) real-time Kiosk 1:N matching
  const limitA = mA.slice(0, 28);
  const limitB = mB.slice(0, 28);

  let bestMatchedPairs = 0;
  const distTol = 18; // pixels at 500 DPI
  const angTol = 26;  // degrees

  for (const a0 of limitA) {
    for (const b0 of limitB) {
      if (a0.type !== 0 && b0.type !== 0 && a0.type !== b0.type) continue;

      const dTheta = ((b0.angle - a0.angle) * Math.PI) / 180;
      // Skip large rotations > 45 deg typical in optical glass housings
      if (angleDiffDeg(a0.angle, b0.angle) > 45) continue;

      const cosT = Math.cos(dTheta);
      const sinT = Math.sin(dTheta);

      let matchedCount = 0;
      const usedB = new Set();

      for (const a of mA) {
        const dx = a.x - a0.x;
        const dy = a.y - a0.y;
        const rx = b0.x + dx * cosT - dy * sinT;
        const ry = b0.y + dx * sinT + dy * cosT;
        const ra = (a.angle + (b0.angle - a0.angle) + 360) % 360;

        for (let j = 0; j < mB.length; j++) {
          if (usedB.has(j)) continue;
          const b = mB[j];
          if (a.type !== 0 && b.type !== 0 && a.type !== b.type) continue;
          if (angleDiffDeg(ra, b.angle) > angTol) continue;
          if (Math.hypot(rx - b.x, ry - b.y) <= distTol) {
            matchedCount++;
            usedB.add(j);
            break;
          }
        }
      }

      if (matchedCount > bestMatchedPairs) {
        bestMatchedPairs = matchedCount;
      }
    }
  }

  const denom = Math.min(mA.length, mB.length);
  const ratioScore = (bestMatchedPairs / Math.max(12, denom * 0.65)) * 100;
  return Math.max(0, Math.min(100, Math.round(ratioScore)));
}

/**
 * Clean helper returning match outcome for two Base64 templates in pure JS.
 * Supports:
 * 1) Exact template match (all formats)
 * 2) Genuine ISO 19794-2 FMR minutiae matching when FMR\0 headers are present
 */
export function compareTemplatesPureJs(probeB64, candidateB64, threshold = 55) {
  if (!probeB64 || !candidateB64) {
    return { isMatch: false, score: 0, engine: 'none' };
  }

  if (probeB64.trim() === candidateB64.trim()) {
    return { isMatch: true, score: 100, engine: 'exact' };
  }

  const fmrA = parseIso19794_2(probeB64);
  const fmrB = parseIso19794_2(candidateB64);
  if (fmrA && fmrB) {
    const score = matchIsoMinutiae(fmrA, fmrB);
    return {
      isMatch: score >= threshold,
      score,
      engine: 'iso-19794-2-minutiae',
    };
  }

  return { isMatch: false, score: 0, engine: 'unsupported-local-format' };
}
