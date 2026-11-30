import { describe, expect, it } from "vitest";
import { createSeed } from "./seed";
import { searchWorkspace, excerpt } from "./search";

describe("workspace keyword search boundaries", () => {
  it("locates relevant source pages and keeps their document version", () => {
    const hits = searchWorkspace(createSeed(), "自注意力");
    expect(
      hits.some(
        (hit) =>
          hit.document?.id === "attention" &&
          hit.pageIndex === 1 &&
          hit.document.versionId === "attention-v1",
      ),
    ).toBe(true);
  });
  it("excludes archived and unparsed documents", () => {
    const data = createSeed();
    data.documents = data.documents.map((doc) => ({ ...doc, archived: true }));
    expect(
      searchWorkspace(data, "注意力").every((hit) => hit.kind === "note"),
    ).toBe(true);
    data.documents = data.documents.map((doc) => ({
      ...doc,
      archived: false,
      status: "needs_ocr",
    }));
    expect(searchWorkspace(data, "注意力", "", "PDF")).toHaveLength(0);
  });
  it("honors collection and file type together", () => {
    const hits = searchWorkspace(createSeed(), "结论", "research", "MD");
    expect(hits.length).toBeGreaterThan(0);
    expect(
      hits.every(
        (hit) =>
          hit.document?.collectionId === "research" &&
          hit.document.type === "MD",
      ),
    ).toBe(true);
  });
  it("distinguishes personal notes from source documents", () => {
    const hits = searchWorkspace(createSeed(), "引用", "", "NOTE");
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((hit) => hit.kind === "note" && !hit.document)).toBe(
      true,
    );
  });
  it("does not invent semantic answers for unmatched or empty queries", () => {
    expect(searchWorkspace(createSeed(), "")).toHaveLength(0);
    expect(searchWorkspace(createSeed(), "量子色动力学")).toHaveLength(0);
  });
  it("keeps a matched passage in the visible excerpt", () => {
    const text = "前文".repeat(160) + "证据链" + "后文".repeat(160);
    expect(excerpt(text, "证据链")).toContain("证据链");
    expect(excerpt(text, "证据链").startsWith("…")).toBe(true);
  });
});
