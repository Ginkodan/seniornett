import QRCode from "qrcode";
import { useMemo } from "react";

/**
 * Renders a QR as plain SVG rectangles from the generated matrix.
 *
 * Deliberately not an image or a canvas: rectangles stay crisp at any size on
 * a high-density screen, which matters when the person scanning it has poor
 * eyesight and is holding the phone at arm's length. It also avoids
 * dangerouslySetInnerHTML entirely.
 *
 * Error correction stays at M. Raising it to H would push the code to a higher
 * version, shrinking every module -- the wrong trade for a bright screen that
 * is never creased or dirty.
 */
export function QrCode({ value, label }: { value: string; label: string }): React.JSX.Element {
  const matrix = useMemo(() => {
    const created = QRCode.create(value, { errorCorrectionLevel: "M" });
    const size = created.modules.size;
    const data = created.modules.data;
    return { size, data };
  }, [value]);

  // The QR specification requires a four-module quiet zone. Two looked fine by
  // eye but decoders reject it: jsQR failed outright on a screenshot of the
  // rendered code, which is how this was caught.
  const quiet = 4;
  const total = matrix.size + quiet * 2;

  const squares: React.JSX.Element[] = [];
  for (let row = 0; row < matrix.size; row += 1) {
    for (let column = 0; column < matrix.size; column += 1) {
      if (matrix.data[row * matrix.size + column]) {
        squares.push(
          <rect key={`${row}-${column}`} x={column + quiet} y={row + quiet} width={1} height={1} fill="#000" />,
        );
      }
    }
  }

  return (
    <svg
      className="sn-mobile-qr"
      viewBox={`0 0 ${total} ${total}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      data-sn-pairing-payload={value}
    >
      <rect x={0} y={0} width={total} height={total} fill="#fff" />
      {squares}
    </svg>
  );
}
