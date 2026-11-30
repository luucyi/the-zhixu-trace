import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { X, BookOpen, Quote } from "lucide-react";
import { useWorkspace } from "../app/useWorkspace";
import { id, errorText } from "../api/http";
import type {
  Citation,
  DocumentHit,
  Source,
  LinkRow,
  NoteDetail,
} from "../api/contracts";
import { citationUrl, hitUrl } from "../lib/locator";
import { Drawer } from "../components/ui";

export type EvidenceTarget = { hit: DocumentHit } | { citationId: string };
export function Passage({
  text,
  start,
  end,
}: {
  text: string;
  start: number;
  end: number;
}) {
  const chars = Array.from(text);
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end <= start ||
    end > chars.length
  )
    return <>{text}</>;
  return (
    <>
      {chars.slice(0, start).join("")}
      <mark>{chars.slice(start, end).join("")}</mark>
      {chars.slice(end).join("")}
    </>
  );
}
export function position(ordinal: number, page: number | null) {
  return page === null ? `第 ${ordinal + 1} 段` : `第 ${page + 1} 页`;
}
export function Evidence({
  target,
  close,
  allowSave = true,
}: {
  target: EvidenceTarget;
  close: () => void;
  allowSave?: boolean;
}) {
  const { api, path, base, key, space, write, canWrite } = useWorkspace();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false),
    [title, setTitle] = useState(""),
    [body, setBody] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lookup = useQuery({
    queryKey: [...key, "evidence", target],
    refetchOnMount: "always",
    retry: false,
    queryFn: async ({ signal }) => {
      if ("hit" in target) {
        const h = target.hit;
        const source = await api.json<Source>(
          "/source-blocks/" + id(h.block_id),
          "GET",
          undefined,
          signal,
        );
        if (
          source.workspace_id !== space.id ||
          source.document_id !== h.document_id ||
          source.version_id !== h.version_id ||
          source.extraction_id !== h.extraction_id ||
          source.block_id !== h.block_id
        )
          throw new Error("引用位置与原文不一致。");
        const chars = Array.from(source.body);
        if (chars.slice(h.start_offset, h.end_offset).join("") !== h.text)
          throw new Error("检索片段与原文不一致，请重新检索。");
        const from = Math.max(0, h.start_offset - 180);
        return {
          title: source.title,
          text: chars.slice(from, h.end_offset + 180).join(""),
          start: h.start_offset - from,
          end: h.end_offset - from,
          version: h.version_id,
          where: position(source.ordinal, source.page_index),
          url: hitUrl(base, h),
        };
      }
      const c = await api.json<Citation>(
        "/citations/" + id(target.citationId),
        "GET",
        undefined,
        signal,
      );
      if (c.workspace_id !== space.id) throw new Error("引用不属于当前空间。");
      if (
        c.availability !== "available" ||
        !c.locator ||
        !c.context ||
        c.context_start_offset === null
      )
        return null;
      return {
        title: c.title ?? "资料",
        text: c.context,
        start: c.start_offset - c.context_start_offset,
        end: c.end_offset - c.context_start_offset,
        version: c.version_id,
        where: position(c.locator.ordinal, c.locator.page_index),
        url: citationUrl(base, c),
      };
    },
  });
  const ev = lookup.data;
  async function save() {
    if (!ev || busy) return;
    setBusy(true);
    setError("");
    try {
      const noteId = await write(async () => {
        if ("hit" in target) {
          const h = target.hit;
          const link = await api.json<LinkRow>(
            "/documents/" + id(h.document_id) + "/annotations",
            "POST",
            {
              title: title.trim(),
              body,
              anchor: {
                block_id: h.block_id,
                start_offset: h.start_offset,
                end_offset: h.end_offset,
                quote: h.text,
              },
            },
          );
          return link.note_id;
        }
        const note = await api.json<NoteDetail>(path + "/notes", "POST", {
          title: title.trim(),
          body,
          kind: "批注",
          citation_ids: [target.citationId],
        });
        return note.id;
      });
      close();
      navigate(base + "/notes/" + id(noteId));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Drawer
      onClose={() => {
        if (!busy) close();
      }}
    >
      <div className="drawer-heading">
        <div>
          <div className="eyebrow">SOURCE EVIDENCE</div>
          <h2 id="evidence-title">引用与原文</h2>
        </div>
        <button
          className="icon-button"
          aria-label="关闭引用"
          disabled={busy}
          onClick={close}
        >
          <X size={20} />
        </button>
      </div>
      {lookup.isPending || lookup.isRefetching ? (
        <p role="status">正在核对原文…</p>
      ) : lookup.isError ? (
        <p role="alert">{errorText(lookup.error)}</p>
      ) : !ev ? (
        <p role="status">来源已删除，此引用已失效。</p>
      ) : (
        <>
          <div className="evidence-meta">
            <span className="badge">{ev.where}</span>
            <h3>{ev.title}</h3>
            <small className="caption">版本 {ev.version.slice(0, 8)}</small>
          </div>
          <div className="evidence-text">
            <Passage text={ev.text} start={ev.start} end={ev.end} />
          </div>
          <div className="heading-actions">
            {ev.url && (
              <Link className="button" onClick={close} to={ev.url}>
                <BookOpen size={16} />
                定位到原文
              </Link>
            )}
            {allowSave && canWrite && !editing && (
              <button
                className="button primary"
                onClick={() => {
                  setEditing(true);
                  setTitle((ev.title + " · 阅读笔记").slice(0, 240));
                }}
              >
                <Quote size={16} />
                保存到笔记
              </button>
            )}
          </div>
          {editing && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <label className="field">
                笔记标题
                <input
                  autoFocus
                  required
                  maxLength={240}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label className="field">
                我的想法
                <textarea
                  rows={4}
                  maxLength={100000}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </label>
              {error && <p role="alert">{error}</p>}
              <button
                className="button primary"
                disabled={busy || !title.trim()}
              >
                {busy ? "正在保存…" : "保存笔记"}
              </button>
            </form>
          )}
        </>
      )}
    </Drawer>
  );
}
