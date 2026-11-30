import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { UploadCloud, FileText, Check, AlertCircle } from "lucide-react";
import { useWorkspace } from "../app/useWorkspace";
import { errorText, id } from "../api/http";
import type { DocumentRow, IngestReceipt } from "../api/contracts";
import { Modal } from "./ui";

interface Item {
  name: string;
  message: string;
  status: "working" | "done" | "error";
}
const stages: Record<string, string> = {
  queued: "已上传，等待解析",
  starting: "正在启动解析",
  parsing: "正在提取原文",
  indexing: "正在建立索引",
  embedding: "正在生成检索向量",
};
export function UploadPanel() {
  const { api, path, data, refresh, closeUpload } = useWorkspace();
  const topicId = useLocation().pathname.split("/")[4];
  const [collection, setCollection] = useState(
    data.collections.some((c) => c.id === topicId) ? topicId : "",
  );
  const input = useRef<HTMLInputElement>(null),
    active = useRef<AbortController | null>(null);
  const [items, setItems] = useState<Item[]>([]),
    [busy, setBusy] = useState(false),
    [drag, setDrag] = useState(false);
  useEffect(() => () => active.current?.abort(), []);
  async function upload(files: File[]) {
    if (!files.length || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    setBusy(true);
    setItems(
      files.map((file) => ({
        name: file.name,
        status: "working",
        message: "等待上传",
      })),
    );
    const show = (index: number, status: Item["status"], message: string) => {
      if (!signal.aborted)
        setItems((rows) =>
          rows.map((row, i) =>
            i === index ? { ...row, status, message } : row,
          ),
        );
    };
    try {
      for (const [index, file] of files.entries()) {
        if (signal.aborted) break;
        try {
          if (!/\.(pdf|md|txt)$/i.test(file.name))
            throw new Error("请选择 PDF、Markdown 或 TXT 文件。");
          const form = new FormData();
          form.append("file", file);
          if (collection) form.append("collection_ids", collection);
          show(index, "working", "正在上传…");
          const receipt = await api.json<IngestReceipt>(
            path + "/documents",
            "POST",
            form,
            signal,
            crypto.randomUUID(),
          );
          show(
            index,
            "working",
            receipt.duplicate
              ? "相同文件已存在，正在确认索引"
              : "已上传，等待索引",
          );
          void refresh();
          await api.waitJob(
            receipt.job_id,
            (stage) => show(index, "working", stages[stage] ?? "正在处理资料"),
            signal,
          );
          const doc = await api.json<DocumentRow>(
            "/documents/" + id(receipt.document_id),
            "GET",
            undefined,
            signal,
          );
          const status =
            doc.status === "ready"
              ? "可检索"
              : doc.status === "partial"
                ? "部分内容可检索"
                : doc.status === "needs_ocr"
                  ? "需要 OCR"
                  : doc.warning || "请到资料库查看状态";
          show(
            index,
            "done",
            (receipt.duplicate ? "已有相同文件 · " : "") + status,
          );
        } catch (error) {
          show(index, "error", errorText(error));
        }
      }
    } finally {
      if (!signal.aborted) {
        await refresh();
        setBusy(false);
      }
      active.current = null;
    }
  }
  return (
    <Modal title="添加资料" onClose={closeUpload}>
      <label className="field">
        所属专题
        <select
          disabled={busy}
          value={collection}
          onChange={(e) => setCollection(e.target.value)}
        >
          <option value="">未分类</option>
          {data.collections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <input
        ref={input}
        type="file"
        multiple
        accept=".pdf,.md,.txt"
        className="sr-only"
        aria-label="选择资料文件"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void upload(files);
        }}
      />
      <button
        className={"dropzone " + (drag ? "dragging" : "")}
        disabled={busy}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void upload(Array.from(e.dataTransfer.files));
        }}
      >
        <UploadCloud size={31} />
        <strong>{busy ? "正在处理资料…" : "拖放文件到这里，或点击选择"}</strong>
        <span>PDF、Markdown、TXT</span>
      </button>
      <p className="caption">
        上传后由服务器提取原文并建立索引。已接收的文件在关闭窗口后会继续处理。
      </p>
      <div className="upload-items" aria-live="polite">
        {items.map((item, index) => (
          <div className="upload-item" key={index}>
            <FileText size={18} />
            <div>
              <strong>{item.name}</strong>
              <small>{item.message}</small>
            </div>
            {item.status === "working" ? (
              <span className="spinner" />
            ) : item.status === "done" ? (
              <Check size={18} className="accent" />
            ) : (
              <AlertCircle size={18} className="warning" />
            )}
          </div>
        ))}
      </div>
      <div className="modal-actions">
        <button className="button primary" onClick={closeUpload}>
          {busy ? "关闭" : "完成"}
        </button>
      </div>
    </Modal>
  );
}
