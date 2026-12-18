import QRCode from "qrcode";
import jsQR from "jsqr";

export function renderQrSvg(text: string): string {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: "M" });
  const size = modules.size + 8;
  let path = "";
  for (let row = 0; row < modules.size; row++) {
    for (let col = 0; col < modules.size; col++) {
      if (modules.get(row, col))
        path += "M" + (col + 4) + " " + (row + 4) + "h1v1h-1z";
    }
  }
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
    size +
    " " +
    size +
    '" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="' +
    path +
    '" fill="black"/></svg>'
  );
}
export function decodeQrFromCanvas(canvas: HTMLCanvasElement): string | null {
  const { width, height } = canvas;
  const ctx = canvas.getContext("2d");
  if (!width || !height || !ctx) return null;
  function scan(x: number, w: number, h: number) {
    const pixels = ctx!.getImageData(x, 0, w, h);
    const qr = jsQR(pixels.data, w, h, { inversionAttempts: "dontInvert" });
    return qr?.data.match(/^ZHIYA:(ZY-[2-9A-HJ-NP-Z]{6})$/)?.[1] ?? null;
  }
  const right = Math.floor(width / 2);
  return (
    scan(0, width, height) ??
    scan(right, width - right, Math.ceil(height * 0.4)) ??
    scan(0, width, Math.ceil(height * 0.38))
  );
}
