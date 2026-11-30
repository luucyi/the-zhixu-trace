import type { NoteDetail, NoteText } from "../api/contracts";

function normalizedTitle(title: string) {
  return title.trim() || "未命名的想法";
}

export function editableFields({
  title,
  body,
  kind,
  collection_id,
  tags,
}: NoteText): NoteText {
  return { title: normalizedTitle(title), body, kind, collection_id, ...(tags && { tags }) };
}

export function sameNoteText(a: NoteText, b: NoteText) {
  return (
    normalizedTitle(a.title) === normalizedTitle(b.title) &&
    a.body === b.body &&
    a.kind === b.kind &&
    JSON.stringify(a.tags ?? []) === JSON.stringify(b.tags ?? []) &&
    a.collection_id === b.collection_id
  );
}

export function canRetryAfterConflict(fresh: NoteDetail, lastSaved: NoteText) {
  return sameNoteText(fresh, lastSaved);
}
