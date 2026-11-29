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
      const detector = DetectorCtor ? new DetectorCtor({ formats: ["qr_code"] }) : null;

      const readFrame = async (): Promise<string | null> => {
        if (detector) {
          try {
            const found = await detector.detect(video);
            if (found[0]?.rawValue) {
              return found[0].rawValue;
            }
          } catch {
            // A detector that errors is treated the same as one that finds
            // nothing: fall through to jsQR rather than stall on it.
          }
        }

        if (!context) {
          return null;
        }
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const image = context.getImageData(0, 0, canvas.width, canvas.height);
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
