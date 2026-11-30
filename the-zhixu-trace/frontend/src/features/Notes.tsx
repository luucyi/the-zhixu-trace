import { useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import {
  Plus,
  Search,
  Link2,
  NotebookPen,
  Download,
  Trash2,
  Eye,
  Check,
  X,
} from "lucide-react";
import { useWorkspace } from "../app/useWorkspace";
import { useNoteDraft } from "../app/useNoteDraft";
import { ApiError, apiUrl, downloadBlob, errorText, id } from "../api/http";
import type { Blocks, NoteDetail, NoteKind } from "../api/contracts";
import { EmptyState, Modal, formatDate } from "../components/ui";
import { Evidence, position } from "./Evidence";
const kinds: NoteKind[] = ["想法", "疑问", "假设", "待验证观点", "总结", "批注"];
export function Notes() {
  const { noteId } = useParams();
  return noteId ? <NotePage key={noteId} noteId={noteId} /> : <List />;
}
function List() {
  const { api, path, base, data, canWrite, write } = useWorkspace(),
    navigate = useNavigate();
  const [params, setParams] = useSearchParams(),
    [creating, setCreating] = useState(false);
  const query = params.get("q") ?? "",
    collection = params.get("collection") ?? "",
    kind = params.get("kind") ?? "";
  function filter(k: string, v: string) {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  }
  async function create() {
    if (creating) return;
    setCreating(true);
    try {
      const n = await write(() =>
        api.json<NoteDetail>(path + "/notes", "POST", {
          title: "未命名的想法",
          collection_id: collection || null,
        }),
      );
      navigate(base + "/notes/" + id(n.id));
    } catch {
      /* reported */
    } finally {
      setCreating(false);
    }
  }
  const rows = data.notes
    .filter(
      (n) =>
        (!kind || n.kind === kind) &&
        (!collection || n.collection_id === collection) &&
        (n.title + " " + n.body).toLowerCase().includes(query.toLowerCase()),
    )
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">THINK IN YOUR OWN WORDS</div>
          <h1>
            想法与笔记<span className="title-count">{data.notes.length}</span>
          </h1>
          <p>把自己的理解和支持它的原文放在一起。</p>
        </div>
        <button
          className="button primary"
          disabled={!canWrite || creating}
          onClick={() => void create()}
        >
          <Plus size={17} />
          新建笔记
        </button>
      </div>
      <div className="toolbar">
        <div className="input-with-icon">
          <Search size={17} />
          <input
            aria-label="搜索笔记"
            placeholder="搜索想法与内容…"
            value={query}
            onChange={(e) => filter("q", e.target.value)}
          />
        </div>
        <select
          aria-label="笔记所属专题"
          value={collection}
          onChange={(e) => filter("collection", e.target.value)}
        >
          <option value="">全部专题</option>
          {data.collections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div className="tabs">
        {["", ...kinds].map((k) => (
          <button
            key={k}
            className={kind === k ? "active" : ""}
            onClick={() => filter("kind", k)}
          >
            {k || "全部笔记"}
          </button>
        ))}
      </div>
      {rows.length ? (
        <div className="note-grid">
          {rows.map((n) => (
            <Link
              key={n.id}
              className="note-card"
              to={base + "/notes/" + id(n.id)}
            >
              <div className="note-card-top">
                <span className="badge">{n.kind}</span>
                <span>{formatDate(n.updated_at)}</span>
              </div>
              <h3>{n.title}</h3>
              <p>{n.body.slice(0, 140) || "打开笔记继续记录。"}</p>
              <div className="note-card-footer">
                <span>
                  {data.collections.find((c) => n.collection_id === c.id)
                    ?.name ?? "未分类"}
                </span>
                <span>
                  <Link2 size={13} /> {n.citation_count} 个出处
                </span>
              </div>
            </Link>
          ))}
        </div>
      ) : (
        <EmptyState
          title="这里还没有匹配的笔记"
          description="新建笔记，或从检索结果保存引用。"
        />
      )}
    </div>
  );
}
function NotePage({ noteId }: { noteId: string }) {
  const { api, key, base, space } = useWorkspace();
  const note = useQuery({
    queryKey: [...key, "note", noteId],
    queryFn: async ({ signal }) => {
      const n = await api.json<NoteDetail>(
        "/notes/" + id(noteId),
        "GET",
        undefined,
        signal,
      );
      if (n.workspace_id !== space.id)
        throw new Error("此笔记不属于当前空间。");
      return n;
    },
    refetchOnWindowFocus: "always",
    retry: false,
  });
  const unavailable =
    note.error instanceof ApiError &&
    [401, 403, 404, 410].includes(note.error.status);
  if (note.isError && (!note.data || unavailable))
    return (
      <div className="page">
        <EmptyState
          title="无法打开笔记"
          description={errorText(note.error)}
          action={
            <Link className="button" to={base + "/notes"}>
              返回笔记
            </Link>
          }
        />
      </div>
    );
  return note.data ? (
    <>
      {note.isError && (
        <p className="info-callout" role="status">
          暂时无法刷新笔记，当前草稿仍可编辑或下载。
        </p>
      )}
      <Editor note={note.data} />
    </>
  ) : (
    <div className="page" role="status">
      正在读取笔记和引用…
    </div>
  );
}
function AddSource({ noteId, close }: { noteId: string; close: () => void }) {
  const { data, key, api, write } = useWorkspace();
  const docs = data.documents.filter(
    (d) => d.published_extraction_id && d.published_version_id && !d.archived,
  );
  const [docId, setDocId] = useState(docs[0]?.id ?? ""),
    [page, setPage] = useState(1),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const doc = docs.find((d) => d.id === docId);
  const q = useQuery({
    queryKey: [...key, "link-block", docId, doc?.published_extraction_id, page],
    enabled: !!doc && Number.isSafeInteger(page) && page >= 1,
    queryFn: ({ signal }) =>
      api.json<Blocks>(
        "/document-versions/" +
          id(doc!.published_version_id!) +
          "/blocks?extraction_id=" +
          id(doc!.published_extraction_id!) +
          "&after=" +
          (page - 2) +
          "&limit=1",
        "GET",
        undefined,
        signal,
      ),
  });
  const block = q.data?.items[0],
    chars = Array.from(block?.body ?? "").slice(0, 10000),
    quote = chars.join("");
  async function attach() {
    if (!block || !quote.trim()) return;
    setBusy(true);
    try {
      await write(() =>
        api.json("/notes/" + id(noteId) + "/links", "POST", {
          anchor: {
            block_id: block.id,
            start_offset: 0,
            end_offset: chars.length,
            quote,
          },
        }),
      );
      close();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="关联资料原文"
      onClose={() => {
        if (!busy) close();
      }}
    >
      <label className="field">
        资料
        <select
          value={docId}
          onChange={(e) => {
            setDocId(e.target.value);
            setPage(1);
          }}
        >
          {docs.map((d) => (
            <option key={d.id} value={d.id}>
              {d.title}
            </option>
          ))}
        </select>
      </label>
      {doc ? (
        <>
          <label className="field">
            {block
              ? block.page_index === null
                ? "段落序号"
                : "页码"
              : "页或段落序号"}
            <input
              type="number"
              min={1}
              max={q.data?.total}
              value={page || ""}
              onChange={(e) => setPage(Number(e.target.value))}
            />
          </label>
          <blockquote className="annotation-quote">
            {quote || "当前位置没有可引用的原文。"}
          </blockquote>
        </>
      ) : (
        <p className="muted">请先上传资料并等待索引完成。</p>
      )}
      {(error || q.isError) && (
        <p role="alert">{error || errorText(q.error)}</p>
      )}
      <div className="modal-actions">
        <button
          className="button primary"
          disabled={busy || !quote.trim()}
          onClick={() => void attach()}
        >
          关联这段原文
        </button>
      </div>
    </Modal>
  );
}
function Editor({ note }: { note: NoteDetail }) {
  const { data, api, base, write, canWrite } = useWorkspace(),
    navigate = useNavigate();
  const {
    draft,
    change,
    status,
    error,
    blocker,
    conflict,
    resolveConflict,
    saveNow,
    prepareDelete,
    cancelDelete,
  } = useNoteDraft(note);
  const [preview, setPreview] = useState(false),
    [tagInput, setTagInput] = useState(""),
    [link, setLink] = useState(false),
    [deleting, setDeleting] = useState(false),
    [busy, setBusy] = useState(false),
    [citation, setCitation] = useState<string | null>(null);
  const download = () =>
    downloadBlob(
      new Blob(["# " + draft.title + "\n\n" + draft.body], {
        type: "text/markdown;charset=utf-8",
      }),
      (draft.title || "笔记") + ".md",
    );
  return (
    <div className="page editor-page">
      <div className="editor-toolbar">
        <Link className="text-link" to={base + "/notes"}>
          <NotebookPen size={16} />
          想法与笔记
        </Link>
        <div>
          <span
            className={"save-status " + (status === "error" ? "warning" : "")}
            role="status"
          >
            {status === "saved" && <Check size={14} />}
            {
              {
                saved: "已保存到服务器",
                pending: "等待保存…",
                saving: "保存中…",
                error: "保存失败，草稿仍在",
              }[status]
            }
          </span>
          {canWrite && (
            <button
              className="button small"
              disabled={status === "saving" || !!conflict}
              onClick={() => void saveNow()}
            >
              保存修改
            </button>
          )}
          <button className="button small" onClick={() => setPreview(!preview)}>
            <Eye size={15} />
            {preview ? "编辑" : "预览"}
          </button>
          <button
            className="icon-button"
            aria-label="下载 Markdown 草稿"
            onClick={download}
          >
            <Download size={17} />
          </button>
          {canWrite && (
            <button
              className="icon-button"
              aria-label="删除笔记"
              onClick={() => setDeleting(true)}
            >
              <Trash2 size={17} />
            </button>
          )}
        </div>
      </div>
      {conflict && (
        <section className="note-citations" aria-label="解决笔记冲突">
          <p role="alert">{error}</p>
          <h2>服务器版本 · 修订 {conflict.revision}</h2>
          <p>{conflict.title} · {conflict.kind} · {data.collections.find(c => c.id === conflict.collection_id)?.name ?? "未分类"}</p>
          <p style={{ whiteSpace: "pre-wrap" }}>{conflict.body}</p>
          <p>标签：{conflict.tags?.join("、") || "无"}</p>
          <p className="caption">下方编辑区保留着本地草稿，可以先合并需要的内容。</p>
          <div className="modal-actions">
            <button className="button" disabled={!canWrite} onClick={() => resolveConflict(false)}>使用服务器版本</button>
            <button className="button primary" disabled={!canWrite} onClick={() => resolveConflict(true)}>用当前草稿替换此版本</button>
          </div>
        </section>
      )}
      {error && !conflict && (
        <p role="alert" className="field-error">
          {error} 可以下载当前草稿，或重试保存。
        </p>
      )}
      <div className="editor-meta">
        <select
          aria-label="笔记类型"
          disabled={!canWrite}
          value={draft.kind}
          onChange={(e) => change({ kind: e.target.value as NoteKind })}
        >
          {kinds.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <select
          aria-label="笔记所属专题"
          disabled={!canWrite}
          value={draft.collection_id ?? ""}
          onChange={(e) => change({ collection_id: e.target.value || null })}
        >
          <option value="">未分类</option>
          {data.collections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <span>
          创建于 {formatDate(note.created_at)} · 修订 {note.revision}
        </span>
      </div>
      <input
        className="note-title-input"
        aria-label="笔记标题"
        value={draft.title}
        readOnly={!canWrite}
        maxLength={240}
        onChange={(e) => change({ title: e.target.value })}
        placeholder="给这个想法一个名字"
      />
      {preview ? (
        <article className="markdown note-preview">
          <ReactMarkdown skipHtml>
            {draft.body || "*这里还没有内容。*"}
          </ReactMarkdown>
        </article>
      ) : (
        <textarea
          className="note-body-input"
          aria-label="笔记正文"
          value={draft.body}
          readOnly={!canWrite}
          maxLength={100000}
          onChange={(e) => change({ body: e.target.value })}
          placeholder="从一个想法开始记录…支持 Markdown。"
        />
      )}
      <section className="note-citations">
        <h2>标签</h2>
        {(draft.tags ?? []).map(tag => <span className="badge" key={tag}>{tag} {canWrite &&
          <button aria-label={"移除标签 " + tag} onClick={() => change({ tags: draft.tags?.filter(t => t !== tag) })}>×</button>}</span>)}
        {canWrite && <form className="search-controls" onSubmit={e => {
          e.preventDefault();
          const tag = tagInput.trim();
          if (tag) change({ tags: [...new Set([...(draft.tags ?? []), tag])] });
          setTagInput("");
        }}>
          <input aria-label="新标签" value={tagInput} maxLength={240} onChange={e => setTagInput(e.target.value)} />
          <button className="button" disabled={!tagInput.trim() || (draft.tags?.length ?? 0) >= 50}>添加标签</button>
        </form>}
        <h2>附件</h2>
        {(note.attachments ?? []).map(a => {
          const url = "/notes/" + id(note.id) + "/attachments/" + id(a.id);
          return <div className="search-controls" key={a.id}>
            <a className="text-link" href={apiUrl(url)} download>{a.filename}</a>
            {canWrite && <button className="button small" onClick={() => void write(() => api.json(url, "DELETE")).catch(() => {})}>移除附件</button>}
          </div>;
        })}
        {canWrite && <label className="field">添加附件（每个最多 8 MiB）
          <input type="file" onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            const form = new FormData();
            form.append("file", file);
            void write(() => api.json("/notes/" + id(note.id) + "/attachments", "POST", form)).catch(() => {});
          }} />
        </label>}
      </section>
      <section className="note-citations">
        <div className="section-heading">
          <h2>
            <Link2 size={17} />
            关联出处 <span className="inline-count">{note.citation_count}</span>
          </h2>
          {canWrite && (
            <button className="text-link" onClick={() => setLink(true)}>
              <Plus size={15} />
              关联资料
            </button>
          )}
        </div>
        {!note.links.length && (
          <p className="muted">为这条笔记添加一段原文。</p>
        )}
        {note.links.map((l, i) => (
          <div className="note-citation" key={l.id}>
            <span className="citation-chip">{i + 1}</span>
            <div>
              {l.citation ? (
                l.citation.availability === "available" ? (
                  <>
                    <strong>{l.citation.title}</strong>{" "}
                    <small>
                      {l.citation.locator &&
                        position(
                          l.citation.locator.ordinal,
                          l.citation.locator.page_index,
                        )}
                    </small>
                    <p>{l.citation.quote}</p>
                    <button
                      className="text-link"
                      onClick={() => setCitation(l.citation!.id)}
                    >
                      查看引用
                    </button>
                  </>
                ) : (
                  <strong className="warning">资料已删除，引用已失效。</strong>
                )
              ) : l.target_note_id ? (
                <Link to={base + "/notes/" + id(l.target_note_id)}>
                  打开关联笔记
                </Link>
              ) : null}
            </div>
            {canWrite && (
              <button
                className="icon-button"
                aria-label="解除关联"
                onClick={() =>
                  void write(() =>
                    api.json("/note-links/" + id(l.id), "DELETE"),
                  ).catch(() => {})
                }
              >
                <X size={15} />
              </button>
            )}
          </div>
        ))}
      </section>
      {citation && (
        <Evidence
          target={{ citationId: citation }}
          close={() => setCitation(null)}
          allowSave={false}
        />
      )}
      {link && <AddSource noteId={note.id} close={() => setLink(false)} />}
      {deleting && (
        <Modal
          title="删除笔记？"
          onClose={() => {
            if (!busy) setDeleting(false);
          }}
        >
          <p>笔记及其关联会被移除。</p>
          <div className="modal-actions">
            <button
              className="button"
              disabled={busy}
              onClick={() => setDeleting(false)}
            >
              取消
            </button>
            <button
              className="button danger-button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await prepareDelete();
                try {
                  await write(() =>
                    api.json("/notes/" + id(note.id), "DELETE"),
                  );
                  navigate(base + "/notes", { replace: true });
                } catch {
                  cancelDelete();
                } finally {
                  setBusy(false);
                }
              }}
            >
              确认删除
            </button>
          </div>
        </Modal>
      )}
      {blocker.state === "blocked" && status === "error" && (
        <Modal title="草稿尚未保存" onClose={() => blocker.reset()}>
          <p>{error}</p>
          <div className="modal-actions">
            <button className="button" onClick={download}>
              下载草稿
            </button>
            <button className="button" onClick={() => blocker.proceed()}>
              放弃修改并离开
            </button>
            <button className="button primary" onClick={() => blocker.reset()}>
              继续编辑
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
