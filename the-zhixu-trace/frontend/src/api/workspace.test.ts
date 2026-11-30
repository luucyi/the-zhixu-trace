import { describe, it, expect } from "vitest";
import { parseFile } from "./workspace";

describe("local text import", () => {
  it("extracts UTF-8 paragraphs and preserves the original filename", async () => {
    const record = await parseFile(
      new File(["第一段资料\n\n第二段内容"], "学习笔记.md"),
      "ml",
    );
    expect(record.filename).toBe("学习笔记.md");
    expect(record.pages.map((page) => page.text)).toEqual([
      "第一段资料",
      "第二段内容",
    ]);
    expect(record.status).toBe("ready");
    expect(record.collectionId).toBe("ml");
  });
  it("rejects unsupported and empty files", async () => {
    await expect(
      parseFile(new File(["hello"], "file.exe"), ""),
    ).rejects.toThrow("支持");
    await expect(
      parseFile(new File(["   \n"], "empty.txt"), ""),
    ).rejects.toThrow("没有可检索");
  });
  it("rejects invalid UTF-8 instead of silently corrupting the source", async () => {
    await expect(
      parseFile(
        new File([new Uint8Array([0xff, 0xfe, 0x80])], "legacy.txt"),
        "",
      ),
    ).rejects.toThrow("UTF-8");
  });
});
