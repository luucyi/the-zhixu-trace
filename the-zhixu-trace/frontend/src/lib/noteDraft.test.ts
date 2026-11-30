import { describe, it, expect } from "vitest";
import type { NoteDetail } from "../api/contracts";
import { canRetryAfterConflict, editableFields, sameNoteText } from "./noteDraft";

const note: NoteDetail = {
  id: "n",
  workspace_id: "space",
  title: "摘录",
  body: "我的想法",
  kind: "批注",
  collection_id: null,
  revision: 1,
  citation_count: 0,
  links: [],
  created_at: "2026-11-28T00:00:00Z",
  updated_at: "2026-11-28T00:00:00Z",
};

describe("服务端笔记草稿", () => {
  it("保存只提交编辑字段，服务端修订与链接计数不触发新的正文写入", () => {
    const refreshed = { ...note, revision: 2, citation_count: 1 };
    expect(sameNoteText(note, refreshed)).toBe(true);
    expect(editableFields(refreshed)).toEqual({
      title: "摘录",
      body: "我的想法",
      kind: "批注",
      collection_id: null,
    });
  });
  it("保留分类和正文的改动，并按实际提交的标题判断是否已保存", () => {
    expect(sameNoteText(note, { ...note, collection_id: "other" })).toBe(false);
    expect(sameNoteText(note, { ...note, kind: "总结" })).toBe(false);
    expect(sameNoteText(note, { ...note, body: "另一条观察" })).toBe(false);
    expect(
      sameNoteText(
        { ...note, title: "   " },
        { ...note, title: "未命名的想法" },
      ),
    ).toBe(true);
  });
  it("冲突后仅在服务端内容与上次保存一致时才允许自动重试", () => {
    const sameOnServer: NoteDetail = { ...note, revision: 3 };
    const serverChanged: NoteDetail = { ...note, revision: 3, body: "别人改的正文" };
    expect(canRetryAfterConflict(sameOnServer, note)).toBe(true);
    expect(canRetryAfterConflict(serverChanged, note)).toBe(false);
  });
});
