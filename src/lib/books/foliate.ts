// Opening e-books with foliate-js (vendor/foliate-js). It loads on first use.
//
// foliate-js is plain JavaScript; its modules are used untyped (`Untyped`), and the parts
// Expedite relies on are typed here.
//
// Zip-based books (EPUB, FBZ, CBZ) are read by range through the document's `read()`, so a large
// comic archive opens without being read whole. MOBI, AZW3 and FB2 are read whole; they are
// usually small.

import type { DocFile } from "#lib/documents.ts";

/** The parts of foliate-js's book object Expedite uses. */
export interface Book {
  metadata?: { title?: unknown; author?: unknown; language?: unknown };
  toc?: TocItem[];
  dir?: string;
  sections: { linear?: string }[];
  rendition?: { layout?: string };
  resolveHref(href: string): unknown;
  getCover?(): Promise<Blob | null>;
  destroy?(): void;
}

export interface TocItem {
  label: string;
  href: string;
  subitems?: TocItem[];
}

/** foliate-js's <foliate-view> element. */
export interface FoliateView extends HTMLElement {
  book: Book;
  renderer: HTMLElement & {
    setStyles?(css: string | [string, string]): void;
    next(): Promise<void>;
    prev(): Promise<void>;
    getContents(): { doc: Document; index: number }[];
  };
  isFixedLayout: boolean;
  lastLocation: Relocation | null;
  open(book: Book): Promise<void>;
  close(): void;
  init(opts: { lastLocation?: string; showTextStart?: boolean }): Promise<void>;
  goTo(target: string | number): Promise<unknown>;
  goToFraction(fraction: number): Promise<void>;
  goLeft(): Promise<void>;
  goRight(): Promise<void>;
  prev(distance?: number): Promise<void>;
  next(distance?: number): Promise<void>;
  getSectionFractions(): number[];
  search(opts: {
    query: string;
    matchCase?: boolean;
    matchWholeWords?: boolean;
    matchDiacritics?: boolean;
    drawOptions?: { color?: string };
  }): AsyncGenerator<SearchResult>;
  clearSearch(): void;
  select(target: string): Promise<void>;
  deselect(): void;
  getCFI(index: number, range: Range): string;
  addAnnotation(annotation: { value: string }): Promise<unknown>;
  deleteAnnotation(annotation: { value: string }): Promise<unknown>;
}

export interface Relocation {
  fraction: number;
  cfi: string;
  section?: { current: number; total: number };
  location?: { current: number; next: number; total: number };
  tocItem?: { label?: string; href?: string };
}

export type SearchResult =
  | "done"
  | { progress: number }
  | { label: string; subitems: { cfi: string; excerpt: { pre: string; match: string; post: string } }[] };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Untyped = any;

let loading: Promise<void> | null = null;

/** Registers <foliate-view>. */
export function loadFoliate(): Promise<void> {
  loading ??= import("#foliate/view.js").then(() => {});
  loading.catch(() => (loading = null));
  return loading;
}

async function zipLoader(file: DocFile) {
  const { configure, ZipReader, BlobReader, TextWriter, BlobWriter }: Untyped = await import("#foliate/vendor/zip.js");
  configure({ useWebWorkers: false });
  // A zip.js reader over the document's bytes, read by range. It extends BlobReader for zip.js's
  // stream plumbing (its Reader base class is not exported), but never reads a blob.
  class RangeReader extends BlobReader {
    constructor() {
      super(new Blob([]));
      this.size = file.size;
      (this as Untyped).chunkSize = 512 * 1024;
    }
    readUint8Array(offset: number, length: number) {
      return file.read(offset, Math.min(file.size, offset + length));
    }
  }
  const reader = new ZipReader(new RangeReader());
  const entries: { filename: string; uncompressedSize: number; getData(w: unknown): Promise<unknown> }[] = await reader.getEntries();
  const map = new Map(entries.map((e) => [e.filename, e]));
  const load =
    <A extends unknown[]>(f: (entry: (typeof entries)[number], ...args: A) => Promise<unknown>) =>
    (name: string, ...args: A) =>
      map.has(name) ? f(map.get(name)!, ...args) : null;
  return {
    entries,
    loadText: load((e) => e.getData(new TextWriter())),
    // Without a type, browsers will not show an SVG image; give one from the file name.
    loadBlob: load((e, type?: string) => e.getData(new BlobWriter(type ?? imageType(e.filename)))),
    getSize: (name: string) => map.get(name)?.uncompressedSize ?? 0,
  };
}

const IMAGE_TYPES: Record<string, string> = {
  svg: "image/svg+xml",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  jxl: "image/jxl",
  bmp: "image/bmp",
};

function imageType(name: string): string | undefined {
  return IMAGE_TYPES[name.split(".").pop()?.toLowerCase() ?? ""];
}

/** Opens a document as a foliate-js book. */
export async function makeBook(file: DocFile): Promise<Book> {
  switch (file.kind) {
    case "epub": {
      const { EPUB }: Untyped = await import("#foliate/epub.js");
      return new EPUB(await zipLoader(file)).init();
    }
    case "cbz": {
      const { makeComicBook }: Untyped = await import("#foliate/comic-book.js");
      return makeComicBook(await zipLoader(file), { name: file.name });
    }
    case "fbz": {
      const loader = await zipLoader(file);
      const entry = loader.entries.find((e) => e.filename.toLowerCase().endsWith(".fb2")) ?? loader.entries[0];
      const blob = (await loader.loadBlob(entry.filename)) as Blob;
      const { makeFB2 }: Untyped = await import("#foliate/fb2.js");
      return makeFB2(blob);
    }
    case "fb2": {
      const { makeFB2 }: Untyped = await import("#foliate/fb2.js");
      return makeFB2(await file.blob());
    }
    case "mobi":
    case "azw3": {
      const blob = await file.blob();
      const { isMOBI, MOBI }: Untyped = await import("#foliate/mobi.js");
      if (!(await isMOBI(blob))) throw new Error("This file is damaged or is not a Kindle book.");
      const fflate: Untyped = await import("#foliate/vendor/fflate.js");
      return new MOBI({ unzlib: fflate.unzlibSync }).open(blob);
    }
    default:
      throw new Error(`Expedite cannot open ${file.name} as a book.`);
  }
}

/** A title or name from book metadata, which may be a string or a map of languages. */
export function metaText(value: unknown): string {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(metaText).filter(Boolean).join(", ");
  if (typeof value === "object") {
    const v = value as Record<string, unknown>;
    if ("name" in v) return metaText(v.name);
    return metaText(Object.values(v)[0]);
  }
  return String(value);
}
