import jsQR from "jsqr";
import { useEffect, useRef, useState } from "react";

/**
 * Camera-based QR scanner.
 *
 * Uses the platform BarcodeDetector where it exists (Chromium and Android
 * WebView 83+, which is essentially free) and falls back to jsQR otherwise.
 *
 * getUserMedia needs a secure context. The app's own origin is
 * https://localhost, so that holds in the APK; it does not hold if someone
 * serves the dev build over plain http to a LAN address, and that failure
 * must read as a sentence rather than a spinner that never resolves.
 */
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

      const scan = async (): Promise<void> => {
        if (stopped || !video.videoWidth) {
          frame = requestAnimationFrame(() => void scan());
          return;
        }

        try {
          if (detector) {
            const found = await detector.detect(video);
            if (found[0]?.rawValue) {
              stopped = true;
              onResult(found[0].rawValue);
              return;
            }
          } else if (context) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            const image = context.getImageData(0, 0, canvas.width, canvas.height);
            const found = jsQR(image.data, image.width, image.height);
            if (found?.data) {
              stopped = true;
              onResult(found.data);
              return;
            }
          }
        } catch {
          // A single bad frame is not worth surfacing; keep scanning.
        }

        frame = requestAnimationFrame(() => void scan());
      };

      void scan();
    };

    void start();

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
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
