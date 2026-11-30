/** What a view reports once its document is open, for the history. */
export interface LoadedInfo {
  title?: string;
  author?: string;
  /** Makes a small cover image (JPEG), when the history has none yet. */
  cover: () => Promise<Blob | null>;
}
