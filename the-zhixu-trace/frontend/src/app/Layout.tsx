import { useEffect, useRef, useState } from "react";
import {
  Link,
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  Layers,
  House,
  Library,
  Search,
  NotebookPen,
  Star,
  Settings,
  Plus,
  ChevronDown,
  Menu,
  X,
  Command,
  Folder,
  HardDrive,
  PanelLeftClose,
} from "lucide-react";
import { useWorkspace } from "./useWorkspace";
import { UploadPanel } from "../components/UploadPanel";

export function Layout() {
  const { data, space, session, base, canWrite, uploadOpen, openUpload } =
    useWorkspace();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(
    () => window.matchMedia("(max-width: 800px)").matches,
  );
  const mobileToggleRef = useRef<HTMLButtonElement>(null);
  const sidebarCloseRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const location = useLocation();
  const navigate = useNavigate();
  const searchRef = useRef<HTMLInputElement>(null);
  const [quickSearch, setQuickSearch] = useState("");
  useEffect(() => {
    const media = window.matchMedia("(max-width: 800px)");
    const change = (event: MediaQueryListEvent) => {
      setIsMobile(event.matches);
      if (!event.matches) setMobileOpen(false);
    };
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    if (!isMobile) return;
    if (mobileOpen) sidebarCloseRef.current?.focus();
    else if (wasOpen.current) mobileToggleRef.current?.focus();
    wasOpen.current = mobileOpen;
  }, [isMobile, mobileOpen]);
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        setMobileOpen(false);
        requestAnimationFrame(() => searchRef.current?.focus());
      }
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  const active = location.pathname.split("/")[3];
  const label =
    (
      {
        library: "资料库",
        search: "检索与问答",
        notes: "想法与笔记",
        topics: "课程与专题",
        favorites: "星标资料",
        settings: "空间设置",
        documents: "资料阅读",
      } as Record<string, string>
    )[active] ?? "工作台";
  return (
    <div className={`app-shell ${data.settings.compact ? "compact" : ""}`}>
      <a href="#main-content" className="skip-link">
        跳转到主要内容
      </a>
      {mobileOpen && (
        <button
          className="sidebar-scrim"
          aria-label="关闭导航"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <aside
        id="workspace-navigation"
        className={`sidebar ${mobileOpen ? "is-open" : ""}`}
        inert={isMobile && !mobileOpen}
      >
        <button
          ref={sidebarCloseRef}
          className="icon-button mobile-sidebar-close"
          aria-label="收起导航"
          onClick={() => setMobileOpen(false)}
        >
          <X size={18} />
        </button>
        <Link className="brand" to={base}>
          <span className="brand-mark">
            <Layers size={23} />
          </span>
          <span>
            知序<span className="brand-en">Trace</span>
          </span>
        </Link>
        <button
          className="workspace-switch"
          onClick={() => navigate(`${base}/settings`)}
        >
          <span className="workspace-avatar">
            {data.settings.name.slice(0, 1)}
          </span>
          <span>
            <strong>{space.name}</strong>
            <small>{space.role === "viewer" ? "只读成员" : "知识工作区"}</small>
          </span>
          <ChevronDown size={14} />
        </button>
        <div className="nav-label">知识工作台</div>
        <nav aria-label="主导航">
          <NavLink end to={base}>
            <House size={18} />
            概览
          </NavLink>
          <NavLink to={`${base}/library`}>
            <Library size={18} />
            资料库
            <span className="nav-count">
              {data.documents.filter((d) => !d.archived).length}
            </span>
          </NavLink>
          <NavLink to={`${base}/search`}>
            <Search size={18} />
            检索与问答
          </NavLink>
          <NavLink to={`${base}/notes`}>
            <NotebookPen size={18} />
            想法与笔记<span className="nav-count">{data.notes.length}</span>
          </NavLink>
          <NavLink to={`${base}/favorites`}>
            <Star size={18} />
            星标资料
          </NavLink>
        </nav>
        <div className="nav-label topics-label">
          <span>课程与专题</span>
          <Link to={`${base}/topics`} aria-label="管理课程与专题">
            <Plus size={16} />
          </Link>
        </div>
        <nav aria-label="课程与专题">
          {data.collections.map((c) => (
            <NavLink key={c.id} to={`${base}/topics/${c.id}`}>
              <Folder size={17} style={{ color: c.color }} />
              <span className="truncate">{c.name}</span>
              <span className="nav-count">
                {
                  data.documents.filter(
                    (d) => d.collection_ids.includes(c.id) && !d.archived,
                  ).length
                }
              </span>
            </NavLink>
          ))}
        </nav>
        <Link className="manage-topics" to={`${base}/topics`}>
          查看全部专题
        </Link>
        <div className="sidebar-bottom">
          <div className="local-space">
            <HardDrive size={16} />
            <span>已登录</span>
          </div>
          <p>每个想法，都值得有迹可循。</p>
          <NavLink className="settings-link" to={`${base}/settings`}>
            <Settings size={18} />
            设置与数据
          </NavLink>
          <Link className="profile" to={`${base}/settings`}>
            <span className="profile-avatar">
              {data.settings.name.slice(0, 1)}
            </span>
            <span>
              <strong>{data.settings.name}</strong>
              <small>{session.user.email}</small>
            </span>
            <ChevronDown size={14} />
          </Link>
        </div>
      </aside>
      <div className="main-shell" inert={isMobile && mobileOpen}>
        <header className="topbar">
          <div className="breadcrumb">
            <button
              ref={mobileToggleRef}
              className="icon-button mobile-toggle"
              aria-label="打开导航"
              aria-expanded={mobileOpen}
              aria-controls="workspace-navigation"
              onClick={() => setMobileOpen((v) => !v)}
            >
              {mobileOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
            <PanelLeftClose size={17} className="desktop-indicator" />
            <span>{space.name}</span>
            <span className="breadcrumb-divider">/</span>
            <strong>{label}</strong>
          </div>
          <div className="topbar-actions">
            <form
              className="quick-search"
              onSubmit={(e) => {
                e.preventDefault();
                navigate(`${base}/search?q=${encodeURIComponent(quickSearch)}`);
                setQuickSearch("");
              }}
            >
              <Search size={15} />
              <input
                ref={searchRef}
                value={quickSearch}
                onChange={(e) => setQuickSearch(e.target.value)}
                placeholder="搜索你的知识"
                aria-label="搜索你的知识"
              />
              <kbd>
                <Command size={11} /> K
              </kbd>
            </form>
            <button
              className="button primary small"
              disabled={!canWrite}
              onClick={openUpload}
            >
              <Plus size={16} />
              <span>添加资料</span>
            </button>
          </div>
        </header>
        <main id="main-content" tabIndex={-1}>
          <Outlet />
        </main>
        <footer className="app-footer">
          <span>知序 TRACE</span>
          <span>收集 · 连接 · 查证</span>
          <span>{space.name}</span>
        </footer>
      </div>
      {uploadOpen && <UploadPanel />}
    </div>
  );
}
