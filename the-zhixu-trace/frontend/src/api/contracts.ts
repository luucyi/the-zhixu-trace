export type FileType = "PDF" | "MD" | "TXT";
export type NoteKind = "想法" | "疑问" | "假设" | "待验证观点" | "总结" | "批注";
export type DocState =
  | "queued"
  | "running"
  | "ready"
  | "partial"
  | "needs_ocr"
  | "failed"
  | "cancelled";
export interface Session {
  user: { id: string; email: string };
  csrf_token: string;
}
export interface Space {
  id: string;
  name: string;
  role: "owner" | "editor" | "viewer";
}
export interface Tag {
  id: string;
  name: string;
}
export interface Collection extends Tag {
  color: string;
  description: string;
  kind: "course" | "topic";
}
export interface DocumentRow {
  id: string;
  title: string;
  kind: string;
  author: string;
  document_date?: string | null;
  favorite: boolean;
  archived: boolean;
  current_version_id: string;
  requested_extraction_id: string;
  published_extraction_id: string | null;
  published_version_id: string | null;
  version_number: number;
  filename: string;
  file_type: FileType;
  size: number;
  status: DocState;
  warning: string | null;
  collection_ids: string[];
  tag_ids: string[];
  created_at: string;
  updated_at: string;
}
export interface Version {
  id: string;
  number: number;
  filename: string;
  file_type: FileType;
}
export interface Block {
  id: string;
  ordinal: number;
  page_index: number | null;
  body: string;
}
export interface Blocks {
  extraction: { id: string; status: DocState; warning: string | null };
  items: Block[];
  next_after: number | null;
  total: number;
}
export interface Source {
  block_id: string;
  document_id: string;
  version_id: string;
  extraction_id: string;
  body: string;
  ordinal: number;
  page_index: number | null;
  title: string;
  file_type: FileType;
  workspace_id: string;
}
export interface Anchor {
  block_id: string;
  start_offset: number;
  end_offset: number;
  quote: string;
}
export interface Citation {
  id: string;
  workspace_id: string;
  availability: "available" | "deleted";
  document_id: string;
  version_id: string;
  extraction_id: string;
  block_id: string | null;
  start_offset: number;
  end_offset: number;
  quote: string | null;
  context: string | null;
  context_start_offset: number | null;
  title: string | null;
  locator: {
    kind: "pdf" | "paragraph";
    page_index: number | null;
    ordinal: number;
  } | null;
}
export interface LinkRow {
  id: string;
  note_id: string;
  citation: Citation | null;
  target_note_id: string | null;
}
export interface NoteText {
  tags?: string[];
  title: string;
  body: string;
  kind: NoteKind;
  collection_id: string | null;
}
export interface NoteRow extends NoteText {
  id: string;
  workspace_id: string;
  revision: number;
  created_at: string;
  updated_at: string;
  citation_count: number;
}
export interface NoteDetail extends NoteRow {
  attachments?: { id: string; filename: string; size: number }[];
  links: LinkRow[];
}
export interface DocumentHit {
  id: string;
  kind: "document";
  title: string;
  text: string;
  document_id: string;
  version_id: string;
  extraction_id: string;
  block_id: string;
  ordinal: number;
  page_index: number | null;
  start_offset: number;
  end_offset: number;
}
export interface NoteHit {
  id: string;
  kind: "note";
  title: string;
  text: string;
  note_id: string;
}
export interface SearchResult {
  items: (DocumentHit | NoteHit)[];
  next_cursor: number | null;
  mode: "keyword" | "hybrid";
  notice: string | null;
}
export interface Scope {
  author?: string;
  created_from?: string;
  created_to?: string;
  include_documents: boolean;
  include_notes: boolean;
  collection_id?: string;
  file_type?: FileType;
}
export type JobStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled";
export interface Job {
  id: string;
  status: JobStatus;
  stage: string;
  error: string | null;
}
export interface IngestReceipt {
  document_id: string;
  version_id: string;
  job_id: string;
  duplicate: boolean;
}
export interface Answer {
  id: string;
  workspace_id: string;
  question: string;
  job: { id: string; status: JobStatus };
  mode: "extractive" | "generated" | "insufficient" | null;
  notice: string | null;
  claims: {
    id: string;
    kind: "excerpt" | "synthesis";
    body: string | null;
    availability: "available" | "source_deleted";
    citations: Citation[];
  }[];
}
