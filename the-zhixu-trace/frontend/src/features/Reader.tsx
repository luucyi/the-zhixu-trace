import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Download,
  ChevronLeft,
  ChevronRight,
  Quote,
  NotebookPen,
  Star,
} from "lucide-react";
import type {
  Anchor,
  Blocks,
  Version,
  NoteRow,
  LinkRow,
  DocumentRow,
  IngestReceipt,
} from "../api/contracts";
import { apiUrl, downloadBlob, errorText, id } from "../api/http";
import { useWorkspace } from "../app/useWorkspace";
import { EmptyState, Modal, StatusBadge } from "../components/ui";
import { selectedAnchor } from "../lib/locator";
import { Passage, position } from "./Evidence";
const PdfCanvas = lazy(() => import("./reader/PdfCanvas"));
export function Reader() {
  const { data, base } = useWorkspace(),
    { documentId } = useParams();
  const [params] = useSearchParams();
  const doc = data.documents.find((d) => d.id === documentId);
  if (!doc)
    return (
      <div className="page">
        <EmptyState
          title="资料不可用"
          description="此资料已移除或不属于当前空间。"
          action={
            <Link className="button" to={base + "/library"}>
              返回资料库
            </Link>
          }
        />
      </div>
    );
  return (
    <DocumentReader
      key={doc.id + "-" + (params.get("versionId") || doc.current_version_id)}
      doc={doc}
    />
  );
}
function DocumentReader({ doc }: { doc: DocumentRow }) {
  const { api, key, path, base, canWrite, write, notify } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const version = params.get("versionId") || doc.current_version_id,
    extraction = params.get("extractionId");
  const page = Number(params.get("page") ?? 1),
    validPage = Number.isSafeInteger(page) && page >= 1;
  const anchorId = params.get("anchorId"),
    start = params.has("start") ? Number(params.get("start")) : -1,
    end = params.has("end") ? Number(params.get("end")) : -1;
  const versions = useQuery({
    queryKey: [...key, "versions", doc.id],
    queryFn: ({ signal }) =>
      api.list<Version>("/documents/" + id(doc.id) + "/versions", signal),
  });
  const selectedVersion = versions.data?.find((v) => v.id === version);
  const blocks = useQuery({
    queryKey: [...key, "blocks", version, extraction, page],
    enabled: !!selectedVersion && validPage,
    queryFn: ({ signal }) => {
      const qs = new URLSearchParams({ after: String(page - 2), limit: "1" });
      if (extraction) qs.set("extraction_id", extraction);
      return api.json<Blocks>(
        "/document-versions/" + id(version) + "/blocks?" + qs,
        "GET",
        undefined,
        signal,
      );
    },
    refetchInterval: (q) =>
      ["queued", "running"].includes(q.state.data?.extraction.status ?? "")
        ? 900
        : false,
    retry: false,
  });
  const notes = useQuery({
    queryKey: [...key, "reader-notes", doc.id, version],
    enabled: !!selectedVersion,
    queryFn: ({ signal }) =>
      api.list<NoteRow>(
        path +
          "/notes?document_id=" +
          id(doc.id) +
          "&version_id=" +
          id(version),
        signal,
      ),
  });
  const [view, setView] = useState<"text" | "pdf">("text"),
    [scale, setScale] = useState(1);
  const textRef = useRef<HTMLDivElement>(null),
    [selection, setSelection] = useState<Anchor | null>(null),
    [annotation, setAnnotation] = useState<Anchor | null>(null);
  const [comment, setComment] = useState(""),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState("");
  useEffect(() => {
    setSelection(null);
    setAnnotation(null);
    setFailure("");
    setComment("");
    if (anchorId) setView("text");
  }, [page, extraction, anchorId, start, end]);
  const block = blocks.data?.items[0],
    state = blocks.data?.extraction.status,
    unit = selectedVersion?.file_type === "PDF" ? "页" : "段";
  const total = blocks.data?.total ?? 0;
  const invalidAnchor =
    !!anchorId &&
    !!blocks.data &&
    (!block ||
      block.id !== anchorId ||
      block.ordinal !== page - 1 ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end <= start ||
      end > Array.from(block.body).length);
  const contentPath = "/document-versions/" + id(version) + "/content";
  const activeReader = useRef(true);
  useEffect(() => {
    activeReader.current = true;
    return () => { activeReader.current = false; };
  }, []);
  async function processVersion(file?: File) {
    if (busy) return;
    setBusy(true);
    try {
      const form = new FormData();
      if (file) form.append("file", file);
      const receipt = await write(async () => {
        const result = await api.json<IngestReceipt>(
          file ? "/documents/" + id(doc.id) + "/versions" : "/document-versions/" + id(version) + "/reprocess",
          "POST", file ? form : undefined, undefined, crypto.randomUUID());
        await api.waitJob(result.job_id);
        return result;
      });
      if (!activeReader.current) return;
      setParams({ versionId: receipt.version_id });
      notify(file ? "版本已处理" : "所选版本已重新解析");
    } catch {
      await versions.refetch();
      await blocks.refetch();
    } finally {
      setBusy(false);
    }
  }
  function move(next: number) {
    const qs = new URLSearchParams({ versionId: version, page: String(next) });
    if (blocks.data) qs.set("extractionId", blocks.data.extraction.id);
    setParams(qs);
  }
  function select() {
    if (textRef.current && block)
      setSelection(
        selectedAnchor(textRef.current, block.id, window.getSelection()),
      );
  }
  function excerpt() {
    if (block) {
      const chars = Array.from(block.body).slice(0, 10000);
      setAnnotation({
        block_id: block.id,
        start_offset: 0,
        end_offset: chars.length,
        quote: chars.join(""),
      });
    }
  }
  async function save() {
    if (!annotation || busy) return;
    setBusy(true);
    setFailure("");
    try {
      await write(() =>
        api.json<LinkRow>("/documents/" + id(doc.id) + "/annotations", "POST", {
          anchor: annotation,
          title: (doc.title + " · 阅读批注").slice(0, 240),
          body: comment,
        }),
      );
      setAnnotation(null);
      setComment("");
      setSelection(null);
      notify("批注已保存，可在相关笔记中查看。");
    } catch (e) {
      setFailure(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="reader-page">
      <div className="reader-heading">
        <div>
          <Link className="text-link" to={base + "/library"}>
            <ArrowLeft size={15} />
            返回资料库
          </Link>
          <h1>{doc.title}</h1>
          <div className="reader-info">
            <span>{selectedVersion?.filename ?? doc.filename}</span>
            {selectedVersion && <span>v{selectedVersion.number}</span>}
            {state && <StatusBadge status={state} />}
          </div>
        </div>
        <div className="heading-actions">
          <button
            className="icon-button"
            disabled={!canWrite}
            aria-label={doc.favorite ? "取消星标" : "添加星标"}
            onClick={() =>
              void write(() =>
                api.json("/documents/" + id(doc.id), "PATCH", {
                  favorite: !doc.favorite,
                }),
              ).catch(() => {})
            }
          >
            <Star size={18} fill={doc.favorite ? "currentColor" : "none"} />
          </button>
          <button
            className="button"
            disabled={!selectedVersion}
            onClick={() =>
              void api
                .blob(contentPath)
                .then((b) => downloadBlob(b, selectedVersion!.filename))
                .catch((e) => notify(errorText(e)))
            }
          >
            <Download size={16} />
            下载原文件
          </button>
        </div>
      </div>
      {versions.isError ? (
        <p role="alert">{errorText(versions.error)}</p>
      ) : versions.isPending ? (
        <p role="status">正在读取版本…</p>
      ) : !selectedVersion || !validPage ? (
        <EmptyState
          title="无法打开这个版本或位置"
          description="请从资料库重新选择版本。"
        />
      ) : (
        <div className="reader-workspace">
          <section className="reader-main">
            <div className="reader-controls">
              <div className="reader-view-tabs">
                <button
                  className={view === "text" ? "active" : ""}
                  onClick={() => setView("text")}
                >
                  文本视图
                </button>
                {selectedVersion.file_type === "PDF" && (
                  <button
                    className={view === "pdf" ? "active" : ""}
                    onClick={() => setView("pdf")}
                  >
                    原始 PDF
                  </button>
                )}
              </div>
              <div className="page-controls">
                <button
                  className="icon-button"
                  disabled={page <= 1}
                  aria-label={"上一" + unit}
                  onClick={() => move(page - 1)}
                >
                  <ChevronLeft size={16} />
                </button>
                <span>
                  {total ? `第 ${page} / ${total} ${unit}` : "等待原文"}
                </span>
                <button
                  className="icon-button"
                  disabled={blocks.data?.next_after == null}
                  aria-label={"下一" + unit}
                  onClick={() => move(page + 1)}
                >
                  <ChevronRight size={16} />
                </button>
                {view === "pdf" && (
                  <select
                    aria-label="缩放比例"
                    value={scale}
                    onChange={(e) => setScale(Number(e.target.value))}
                  >
                    {[0.75, 1, 1.25, 1.5, 2].map((v) => (
                      <option key={v} value={v}>
                        {v * 100}%
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
            {blocks.isError ? (
              <p role="alert">{errorText(blocks.error)}</p>
            ) : blocks.isPending ? (
              <p role="status">正在读取原文…</p>
            ) : invalidAnchor ? (
              <p className="info-callout" role="alert">
                此引用无法定位到指定的原文位置。
              </p>
            ) : total > 0 && page > total ? (
              <p className="info-callout" role="alert">
                此位置超出了当前版本的范围。
              </p>
            ) : (
              <>
                {blocks.data.extraction.warning && (
                  <div className="info-callout">
                    {blocks.data.extraction.warning}
                  </div>
                )}
                {view === "pdf" ? (
                  <Suspense fallback={<p role="status">正在加载 PDF…</p>}>
                    <PdfCanvas
                      file={apiUrl(contentPath)}
                      pageNumber={(block?.page_index ?? page - 1) + 1}
                      scale={scale}
                    />
                  </Suspense>
                ) : (
                  <div className="reader-paper-wrap">
                    <article className="reader-paper">
                      <div className="paper-kicker">
                        {selectedVersion.file_type} · 原文
                      </div>
                      <h2>{doc.title}</h2>
                      <div className="paper-rule" />
                      <div
                        className="paper-text"
                        ref={textRef}
                        onMouseUp={select}
                        onKeyUp={select}
                        tabIndex={0}
                      >
                        {block?.body ? (
                          <Passage
                            text={block.body}
                            start={anchorId ? start : -1}
                            end={anchorId ? end : -1}
                          />
                        ) : state === "queued" || state === "running" ? (
                          "正在建立索引…"
                        ) : state === "failed" ? (
                          "解析失败。"
                        ) : state === "needs_ocr" ? (
                          "此资料需要 OCR。"
                        ) : (
                          "此处没有可提取的文本。"
                        )}
                      </div>
                      <div className="paper-footer">
                        <span>版本 {selectedVersion.number}</span>
                        <span>
                          {block && position(block.ordinal, block.page_index)}
                        </span>
                      </div>
                    </article>
                    {canWrite && selection && (
                      <button
                        className="selection-action button primary"
                        onClick={() => {
                          setAnnotation(selection);
                          setComment("");
                        }}
                      >
                        <Quote size={15} />
                        保存选中摘录
                      </button>
                    )}
                  </div>
                )}
                <div className="reader-bottom">
                  <span>摘录与当前资料版本关联。</span>
                  <button
                    className="text-link"
                    disabled={!canWrite || !block?.body.trim()}
                    onClick={excerpt}
                  >
                    <Quote size={15} />
                    摘录当前{unit}
                  </button>
                </div>
              </>
            )}
          </section>
          <aside className="reader-sidebar">
            <div className="section-heading">
              <h2>
                <NotebookPen size={18} />
                相关笔记
              </h2>
              <span className="inline-count">{notes.data?.length ?? 0}</span>
            </div>
            {notes.isError ? (
              <p role="alert">{errorText(notes.error)}</p>
            ) : notes.data?.length ? (
              notes.data.map((n) => (
                <Link
                  key={n.id}
                  className="reader-note"
                  to={base + "/notes/" + id(n.id)}
                >
                  <span className="badge">{n.kind}</span>
                  <h3>{n.title}</h3>
                  <p>{n.body.slice(0, 100)}</p>
                </Link>
              ))
            ) : (
              <p className="caption">在原文中选中文字，即可保存摘录与想法。</p>
            )}
            <label className="field">
              资料版本
              <select
                value={version}
                onChange={(e) => setParams({ versionId: e.target.value })}
              >
                {versions.data.map((v) => (
                  <option value={v.id} key={v.id}>
                    v{v.number} · {v.filename}
                  </option>
                ))}
              </select>
            </label>
            {canWrite && <div className="field">
              <label>上传新版本<input type="file" accept=".md,.txt,.pdf" disabled={busy} onChange={e => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void processVersion(file);
              }} /></label>
              <button className="button" disabled={busy} onClick={() => void processVersion()}>重新解析所选版本</button>
            </div>}
          </aside>
        </div>
      )}
      {annotation && (
        <Modal
          title="保存阅读批注"
          onClose={() => {
            if (!busy) setAnnotation(null);
          }}
        >
          <blockquote className="annotation-quote">
            {annotation.quote}
          </blockquote>
          <label className="field">
            我的想法
            <textarea
              value={comment}
              maxLength={100000}
              rows={4}
              onChange={(e) => setComment(e.target.value)}
            />
          </label>
          {failure && <p role="alert">{failure}</p>}
          <div className="modal-actions">
            <button
              className="button primary"
              disabled={busy}
              onClick={() => void save()}
            >
              保存批注
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
