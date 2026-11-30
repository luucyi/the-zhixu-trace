import { useState } from "react";
import { useSearchParams, useLocation } from "react-router-dom";
import {
  Plus,
  Search,
  SlidersHorizontal,
  LayoutList,
  Star,
  Archive,
} from "lucide-react";
import { useWorkspace } from "../app/useWorkspace";
import { DocumentTable } from "../components/DocumentTable";

export function Library() {
  const { data, canWrite, openUpload } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const isFavorites = useLocation().pathname.endsWith("/favorites");
  const [filters, setFilters] = useState(false);
  const query = params.get("q") ?? "";
  const type = params.get("type") ?? "";
  const collection = params.get("collection") ?? "";
  const archived = params.get("archived") === "true";
  const change = (key: string, value: string) =>
    setParams(
      (current) => {
        value ? current.set(key, value) : current.delete(key);
        return current;
      },
      { replace: true },
    );
  const documents = data.documents
    .filter(
      (d) =>
        (isFavorites ? d.favorite && !d.archived : d.archived === archived) &&
        (!type || d.file_type === type) &&
        (!collection || d.collection_ids.includes(collection)) &&
        `${d.title} ${d.author} ${data.tags
          .filter((t) => d.tag_ids.includes(t.id))
          .map((t) => t.name)
          .join(" ")}`
          .toLocaleLowerCase()
          .includes(query.toLocaleLowerCase()),
    )
    .sort((a, b) =>
      params.get("sort") === "name"
        ? a.title.localeCompare(b.title, "zh-CN")
        : b.created_at.localeCompare(a.created_at),
    );
  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            {isFavorites ? "YOUR COLLECTION" : "KNOWLEDGE LIBRARY"}
          </div>
          <h1>
            {isFavorites ? "星标资料" : "资料库"}
            <span className="title-count">{documents.length}</span>
          </h1>
          <p>
            {isFavorites
              ? "把值得反复阅读的资料，留在手边。"
              : "课程、文献与阅读材料，在这里有序汇集。"}
          </p>
        </div>
        <button
          className="button primary"
          disabled={!canWrite}
          onClick={openUpload}
        >
          <Plus size={17} />
          添加资料
        </button>
      </div>
      {!isFavorites && (
        <div className="tabs">
          <button
            className={!archived ? "active" : ""}
            onClick={() => change("archived", "")}
          >
            <LayoutList size={16} />
            全部资料
            <span>{data.documents.filter((d) => !d.archived).length}</span>
          </button>
          <button
            className={archived ? "active" : ""}
            onClick={() => change("archived", "true")}
          >
            <Archive size={16} />
            已归档<span>{data.documents.filter((d) => d.archived).length}</span>
          </button>
        </div>
      )}
      <div className="toolbar">
        <div className="input-with-icon">
          <Search size={17} />
          <input
            aria-label="筛选资料"
            placeholder="搜索标题、作者或标签…"
            value={query}
            onChange={(e) => change("q", e.target.value)}
          />
        </div>
        <div className="toolbar-right">
          <select
            aria-label="排序方式"
            value={params.get("sort") ?? "recent"}
            onChange={(e) => change("sort", e.target.value)}
          >
            <option value="recent">最近添加</option>
            <option value="name">名称排序</option>
          </select>
          <button
            className={`button ${filters || type || collection ? "selected" : ""}`}
            aria-expanded={filters}
            onClick={() => setFilters((v) => !v)}
          >
            <SlidersHorizontal size={16} />
            筛选
          </button>
        </div>
      </div>
      {filters && (
        <div className="filter-bar">
          <label>
            文件类型
            <select
              value={type}
              onChange={(e) => change("type", e.target.value)}
            >
              <option value="">全部类型</option>
              {["PDF", "MD", "TXT"].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            所属专题
            <select
              value={collection}
              onChange={(e) => change("collection", e.target.value)}
            >
              <option value="">全部专题</option>
              {data.collections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <button
            className="text-link"
            onClick={() => setParams(archived ? { archived: "true" } : {})}
          >
            清除筛选
          </button>
        </div>
      )}
      <div className="table-meta">
        <span>
          {isFavorites && <Star size={13} />}共 {documents.length} 份资料
        </span>
      </div>
      <DocumentTable documents={documents} />
    </div>
  );
}
