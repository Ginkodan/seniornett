import jsQR from "jsqr";
import { useEffect, useRef, useState } from "react";

/**
 * Camera-based QR scanner.
 *
 * Uses the platform BarcodeDetector when it actually works, and jsQR when it
 * does not. Both, not either: on Android the detector is present and reports
 * qr_code among its supported formats while silently returning no results,
 * because the barcode module ships separately and is absent until Play
 * Services downloads it. Trusting its existence left the camera running
 * against a code it would never read, with nothing on screen to say so.
 *
 * getUserMedia needs a secure context. The app's own origin is
 * https://localhost, so that holds in the APK; it does not hold if someone
 * serves the dev build over plain http to a LAN address, and that failure
 * must read as a sentence rather than a spinner that never resolves.
 */
// Fast enough to feel instant to someone pointing a phone, slow enough that
// the decode does not run flat out against every camera frame.
const SCAN_INTERVAL_MS = 120;

// Roughly a second of frames: long enough to be sure the platform decoder is
// not going to answer, short enough that a working one is kept.
const GIVE_UP_AFTER_ATTEMPTS = 8;

// Wide enough to read a code held at arm's length, far cheaper than a full
// camera frame.
const DECODE_WIDTH = 640;

type BarcodeDetectorLike = {
  detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]>;
};

export function QrScanner({
  onResult,
  onError,
}: {
  onResult: (value: string) => void;
  onError: (message: string) => void;
}): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [active, setActive] = useState(false);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let frame = 0;

    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });

    const start = async (): Promise<void> => {
      if (!navigator.mediaDevices?.getUserMedia) {
        onError("Diese App darf die Kamera hier nicht verwenden.");
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        });
      } catch {
        onError("Die Kamera wurde nicht freigegeben.");
        return;
      }

      const video = videoRef.current;
      if (!video || stopped) {
        return;
      }
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      setActive(true);

      const DetectorCtor = (globalThis as { BarcodeDetector?: new (options: { formats: string[] }) => BarcodeDetectorLike })
        .BarcodeDetector;
      let detector = DetectorCtor ? new DetectorCtor({ formats: ["qr_code"] }) : null;
      let detectorAttempts = 0;

      const readFrame = async (): Promise<string | null> => {
        if (detector) {
          try {
            const found = await detector.detect(video);
            if (found[0]?.rawValue) {
              return found[0].rawValue;
            }
          } catch {
            // An erroring detector is as useless as one that finds nothing.
            detectorAttempts = GIVE_UP_AFTER_ATTEMPTS;
          }

          // Whether the platform decoder works is decided once, not per frame.
          // On Android it reports qr_code among its supported formats and then
          // silently returns nothing, because the barcode module ships
          // separately -- so jsQR has to run too. Once it has had its chance,
          // stop paying for it on every frame.
          detectorAttempts += 1;
          if (detectorAttempts >= GIVE_UP_AFTER_ATTEMPTS) {
            detector = null;
          }
        }

        if (!context) {
          return null;
        }

        // Decoding cost is linear in pixels and a 1080p frame is eight times a
        // 640-wide one, with no difference to what can be read at arm's length.
        const scale = Math.min(1, DECODE_WIDTH / video.videoWidth);
        const width = Math.round(video.videoWidth * scale);
        const height = Math.round(video.videoHeight * scale);
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        context.drawImage(video, 0, 0, width, height);
        const image = context.getImageData(0, 0, width, height);
        return jsQR(image.data, image.width, image.height)?.data ?? null;
      };

      const scan = async (): Promise<void> => {
        if (stopped) {
          return;
        }

        if (video.videoWidth) {
          try {
            const value = await readFrame();
            if (value) {
              stopped = true;
              onResult(value);
              return;
            }
          } catch {
            // A single bad frame is not worth surfacing; keep scanning.
          }
        }

        // Paced rather than tied to the frame rate: decoding every frame of a
        // camera feed is wasted work on a phone that is being held still, and
        // a person cannot perceive the difference.
        frame = window.setTimeout(() => void scan(), SCAN_INTERVAL_MS);
      };

      void scan();
    };

    void start();

    return () => {
      stopped = true;
      clearTimeout(frame);
      for (const track of stream?.getTracks() ?? []) {
        track.stop();
      }
    };
  }, [onResult, onError]);

  return (
    <video
      ref={videoRef}
      className="sn-mobile-scanner"
      playsInline
      muted
      aria-label={active ? "Kamerabild zum Scannen" : "Kamera wird gestartet"}
    />
  );
}
