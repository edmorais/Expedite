// Loads PDF.js on first use, so Expedite starts without it, and opens PDFs through a range
// transport: PDF.js asks for the parts of the file it needs, and only those are read.

import type { DocFile } from "#lib/documents.ts";

type Lib = typeof import("pdfjs-dist");
type Viewer = typeof import("pdfjs-dist/web/pdf_viewer.mjs");
export type PDFDocumentProxy = import("pdfjs-dist").PDFDocumentProxy;

export interface Pdfjs {
  lib: Lib;
  viewer: Viewer;
}

let loading: Promise<Pdfjs> | null = null;

/** PDF.js and its viewer components. Loads them once; every PDF tab shares the one worker. */
export function loadPdfjs(): Promise<Pdfjs> {
  loading ??= (async () => {
    const [lib, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    // The viewer components look for the core library here.
    (globalThis as unknown as { pdfjsLib: Lib }).pdfjsLib = lib;
    const [viewer] = await Promise.all([import("pdfjs-dist/web/pdf_viewer.mjs"), import("pdfjs-dist/web/pdf_viewer.css")]);
    return { lib, viewer };
  })();
  loading.catch(() => (loading = null));
  return loading;
}

/** Files up to this size are read whole in one go: one read is quicker than several. */
const READ_WHOLE = 4 * 1024 * 1024;
/** Each range request asks for at least this much. */
const CHUNK = 256 * 1024;

/** Opens a PDF. Large files load by range, so they open as fast as small ones. */
export async function openPdf(file: DocFile): Promise<import("pdfjs-dist").PDFDocumentLoadingTask> {
  const { lib } = await loadPdfjs();
  const common = {
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
    iccUrl: "/pdfjs/iccs/",
    isEvalSupported: false,
    enableXfa: true,
  };

  if (file.size <= READ_WHOLE) {
    return lib.getDocument({ ...common, data: await file.read(0, file.size) });
  }

  let task: import("pdfjs-dist").PDFDocumentLoadingTask | null = null;
  class Transport extends lib.PDFDataRangeTransport {
    override requestDataRange(begin: number, end: number) {
      file.read(begin, end).then(
        (chunk) => this.onDataRange(begin, chunk),
        (err) => {
          console.error(err);
          // PDF.js has no way to hear that a range failed; give up on the document instead.
          task?.destroy();
        },
      );
    }
  }
  const initial = await file.read(0, Math.min(file.size, CHUNK));
  task = lib.getDocument({
    ...common,
    range: new Transport(file.size, initial),
    rangeChunkSize: CHUNK,
    disableAutoFetch: true,
    disableStream: true,
  });
  return task;
}
