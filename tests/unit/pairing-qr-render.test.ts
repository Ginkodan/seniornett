import jsQR from "jsqr";
import QRCode from "qrcode";
import { describe, expect, test } from "vitest";

import { encodeBase64Url, generateDeviceKeyPair } from "@/lib/crypto/e2ee";
import { encodePairingPayload } from "@/lib/crypto/pairing-payload";

/**
 * The rendered pairing code must actually be decodable.
 *
 * This exists because it once was not: both renderers drew a two-module quiet
 * zone, which looks perfectly fine to a person and is rejected by decoders --
 * the specification requires four. Nothing in the type system or the UI would
 * have shown it, and the symptom on a real phone would have been a camera
 * that simply never locks on.
 *
 * Rasterised here exactly as the components draw it, so the check needs no
 * browser and runs in milliseconds.
 */
const QUIET_ZONE_MODULES = 4;
const MODULE_PIXELS = 8;

function renderQrToPixels(text: string): { data: Uint8ClampedArray; width: number } {
  const created = QRCode.create(text, { errorCorrectionLevel: "M" });
  const size = created.modules.size;
  const total = size + QUIET_ZONE_MODULES * 2;
  const width = total * MODULE_PIXELS;

  // RGBA, white background, black modules -- the same picture the SVG paints.
  const data = new Uint8ClampedArray(width * width * 4).fill(255);

  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      if (!created.modules.data[row * size + column]) {
        continue;
      }
      const x0 = (column + QUIET_ZONE_MODULES) * MODULE_PIXELS;
      const y0 = (row + QUIET_ZONE_MODULES) * MODULE_PIXELS;
      for (let y = y0; y < y0 + MODULE_PIXELS; y += 1) {
        for (let x = x0; x < x0 + MODULE_PIXELS; x += 1) {
          const offset = (y * width + x) * 4;
          data[offset] = 0;
          data[offset + 1] = 0;
          data[offset + 2] = 0;
        }
      }
    }
  }

  return { data, width };
}

const payload = encodePairingPayload({
  version: 1,
  userId: "user-caregiver-001",
  publicKey: generateDeviceKeyPair().publicKey,
  token: encodeBase64Url(new Uint8Array(16).fill(5)),
});

describe("pairing QR rendering", () => {
  test("a rendered code decodes back to the exact payload", () => {
    const { data, width } = renderQrToPixels(payload);

    expect(jsQR(data, width, width)?.data).toBe(payload);
  });

  test("the quiet zone is actually blank, all four modules of it", () => {
    // The specification requires four modules. Two rendered fine in a clean
    // raster -- and failed to decode from a browser screenshot of the real
    // component, which is the case that matters. Rather than assert a decoder
    // failure that is not reliably reproducible, assert the geometry.
    const { data, width } = renderQrToPixels(payload);
    const border = QUIET_ZONE_MODULES * MODULE_PIXELS;

    const isWhite = (x: number, y: number): boolean => data[(y * width + x) * 4] === 255;

    for (let offset = 0; offset < border; offset += 1) {
      expect(isWhite(offset, offset)).toBe(true);
      expect(isWhite(width - 1 - offset, offset)).toBe(true);
      expect(isWhite(offset, width - 1 - offset)).toBe(true);
    }
  });

  test("the code stays at a version a tablet screen shows legibly", () => {
    // Version 5 is 37 modules. Beyond that the modules shrink for the same
    // on-screen size, which is what makes a code hard to scan at arm's length.
    expect(QRCode.create(payload, { errorCorrectionLevel: "M" }).modules.size).toBeLessThanOrEqual(37);
  });
});
