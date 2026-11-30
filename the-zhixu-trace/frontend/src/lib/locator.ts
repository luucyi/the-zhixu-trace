import type { Anchor, Citation, DocumentHit } from "../api/contracts";
export function readerUrl(
  base: string,
  doc: string,
  version: string,
  extraction: string,
  ordinal: number,
  block?: string | null,
  start?: number,
  end?: number,
) {
  const params = new URLSearchParams({
    versionId: version,
    extractionId: extraction,
    page: String(ordinal + 1),
  });
  if (block) params.set("anchorId", block);
  if (start !== undefined && end !== undefined) {
    params.set("start", String(start));
    params.set("end", String(end));
  }
  return `${base}/documents/${encodeURIComponent(doc)}?${params}`;
}
export function hitUrl(base: string, hit: DocumentHit) {
  return readerUrl(
    base,
    hit.document_id,
    hit.version_id,
    hit.extraction_id,
    hit.ordinal,
    hit.block_id,
    hit.start_offset,
    hit.end_offset,
  );
}
export function citationUrl(base: string, c: Citation) {
  return c.availability === "available" && c.locator && c.block_id
    ? readerUrl(
        base,
        c.document_id,
        c.version_id,
        c.extraction_id,
        c.locator.ordinal,
        c.block_id,
        c.start_offset,
        c.end_offset,
      )
    : null;
}
export function selectedAnchor(
  element: HTMLElement,
  blockId: string,
  selection: Selection | null,
): Anchor | null {
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (
    !element.contains(range.startContainer) ||
    !element.contains(range.endContainer)
  )
    return null;
  const prefix = range.cloneRange();
  prefix.selectNodeContents(element);
  prefix.setEnd(range.startContainer, range.startOffset);
  const start = Array.from(prefix.toString()).length;
  const chars = Array.from(range.toString()).slice(0, 10000);
  return chars.join("").trim()
    ? {
        block_id: blockId,
        start_offset: start,
        end_offset: start + chars.length,
        quote: chars.join(""),
      }
    : null;
}
