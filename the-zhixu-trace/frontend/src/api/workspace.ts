import {
  get,
  set,
  del,
  update as updateStoredValue,
  createStore,
} from "idb-keyval";
import { createSeed } from "../lib/seed";
import type { WorkspaceData, DocumentRecord } from "../lib/types";

const store = createStore("trace-workspace", "data");
let queue: Promise<unknown> = Promise.resolve();
export const workspaceKey = ["workspace", "personal"] as const;

export const workspaceRepository = {
  async load(): Promise<WorkspaceData> {
    await queue;
    const saved = await get<WorkspaceData>("workspace", store);
    if (saved) return saved;
    const initial = createSeed();
    await set("workspace", initial, store);
    return initial;
  },
  mutate(
    update: (data: WorkspaceData) => WorkspaceData,
  ): Promise<WorkspaceData> {
    const operation = queue.then(async () => {
      let next: WorkspaceData | undefined;
      await updateStoredValue<WorkspaceData>(
        "workspace",
        (current) => {
          next = update(current ?? createSeed());
          return next;
        },
        store,
      );
      if (!next) throw new Error("本地数据更新失败");
      return next;
    });
    queue = operation.catch(() => {});
    return operation;
  },
  saveFile: (id: string, file: File) => set(`file:${id}`, file, store),
  getFile: (id: string) => get<File>(`file:${id}`, store),
  removeFile: (id: string) => del(`file:${id}`, store),
};

export const newId = () => crypto.randomUUID();
export async function parseFile(
  file: File,
  collectionId: string,
): Promise<DocumentRecord> {
  if (file.size > 25 * 1024 * 1024)
    throw new Error("文件超过 25 MB，请选择更小的文件。");
  const extension = file.name.split(".").at(-1)?.toUpperCase();
  if (!["PDF", "TXT", "MD"].includes(extension ?? ""))
    throw new Error("当前支持 PDF、TXT 和 Markdown 文件。");
  const type = extension as DocumentRecord["type"];
  let pages: DocumentRecord["pages"] = [];
  if (type === "PDF") {
    const { loadPdf } = await import("../lib/pdf");
    const task = loadPdf(new Uint8Array(await file.arrayBuffer()));
    try {
      const pdf = await task.promise;
      if (pdf.numPages > 300) throw new Error("本地预览最多处理 300 页 PDF。");
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        const text = content.items
          .map((item) =>
            "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "",
          )
          .join("");
        pages.push({ index: i - 1, text });
        page.cleanup();
      }
    } finally {
      await task.destroy();
    }
  } else {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      );
    } catch {
      throw new Error("文本编码无法识别，请转换为 UTF-8 后重试。");
    }
    if (text.includes("\u0000"))
      throw new Error("无法识别为文本，请上传 UTF-8 编码文件。");
    pages = text
      .split(/\n\s*\n/)
      .filter(Boolean)
      .map((text, index) => ({ index, text }));
    if (!pages.some((page) => page.text.trim()))
      throw new Error("文件中没有可检索的文字。");
  }
  const now = new Date().toISOString();
  const id = newId();
  return {
    id,
    versionId: `${id}-v1`,
    title: file.name.replace(/\.[^.]+$/, ""),
    filename: file.name,
    type,
    kind: "资料",
    author: "",
    collectionId,
    tags: [],
    status: pages.some((p) => p.text.trim()) ? "ready" : "needs_ocr",
    pages,
    createdAt: now,
    updatedAt: now,
    favorite: false,
    archived: false,
    size: file.size,
  };
}
