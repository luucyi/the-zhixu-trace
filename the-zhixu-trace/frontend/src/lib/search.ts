import type { WorkspaceData, SearchHit } from "./types";

export function searchWorkspace(
  data: WorkspaceData,
  query: string,
  collectionId = "",
  type = "",
): SearchHit[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const score = (title: string, text: string) =>
    terms.reduce(
      (sum, term) =>
        sum +
        (title.toLocaleLowerCase().includes(term) ? 5 : 0) +
        (text.toLocaleLowerCase().includes(term) ? 2 : 0),
      0,
    );
  const hits: SearchHit[] = [];
  for (const document of data.documents) {
    if (
      document.archived ||
      document.status !== "ready" ||
      (collectionId && document.collectionId !== collectionId) ||
      (type && type !== document.type)
    )
      continue;
    for (const page of document.pages) {
      const value = score(document.title, page.text);
      if (value)
        hits.push({
          id: `${document.id}:${page.index}`,
          kind: "document",
          title: document.title,
          text: page.text,
          pageIndex: page.index,
          score: value,
          document,
        });
    }
  }
  if (!type || type === "NOTE")
    for (const note of data.notes) {
      if (collectionId && note.collectionId !== collectionId) continue;
      const value = score(note.title, note.body);
      if (value)
        hits.push({
          id: note.id,
          kind: "note",
          title: note.title,
          text: note.body,
          pageIndex: 0,
          score: value,
          note,
        });
    }
  return hits.sort((a, b) => b.score - a.score);
}

export function excerpt(text: string, query: string, length = 190): string {
  const term = query.trim().split(/\s+/)[0]?.toLocaleLowerCase();
  const at = term ? text.toLocaleLowerCase().indexOf(term) : 0;
  const start = Math.max(0, at - 45);
  return `${start ? "…" : ""}${text.slice(start, start + length).replace(/\n+/g, " ")}${text.length > start + length ? "…" : ""}`;
}
