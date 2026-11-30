import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Search,
  Library,
  NotebookPen,
  Link2,
  Plus,
  BookOpen,
  Sparkles,
  FolderOpen,
  Quote,
  CornerDownLeft,
} from "lucide-react";
import { useWorkspace } from "../app/useWorkspace";
import { DocumentTable } from "../components/DocumentTable";

export function Home() {
  const { data, base, canWrite, openUpload } = useWorkspace();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const docs = data.documents.filter((d) => !d.archived);
  const citations = data.notes.reduce(
    (sum, note) => sum + note.citation_count,
    0,
  );
  const recent = [...docs]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 5);
  const suggestions = ["注意力", "梯度下降", "如何阅读", "引用"];
  return (
    <div className="page home-page">
      <section className="home-intro">
        <div className="eyebrow">
          <span className="eyebrow-line" />
          YOUR KNOWLEDGE, CONNECTED
        </div>
        <div className="intro-heading">
          <div>
            <h1>
              让知识相遇，
              <br />
              <span>让思考有据。</span>
            </h1>
            <p>
              你好，{data.settings.name}。从一份资料、一个问题，开始今天的探索。
            </p>
          </div>
          <div className="knowledge-art" aria-hidden="true">
            <div className="art-orbit orbit-one" />
            <div className="art-orbit orbit-two" />
            <div className="art-node node-one">
              <BookOpen size={24} />
            </div>
            <div className="art-node node-two">
              <Quote size={20} />
            </div>
            <div className="art-node node-three">
              <NotebookPen size={21} />
            </div>
            <div className="art-center">
              <Link2 size={30} />
            </div>
            <span className="art-caption">CONNECT THE DOTS</span>
          </div>
        </div>
        <form
          className="hero-search"
          onSubmit={(e) => {
            e.preventDefault();
            navigate(`${base}/search?q=${encodeURIComponent(query)}`);
          }}
        >
          <Search size={23} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索资料、找回想法，或提出一个问题…"
            aria-label="在知识空间中搜索"
          />
          <button type="submit" aria-label="开始检索">
            <CornerDownLeft size={20} />
          </button>
        </form>
        <div className="search-suggestions">
          <span>从这里开始</span>
          {suggestions.map((s) => (
            <button
              key={s}
              onClick={() =>
                navigate(`${base}/search?q=${encodeURIComponent(s)}`)
              }
            >
              {s}
            </button>
          ))}
        </div>
      </section>
      <section className="stats-grid" aria-label="知识空间统计">
        {[
          {
            icon: Library,
            value: docs.length,
            label: "资料已收集",
            caption: "每一份输入，都有迹可循",
          },
          {
            icon: FolderOpen,
            value: data.collections.length,
            label: "课程与专题",
            caption: "把零散知识，放回上下文",
          },
          {
            icon: NotebookPen,
            value: data.notes.length,
            label: "想法与笔记",
            caption: "留下属于自己的思考",
          },
          {
            icon: Link2,
            value: citations,
            label: "关联的出处",
            caption: "让每一次引用，都可查证",
          },
        ].map(({ icon: Icon, value, label, caption }) => (
          <div className="stat" key={label}>
            <div className="stat-top">
              <Icon size={18} />
              <span>{label}</span>
            </div>
            <strong>{String(value).padStart(2, "0")}</strong>
            <small>{caption}</small>
          </div>
        ))}
      </section>
      <section className="section">
        <div className="section-heading">
          <div>
            <h2>继续探索</h2>
            <p>沿着已有的线索，让理解再深入一点。</p>
          </div>
          <Link className="text-link" to={base + "/topics"}>
            全部专题
          </Link>
        </div>
        <div className="topic-grid">
          {data.collections.slice(0, 3).map((c, index) => (
            <Link
              className="topic-card"
              key={c.id}
              to={`${base}/topics/${c.id}`}
              style={{ "--topic-color": c.color } as React.CSSProperties}
            >
              <div className="topic-card-top">
                <span className="topic-symbol">
                  {index === 0 ? (
                    <Sparkles size={21} />
                  ) : index === 1 ? (
                    <BookOpen size={21} />
                  ) : (
                    <Link2 size={21} />
                  )}
                </span>
                <span className="topic-card-kind">学习专题</span>
              </div>
              <h3>{c.name}</h3>
              <p>{c.description}</p>
              <div className="topic-card-footer">
                <span>
                  {docs.filter((d) => d.collection_ids.includes(c.id)).length}{" "}
                  份资料
                </span>
                <span className="topic-card-notes">
                  <NotebookPen size={13} />
                  {
                    data.notes.filter((n) => n.collection_id === c.id).length
                  }{" "}
                  条笔记
                </span>
              </div>
            </Link>
          ))}
        </div>
      </section>
      <section className="section recent-section">
        <div className="section-heading">
          <div>
            <h2>最近添加</h2>
            <p>新的知识，等待下一次连接。</p>
          </div>
          <div className="heading-actions">
            <button
              className="text-link"
              disabled={!canWrite}
              onClick={openUpload}
            >
              <Plus size={15} />
              添加资料
            </button>
            <Link className="text-link muted-link" to={base + "/library"}>
              查看全部
            </Link>
          </div>
        </div>
        <DocumentTable documents={recent} />
      </section>
      <div className="home-note">
        <Quote size={18} />
        <span>知识不是信息的堆积，而是信息之间的连接。</span>
        <span className="home-note-sign">留给持续思考的你</span>
      </div>
    </div>
  );
}
