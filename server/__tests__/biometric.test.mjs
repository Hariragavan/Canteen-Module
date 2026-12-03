import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  parseIso19794_2,
  matchIsoMinutiae,
  compareTemplatesPureJs,
} from '../services/isoMinutiaeMatcher.js';
import { biometricAdapterManager } from '../services/biometricAdapterManager.js';

function buildSyntheticIsoFmr(minutiae, width = 300, height = 400, quality = 88) {
  const headerLen = 28;
  const buf = Buffer.alloc(headerLen + minutiae.length * 6, 0);
  // Magic "FMR\0"
  buf[0] = 0x46;
  buf[1] = 0x4d;
  buf[2] = 0x52;
  buf[3] = 0x00;
  // Version " 20\0"
  buf[4] = 0x20;
  buf[5] = 0x32;
  buf[6] = 0x30;
  buf[7] = 0x00;
  buf.writeUInt32BE(buf.length, 8);
  buf.writeUInt16BE(width, 14);
  buf.writeUInt16BE(height, 16);
  buf[26] = quality;
  buf[27] = minutiae.length;

  let offset = headerLen;
  for (const m of minutiae) {
    const w1 = ((m.type & 0x03) << 14) | (m.x & 0x3fff);
    const w2 = m.y & 0x3fff;
    buf.writeUInt16BE(w1, offset);
    buf.writeUInt16BE(w2, offset + 2);
    buf[offset + 4] = Math.round((m.angle / 360) * 256) & 0xff;
    buf[offset + 5] = m.quality ?? 85;
    offset += 6;
  }

  return buf.toString('base64');
}

test('ISO 19794-2 FMR parser and geometric matcher verifies shifted same finger vs rejects distinct finger', () => {
  const baseMinutiae = [
    { type: 1, x: 60, y: 80, angle: 45 },
    { type: 2, x: 110, y: 120, angle: 90 },
    { type: 1, x: 160, y: 150, angle: 135 },
    { type: 2, x: 95, y: 210, angle: 180 },
    { type: 1, x: 185, y: 230, angle: 220 },
    { type: 2, x: 140, y: 280, angle: 310 },
    { type: 1, x: 210, y: 170, angle: 25 },
    { type: 2, x: 75, y: 155, angle: 60 },
  ];

  // Slightly translated (+6px X, -4px Y) live touch of the same finger
  const shiftedSameFinger = baseMinutiae.map((m) => ({
    ...m,
    x: m.x + 6,
    y: m.y - 4,
  }));

  // Distinct finger with unrelated coordinates and orientations
  const otherFinger = [
    { type: 2, x: 40, y: 310, angle: 180 },
    { type: 1, x: 240, y: 60, angle: 15 },
    { type: 2, x: 50, y: 65, angle: 270 },
    { type: 1, x: 230, y: 320, angle: 95 },
    { type: 2, x: 150, y: 90, angle: 330 },
    { type: 1, x: 120, y: 340, angle: 200 },
    { type: 2, x: 260, y: 185, angle: 115 },
    { type: 1, x: 45, y: 190, angle: 10 },
  ];

  const b64Base = buildSyntheticIsoFmr(baseMinutiae);
  const b64SameShifted = buildSyntheticIsoFmr(shiftedSameFinger);
  const b64Other = buildSyntheticIsoFmr(otherFinger);

  const parsed = parseIso19794_2(b64Base);
  assert.ok(parsed);
  assert.equal(parsed.minutiae.length, 8);
  assert.equal(parsed.width, 300);

  const exactRes = compareTemplatesPureJs(b64Base, b64Base, 55);
  assert.equal(exactRes.isMatch, true);
  assert.equal(exactRes.score, 100);

  const sameScore = matchIsoMinutiae(parsed, parseIso19794_2(b64SameShifted));
  assert.ok(sameScore >= 55, `Expected high score for shifted same finger, got ${sameScore}`);

  const otherScore = matchIsoMinutiae(parsed, parseIso19794_2(b64Other));
  assert.ok(otherScore < 55, `Expected low score for unrelated finger, got ${otherScore}`);
});

test('BiometricAdapterManager discovers and captures from ZKTeco Live20M HTTP bridge mock', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/ZKBIOOnline/info') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'Live20M',
          serialNo: '1936263800137',
          firmware: 'V9.71',
        })
      );
      return;
    }
    if (req.url === '/ZKBIOOnline/fingerprint/beginCapture' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ret: 0,
          template: 'WktGaW5nZXJWMTBUZXN0VGVtcGxhdGU=',
          quality: 91,
          livenessPassed: true,
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const cfg = {
      preferredAdapter: 'zkteco-live20m',
      zkAgentUrl: `http://127.0.0.1:${port}`,
      enableLivenessCheck: true,
    };

    const zkDev = await biometricAdapterManager.probeZKTeco(cfg);
    assert.ok(zkDev);
    assert.equal(zkDev.make, 'ZKTeco');
    assert.equal(zkDev.model, 'Live20M');
    assert.equal(zkDev.serialNo, '1936263800137');
    assert.equal(zkDev.templateFormat, 'ZKFINGER_V10');

    const cap = await biometricAdapterManager.capture(cfg, { timeout: 2000, quality: 60 });
    assert.equal(cap.success, true);
    assert.equal(cap.make, 'ZKTeco');
    assert.equal(cap.model, 'Live20M');
    assert.equal(cap.quality, 91);
    assert.equal(cap.templateFormat, 'ZKFINGER_V10');
    assert.equal(cap.template, 'WktGaW5nZXJWMTBUZXN0VGVtcGxhdGU=');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
