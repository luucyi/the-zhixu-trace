import { useState } from "react";
import { Link, useParams, useNavigate } from "react-router-dom";
import {
  Folder,
  Plus,
  Pencil,
  Trash2,
  NotebookPen,
  Library,
} from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useWorkspace } from "../app/useWorkspace";
import { DocumentTable } from "../components/DocumentTable";
import { Modal, EmptyState } from "../components/ui";

import type { Collection } from "../api/contracts";

const schema = z.object({
  name: z.string().trim().min(1, "请输入专题名称").max(40, "名称最多 40 字"),
  description: z.string().max(160, "描述最多 160 字"),
  color: z.string(),
});
type Fields = z.infer<typeof schema>;
function CollectionForm({
  collection,
  close,
}: {
  collection?: Collection;
  close: () => void;
}) {
  const { api, path, write, notify } = useWorkspace();
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<Fields>({
    resolver: zodResolver(schema),
    defaultValues: collection ?? {
      name: "",
      description: "",
      color: "#a8d5bc",
    },
  });
  return (
    <Modal title={collection ? "编辑专题" : "创建一个新专题"} onClose={close}>
      <form
        onSubmit={handleSubmit(async (fields) => {
          try {
            await write(() =>
              collection
                ? api.json("/collections/" + collection.id, "PATCH", fields)
                : api.json(path + "/collections", "POST", fields),
            );
            notify("专题已保存");
            close();
          } catch {
            /* provider reports */
          }
        })}
      >
        <label className="field">
          专题名称
          <input {...register("name")} placeholder="例如：认知科学" autoFocus />
          {errors.name && (
            <span className="field-error">{errors.name.message}</span>
          )}
        </label>
        <label className="field">
          一句话描述
          <textarea
            {...register("description")}
            placeholder="这个专题关注什么？"
            rows={3}
          />
          {errors.description && (
            <span className="field-error">{errors.description.message}</span>
          )}
        </label>
        <label className="field">
          标识颜色
          <select {...register("color")}>
            <option value="#a8d5bc">松绿色</option>
            <option value="#bab0db">雾紫色</option>
            <option value="#d3bb90">砂金色</option>
            <option value="#94b7d8">雾蓝色</option>
          </select>
        </label>
        <div className="modal-actions">
          <button className="button" type="button" onClick={close}>
            取消
          </button>
          <button className="button primary" disabled={isSubmitting}>
            保存专题
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function Topics() {
  const { data, base, api, write, canWrite, openUpload, notify } =
    useWorkspace();
  const { topicId } = useParams();
  const navigate = useNavigate();
  const [form, setForm] = useState<Collection | "new" | null>(null);
  const [deleting, setDeleting] = useState(false);
  const collection = data.collections.find((c) => c.id === topicId);
  if (topicId && !collection)
    return (
      <div className="page">
        <EmptyState
          title="专题不存在"
          description="可能已被删除，你的资料仍保存在资料库中。"
          action={
            <Link className="button" to={base + "/topics"}>
              所有专题
            </Link>
          }
        />
      </div>
    );
  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">LEARNING COLLECTIONS</div>
          <h1>{collection?.name ?? "课程与专题"}</h1>
          <p>
            {collection?.description ?? "围绕一个问题，把资料和想法连接起来。"}
          </p>
        </div>
        <div className="heading-actions">
          {collection ? (
            <>
              <button
                className="icon-button"
                aria-label="删除专题"
                disabled={!canWrite}
                onClick={() => setDeleting(true)}
              >
                <Trash2 size={18} />
              </button>
              <button
                className="button"
                disabled={!canWrite}
                onClick={() => setForm(collection)}
              >
                <Pencil size={16} />
                编辑专题
              </button>
              <button
                className="button primary"
                disabled={!canWrite}
                onClick={openUpload}
              >
                <Plus size={16} />
                添加资料
              </button>
            </>
          ) : (
            <button
              className="button primary"
              disabled={!canWrite}
              onClick={() => setForm("new")}
            >
              <Plus size={17} />
              新建专题
            </button>
          )}
        </div>
      </div>
      {collection ? (
        <>
          <div className="section-heading">
            <h2>
              专题资料
              <span className="inline-count">
                {
                  data.documents.filter(
                    (d) =>
                      d.collection_ids.includes(collection.id) && !d.archived,
                  ).length
                }
              </span>
            </h2>
            <Link
              className="text-link"
              to={`${base}/search?collection=${collection.id}`}
            >
              在此专题内检索
            </Link>
          </div>
          <DocumentTable
            documents={data.documents.filter(
              (d) => d.collection_ids.includes(collection.id) && !d.archived,
            )}
          />
          <section className="section">
            <div className="section-heading">
              <h2>相关想法</h2>
              <Link
                className="text-link"
                to={`${base}/notes?collection=${collection.id}`}
              >
                查看笔记
              </Link>
            </div>
            <div className="note-grid">
              {data.notes
                .filter((n) => n.collection_id === collection.id)
                .map((n) => (
                  <Link
                    key={n.id}
                    className="note-card"
                    to={`${base}/notes/${n.id}`}
                  >
                    <span className="badge">{n.kind}</span>
                    <h3>{n.title}</h3>
                    <p>{n.body.slice(0, 120)}</p>
                  </Link>
                ))}
            </div>
            {!data.notes.some((n) => n.collection_id === collection.id) && (
              <p className="muted">还没有相关想法。阅读时可以随时记录。</p>
            )}
          </section>
        </>
      ) : (
        <div className="topic-grid all-topics">
          {data.collections.map((c) => (
            <Link
              className="topic-card"
              key={c.id}
              to={`${base}/topics/${c.id}`}
              style={{ "--topic-color": c.color } as React.CSSProperties}
            >
              <span className="topic-symbol">
                <Folder size={22} />
              </span>
              <h3>{c.name}</h3>
              <p>{c.description || "为这个专题留下资料和思考。"}</p>
              <div className="topic-card-footer">
                <span>
                  <Library size={14} />
                  {
                    data.documents.filter(
                      (d) => d.collection_ids.includes(c.id) && !d.archived,
                    ).length
                  }{" "}
                  份资料
                </span>
                <span>
                  <NotebookPen size={14} />
                  {
                    data.notes.filter((n) => n.collection_id === c.id).length
                  }{" "}
                  条笔记
                </span>
              </div>
            </Link>
          ))}
          <button
            className="topic-card add-topic"
            disabled={!canWrite}
            onClick={() => setForm("new")}
          >
            <Plus size={26} />
            <strong>开始一个新专题</strong>
            <span>为好奇心留一个位置</span>
          </button>
        </div>
      )}
      {form && (
        <CollectionForm
          collection={form === "new" ? undefined : form}
          close={() => setForm(null)}
        />
      )}
      {deleting && collection && (
        <Modal title="删除专题？" onClose={() => setDeleting(false)}>
          <p className="muted">
            专题会被删除，现有资料和笔记会解除与该专题的关联。
          </p>
          <div className="modal-actions">
            <button className="button" onClick={() => setDeleting(false)}>
              取消
            </button>
            <button
              className="button danger-button"
              onClick={async () => {
                try {
                  await write(() =>
                    api.json("/collections/" + collection.id, "DELETE"),
                  );
                  setDeleting(false);
                  navigate(base + "/topics");
                  notify("专题已删除，资料和笔记已保留");
                } catch {
                  /* provider reports */
                }
              }}
            >
              删除专题
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
