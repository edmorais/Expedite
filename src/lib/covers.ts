// Covers for the start page: small JPEGs made the first time a document opens, from the first
// page of a PDF or a book's own cover image.

export const COVER_WIDTH = 240;

/** A canvas as a JPEG. */
export function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
}

/** An image (any format the browser reads) scaled down to a cover, as a JPEG. */
export async function imageToCover(image: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(image);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) return null;
    const scale = Math.min(1, COVER_WIDTH / img.naturalWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvasToJpeg(canvas);
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
