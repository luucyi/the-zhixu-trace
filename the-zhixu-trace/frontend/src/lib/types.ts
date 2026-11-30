export type DocStatus = "ready" | "needs_ocr" | "failed";
export interface SourcePage {
  index: number;
  text: string;
}
export interface DocumentRecord {
  id: string;
  versionId: string;
  title: string;
  filename: string;
  type: "PDF" | "MD" | "TXT";
  kind: "文献" | "课程" | "资料";
  author: string;
  collectionId: string;
  tags: string[];
  status: DocStatus;
  error?: string;
  pages: SourcePage[];
  createdAt: string;
  updatedAt: string;
  favorite: boolean;
  archived: boolean;
  size: number;
  demo?: boolean;
}
export interface Citation {
  documentId: string;
  versionId: string;
  pageIndex: number;
  quote: string;
}
export interface NoteRecord {
  id: string;
  title: string;
  body: string;
  kind: "想法" | "疑问" | "总结" | "批注";
  collectionId: string;
  citations: Citation[];
  createdAt: string;
  updatedAt: string;
  revision: number;
}
export interface Collection {
  id: string;
  name: string;
  description: string;
  color: string;
}
export interface Settings {
  name: string;
  compact: boolean;
}
export interface WorkspaceData {
  schemaVersion: 1;
  documents: DocumentRecord[];
  notes: NoteRecord[];
  collections: Collection[];
  settings: Settings;
}
export interface SearchHit {
  id: string;
  kind: "document" | "note";
  title: string;
  text: string;
  pageIndex: number;
  score: number;
  document?: DocumentRecord;
  note?: NoteRecord;
}
