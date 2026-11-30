import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  Star,
  Archive,
  Trash2,
  MoreHorizontal,
  Pencil,
  BookOpen,
  RotateCw,
} from "lucide-react";
import { useWorkspace } from "../app/useWorkspace";
import { ApiError, id } from "../api/http";
import type { DocumentRow, Tag } from "../api/contracts";
import { FileIcon, StatusBadge, formatDate, Modal, EmptyState } from "./ui";

function DocumentForm({ doc, close }: { doc: DocumentRow; close: () => void }) {
  const { api, path, data, write, notify } = useWorkspace();
  const [title, setTitle] = useState(doc.title),
    [documentDate, setDocumentDate] = useState(doc.document_date ?? ""),
    [author, setAuthor] = useState(doc.author);
  const [collections, setCollections] = useState(doc.collection_ids);
  const [tagNames, setTagNames] = useState(
    data.tags
      .filter((t) => doc.tag_ids.includes(t.id))
      .map((t) => t.name)
      .join("，"),
  );
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await write(async () => {
        const ids: string[] = [];
        for (const name of new Set(
          tagNames
            .split(/[,，]/)
            .map((t) => t.trim())
            .filter(Boolean),
        )) {
          let tag = data.tags.find((t) => t.name === name);
          if (!tag) {
            try {
              tag = await api.json<Tag>(path + "/tags", "POST", { name });
            } catch (error) {
              if (!(error instanceof ApiError && error.status === 409))
                throw error;
              tag = (await api.list<Tag>(path + "/tags")).find(
                (t) => t.name === name,
              );
              if (!tag) throw error;
            }
          }
          ids.push(tag.id);
        }
        await api.json("/documents/" + id(doc.id), "PATCH", {
          ...(title.trim() !== doc.title && {title: title.trim()}),
          ...(author !== doc.author && {author}),
          ...(documentDate !== (doc.document_date ?? "") && {document_date: documentDate || null}),
          collection_ids: collections,
          tag_ids: ids,
        });
      });
      notify("资料信息已保存");
      close();
    } catch {
      /* write reports the error */
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="编辑资料信息"
      onClose={() => {
        if (!busy) close();
      }}
    >
      <form onSubmit={submit}>
        <label className="field">
          资料标题
          <input
            required
            maxLength={240}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="field">
          作者
          <input
            maxLength={240}
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
          />
        </label>
        <label className="field">文件日期
          <input type="date" value={documentDate} onChange={e => setDocumentDate(e.target.value)} />
        </label>
        {data.collections.length > 0 && (
          <fieldset className="field">
            <legend>所属专题</legend>
            {data.collections.map((c) => (
              <label key={c.id}>
                <input
                  type="checkbox"
                  checked={collections.includes(c.id)}
                  onChange={(e) =>
                    setCollections(
                      e.target.checked
                        ? [...collections, c.id]
                        : collections.filter((k) => k !== c.id),
                    )
                  }
                />{" "}
                {c.name}
              </label>
            ))}
          </fieldset>
        )}
        <label className="field">
          标签（用逗号分隔）
          <input
            value={tagNames}
            onChange={(e) => setTagNames(e.target.value)}
          />
        </label>
        <div className="modal-actions">
          <button className="button primary" disabled={busy || !title.trim()}>
            保存修改
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function DocumentTable({ documents }: { documents: DocumentRow[] }) {
  const { data, api, base, write, notify, canWrite } = useWorkspace();
  const [menu, setMenu] = useState<string | null>(null);
  const [editing, setEditing] = useState<DocumentRow | null>(null),
    [deleting, setDeleting] = useState<DocumentRow | null>(null),
    [busy, setBusy] = useState(false);
  function patch(
    doc: DocumentRow,
    changes: { favorite?: boolean; archived?: boolean },
  ) {
    setMenu(null);
    void write(() =>
      api.json("/documents/" + id(doc.id), "PATCH", changes),
    ).catch(() => {});
  }
  function reprocess(doc: DocumentRow) {
    setMenu(null);
    void write(() =>
      api.json(
        "/document-versions/" + id(doc.current_version_id) + "/reprocess",
        "POST",
        undefined,
        undefined,
        crypto.randomUUID(),
      ),
    ).catch(() => {});
  }
  if (!documents.length)
    return (
      <EmptyState
        title="这里还没有资料"
        description="添加一份资料，或调整筛选条件。"
      />
    );
  return (
    <>
      <div className="table-scroll">
        <table className="document-table">
          <thead>
            <tr>
              <th>资料名称</th>
              <th>所属专题</th>
              <th>状态</th>
              <th>添加日期</th>
              <th>
                <span className="sr-only">操作</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {documents.map((doc) => {
              const url =
                base +
                "/documents/" +
                id(doc.id) +
                "?versionId=" +
                id(doc.current_version_id);
              const groups = data.collections.filter((c) =>
                doc.collection_ids.includes(c.id),
              );
              return (
                <tr key={doc.id}>
                  <td>
                    <Link className="document-name" to={url}>
                      <FileIcon type={doc.file_type} />
                      <span>
                        <strong>{doc.title}</strong>
                        <small>
                          {doc.file_type}
                          <span>·</span>
                          {doc.author || "我的资料"}
                          {doc.archived && " · 已归档"}
                        </small>
                      </span>
                    </Link>
                  </td>
                  <td>
                    <span className="collection-label">
                      <i
                        style={{ background: groups[0]?.color ?? "#697471" }}
                      />
                      {groups.map((c) => c.name).join("、") || "未分类"}
                    </span>
                  </td>
                  <td>
                    <StatusBadge status={doc.status} />
                  </td>
                  <td className="date-cell">{formatDate(doc.created_at)}</td>
                  <td>
                    {canWrite && (
                      <div className="row-actions">
                        <button
                          className={
                            "icon-button star-button " +
                            (doc.favorite ? "is-starred" : "")
                          }
                          aria-label={
                            (doc.favorite ? "取消星标 " : "星标 ") + doc.title
                          }
                          onClick={() =>
                            patch(doc, { favorite: !doc.favorite })
                          }
                        >
                          <Star
                            size={16}
                            fill={doc.favorite ? "currentColor" : "none"}
                          />
                        </button>
                        <div className="menu-anchor">
                          <button
                            className="icon-button"
                            aria-label={"更多操作 " + doc.title}
                            aria-expanded={menu === doc.id}
                            onClick={() =>
                              setMenu(menu === doc.id ? null : doc.id)
                            }
                          >
                            <MoreHorizontal size={19} />
                          </button>
                          {menu === doc.id && (
                            <>
                              <button
                                className="menu-backdrop"
                                aria-label="关闭操作菜单"
                                onClick={() => setMenu(null)}
                              />
                              <div className="dropdown">
                                <Link to={url}>
                                  <BookOpen size={15} />
                                  打开资料
                                </Link>
                                <button
                                  onClick={() => {
                                    setEditing(doc);
                                    setMenu(null);
                                  }}
                                >
                                  <Pencil size={15} />
                                  编辑信息
                                </button>
                                <button
                                  onClick={() =>
                                    patch(doc, { archived: !doc.archived })
                                  }
                                >
                                  <Archive size={15} />
                                  {doc.archived ? "取消归档" : "归档资料"}
                                </button>
                                {(doc.status === "failed" ||
                                  doc.status === "cancelled") && (
                                  <button onClick={() => void reprocess(doc)}>
                                    <RotateCw size={15} />
                                    重新解析
                                  </button>
                                )}
                                <button
                                  className="danger"
                                  onClick={() => {
                                    setDeleting(doc);
                                    setMenu(null);
                                  }}
                                >
                                  <Trash2 size={15} />
                                  删除资料
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {editing && <DocumentForm doc={editing} close={() => setEditing(null)} />}
      {deleting && (
        <Modal
          title="删除这份资料？"
          onClose={() => {
            if (!busy) setDeleting(null);
          }}
        >
          <p className="muted">
            删除“{deleting.title}”后，相关笔记会保留，引用会标为来源已删除。
          </p>
          <div className="modal-actions">
            <button
              className="button"
              disabled={busy}
              onClick={() => setDeleting(null)}
            >
              取消
            </button>
            <button
              className="button danger-button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await write(() =>
                    api.json("/documents/" + id(deleting.id), "DELETE"),
                  );
                  setDeleting(null);
                  notify("资料已删除");
                } catch {
                  /* reported */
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
    </>
  );
}
