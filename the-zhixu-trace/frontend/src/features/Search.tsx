import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Search, Quote, BookOpen, Sparkles } from "lucide-react";
import { useWorkspace } from "../app/useWorkspace";
import type {
  Answer,
  FileType,
  NoteDetail,
  Scope,
  SearchResult,
} from "../api/contracts";
import { errorText, id } from "../api/http";
import { FileIcon, EmptyState, Mark } from "../components/ui";
import { Evidence, position, type EvidenceTarget } from "./Evidence";
import { hitUrl } from "../lib/locator";

function Question({
  query,
  scope,
  message,
  submitted,
  open,
}: {
  query: string;
  scope: Scope;
  message: string | null;
  submitted: (id: string) => void;
  open: (e: EvidenceTarget) => void;
}) {
  const { api, path, key, base, space, canWrite, write } = useWorkspace(),
    navigate = useNavigate();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [stage, setStage] = useState("");
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const answer = useQuery({
    queryKey: [...key, "answer", message],
    enabled: !!message,
    retry: false,
    queryFn: async ({ signal }) => {
      const a = await api.json<Answer>(
        "/messages/" + id(message!),
        "GET",
        undefined,
        signal,
      );
      if (a.workspace_id !== space.id || a.question !== query)
        throw new Error("这个回答与当前问题不匹配。");
      return a;
    },
  });
  const pendingJob = answer.data && ["queued", "running"].includes(answer.data.job.status) ? answer.data.job.id : null;
  const refetch = answer.refetch;
  useEffect(() => {
    if (!pendingJob) return;
    const controller = new AbortController();
    const refresh = () => { if (!controller.signal.aborted) void refetch(); };
    void api.waitJob(pendingJob, setStage, controller.signal, refresh)
      .catch(e => { if (!controller.signal.aborted) setError(errorText(e)); })
      .finally(refresh);
    return () => controller.abort();
  }, [api, pendingJob, refetch]);
  async function ask() {
    setBusy(true);
    setError("");
    try {
      const r = await api.json<{ message_id: string }>(
        path + "/questions",
        "POST",
        { question: query, scope },
        undefined,
        crypto.randomUUID(),
      );
      if (active.current) submitted(r.message_id);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const a = answer.data;
  const citationIds = [
    ...new Set(
      a?.claims.flatMap((c) =>
        c.citations
          .filter((ref) => ref.availability === "available")
          .map((ref) => ref.id),
      ) ?? [],
    ),
  ];
  async function save() {
    setBusy(true);
    setError("");
    try {
      const note = await write(() =>
        api.json<NoteDetail>(path + "/notes", "POST", {
          title: query,
          body: "",
          kind: "总结",
          collection_id: scope.collection_id ?? null,
          citation_ids: citationIds,
        }),
      );
      if (active.current) navigate(base + "/notes/" + id(note.id));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="answer-card">
      <div className="answer-label">
        <Sparkles size={19} />
        <strong>基于资料提问</strong>
      </div>
      <h2>{query}</h2>
      {!message ? (
        <>
          <p className="muted">从所选范围查找原文，并列出每条结论的出处。</p>
          <button
            className="button primary"
            disabled={busy || !canWrite || !scope.include_documents}
            onClick={() => void ask()}
          >
            提交问题
          </button>
          {!scope.include_documents && <p>请将范围切换到包含资料的类型。</p>}
        </>
      ) : answer.isError ? (
        <p role="alert">{errorText(answer.error)}</p>
      ) : !a || ["queued", "running"].includes(a.job.status) ? (
        <p role="status">{stage === "checking_evidence" ? "正在校验引用…" : stage === "queued" ? "问题已排队…" : "正在查找资料…"}</p>
      ) : a.job.status !== "succeeded" ? (
        <p role="alert">
          问答任务未完成。
          <button
            className="text-link"
            disabled={busy || !canWrite}
            onClick={() => void ask()}
          >
            重试
          </button>
        </p>
      ) : (
        <>
          <span className="badge">
            {a.mode === "generated"
              ? "综合回答"
              : a.mode === "extractive"
                ? "原文摘录"
                : "证据不足"}
          </span>
          {a.notice && <p className="caption">{a.notice}</p>}
          {a.claims.map((claim, index) => (
            <div className="answer-claim" key={claim.id}>
              {claim.availability === "available" && (
                <span className="badge">
                  {claim.kind === "excerpt" ? "原文陈述" : "系统归纳"}
                </span>
              )}
              <p>
                {claim.availability === "source_deleted"
                  ? "该条依据的来源已删除。"
                  : claim.body}
              </p>
              {claim.citations.map((c, i) => (
                <button
                  className="text-link"
                  key={c.id}
                  onClick={() => open({ citationId: c.id })}
                >
                  <Quote size={15} /> 查看引用 {index + 1}.{i + 1}
                </button>
              ))}
            </div>
          ))}
          {citationIds.length > 0 && canWrite && (
            <button
              className="button"
              disabled={busy}
              onClick={() => void save()}
            >
              将出处保存为笔记
            </button>
          )}
        </>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
export function SearchPage() {
  const { api, key, path, data, base } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const query = (params.get("q") ?? "").trim(),
    collection = params.get("collection") ?? "",
    type = params.get("type") ?? "",
    answer = params.get("mode") === "answer";
  const [input, setInput] = useState(query);
  const [lastQuery, setLastQuery] = useState(query);
  if (query !== lastQuery) {
    setLastQuery(query);
    setInput(query);
  }
  const [evidence, setEvidence] = useState<EvidenceTarget | null>(null);
  function change(field: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(field, value);
    else next.delete(field);
    if (field !== "message") next.delete("message");
    setParams(next);
    setEvidence(null);
  }
  const author = params.get("author") ?? "";
  const from = params.get("from") ?? "", to = params.get("to") ?? "";
  function boundary(day: string, end: boolean) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
    const date = new Date(day + (end ? "T23:59:59.999" : "T00:00:00"));
    if (Number.isNaN(date.getTime())) return undefined;
    return end ? date.toISOString().replace(".999Z", ".999999Z") : date.toISOString();
  }
  const scope: Scope = {
    author: author.trim() || undefined,
    created_from: boundary(from, false),
    created_to: boundary(to, true),
    include_documents: type !== "NOTE",
    include_notes: type === "" || type === "NOTE",
    ...(collection ? { collection_id: collection } : {}),
    ...(["PDF", "TXT", "MD"].includes(type)
      ? { file_type: type as FileType }
      : {}),
  };
  const results = useInfiniteQuery({
    queryKey: [...key, "search", query, scope],
    initialPageParam: 0,
    enabled: !!query && !answer,
    queryFn: ({ pageParam, signal }) =>
      api.json<SearchResult>(
        path + "/search",
        "POST",
        { query, scope, cursor: pageParam, limit: 15 },
        signal,
      ),
    getNextPageParam: (r) => r.next_cursor ?? undefined,
  });
  const first = results.data?.pages[0],
    hits = results.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="page search-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">FOLLOW YOUR CURIOSITY</div>
          <h1>检索与问答</h1>
          <p>从片段回到原文，把有出处的发现写进笔记。</p>
        </div>
        {!answer && first && (
          <span className="badge">
            {first.mode === "hybrid" ? "混合检索" : "关键词检索"}
          </span>
        )}
      </div>
      <form
        className="search-form"
        onSubmit={(e) => {
          e.preventDefault();
          change("q", input.trim());
        }}
      >
        <Search size={21} />
        <input
          aria-label="检索关键词或问题"
          required
          maxLength={240}
          placeholder="输入关键词或问题…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button className="button primary">检索</button>
      </form>
      <div className="search-controls">
        <label>
          专题{" "}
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
        <label>
          类型{" "}
          <select value={type} onChange={(e) => change("type", e.target.value)}>
            <option value="">全部资料与笔记</option>
            {["PDF", "MD", "TXT", "NOTE"].map((t) => (
              <option key={t} value={t}>
                {t === "NOTE" ? "仅笔记" : t}
              </option>
            ))}
          </select>
        </label>
        <label>作者 <input value={author} maxLength={240} onChange={e => change("author", e.target.value)} /></label>
        <label>添加时间从 <input type="date" value={from} max={to || undefined} onChange={e => change("from", e.target.value)} /></label>
        <label>至 <input type="date" value={to} min={from || undefined} onChange={e => change("to", e.target.value)} /></label>
      </div>
      <div className="tabs">
        <button
          className={!answer ? "active" : ""}
          onClick={() => change("mode", "")}
        >
          <Search size={16} />
          检索结果
        </button>
        <button
          className={answer ? "active" : ""}
          onClick={() => change("mode", "answer")}
        >
          <Sparkles size={16} />
          基于资料提问
        </button>
      </div>
      {!query ? (
        <div className="search-welcome">
          <div className="welcome-emblem">
            <Search size={29} />
          </div>
          <h2>你想找回什么？</h2>
          <p>输入资料中的概念、标题，或笔记里的关键词。</p>
        </div>
      ) : answer ? (
        <Question
          key={query + JSON.stringify(scope)}
          query={query}
          scope={scope}
          message={params.get("message")}
          submitted={(v) => change("message", v)}
          open={setEvidence}
        />
      ) : (
        <div className="results-layout">
          <div className="results-main">
            {results.isPending ? (
              <p role="status">正在检索…</p>
            ) : results.isError ? (
              <p role="alert">
                {errorText(results.error)}{" "}
                <button
                  className="text-link"
                  onClick={() => void results.refetch()}
                >
                  重试
                </button>
              </p>
            ) : (
              <>
                <div className="results-summary">
                  已显示 <strong>{hits.length}</strong> 个结果
                </div>
                {hits.map((h) => (
                  <article className="search-result" key={h.kind + h.id}>
                    <div className="result-title">
                      <FileIcon
                        type={
                          h.kind === "note"
                            ? "NOTE"
                            : (data.documents.find(
                                (d) => d.id === h.document_id,
                              )?.file_type ?? "TXT")
                        }
                      />
                      <div>
                        <Link
                          to={
                            h.kind === "document"
                              ? hitUrl(base, h)
                              : base + "/notes/" + id(h.note_id)
                          }
                        >
                          <Mark text={h.title} query={query} />
                        </Link>
                        <span>
                          {h.kind === "document"
                            ? position(h.ordinal, h.page_index)
                            : "个人笔记"}
                        </span>
                      </div>
                    </div>
                    <p>
                      <Mark
                        text={Array.from(h.text).slice(0, 280).join("")}
                        query={query}
                      />
                    </p>
                    <div className="result-footer">
                      {h.kind === "document" ? (
                        <button
                          className="text-link"
                          onClick={() => setEvidence({ hit: h })}
                        >
                          <Quote size={15} />
                          查看引用
                        </button>
                      ) : (
                        <Link
                          className="text-link"
                          to={base + "/notes/" + id(h.note_id)}
                        >
                          打开笔记
                        </Link>
                      )}
                    </div>
                  </article>
                ))}
                {!hits.length && (
                  <EmptyState
                    title="当前范围内没有找到匹配内容"
                    description="可调整关键词或筛选范围，并确认资料已完成索引。"
                  />
                )}
                {results.hasNextPage && (
                  <button
                    className="button"
                    disabled={results.isFetchingNextPage}
                    onClick={() => void results.fetchNextPage()}
                  >
                    加载更多
                  </button>
                )}
              </>
            )}
          </div>
          <aside className="search-aside">
            <div className="aside-tip">
              <BookOpen size={20} />
              <h3>检索范围</h3>
              <p>
                {data.collections.find((c) => c.id === collection)?.name ??
                  "当前空间的所有专题"}
              </p>
              {first?.notice && <p className="caption">{first.notice}</p>}
            </div>
          </aside>
        </div>
      )}
      {evidence && (
        <Evidence target={evidence} close={() => setEvidence(null)} />
      )}
    </div>
  );
}
