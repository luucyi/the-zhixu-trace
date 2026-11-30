import { useEffect, useRef, useId } from "react";
import type { ReactNode } from "react";
import { X, FileText, File, BookOpen, SearchX } from "lucide-react";
import type { DocState } from "../api/contracts";

export function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={`modal ${wide ? "modal-wide" : ""}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-head">
        <h2 id={titleId}>{title}</h2>
        <button className="icon-button" aria-label="关闭窗口" onClick={onClose}>
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Drawer({
  children,
  onClose,
}: {
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="evidence-drawer"
      aria-labelledby="evidence-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const rect = e.currentTarget.getBoundingClientRect();
          if (e.clientX < rect.left || e.clientX > rect.right) onClose();
        }
      }}
    >
      {children}
    </dialog>
  );
}
export function FileIcon({
  type,
  large = false,
}: {
  type: string;
  large?: boolean;
}) {
  return (
    <span
      className={`file-icon file-${type.toLowerCase()} ${large ? "file-icon-large" : ""}`}
    >
      {type === "PDF" ? (
        <FileText size={large ? 26 : 20} />
      ) : type === "NOTE" ? (
        <BookOpen size={large ? 26 : 20} />
      ) : (
        <File size={large ? 26 : 20} />
      )}
    </span>
  );
}
const stateLabels: Record<DocState, string> = {
  queued: "等待索引",
  running: "处理中",
  ready: "可检索",
  partial: "部分可检索",
  needs_ocr: "需要 OCR",
  failed: "解析失败",
  cancelled: "已取消",
};
export function StatusBadge({ status }: { status: DocState }) {
  return (
    <span className={`badge status-${status}`}>
      {stateLabels[status] ?? status}
    </span>
  );
}
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <SearchX size={26} />
      </span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}
export function Mark({ text, query }: { text: string; query: string }) {
  const terms = query.trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return <>{text}</>;
  const escaped = terms
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  return (
    <>
      {text
        .split(new RegExp(`(${escaped})`, "gi"))
        .map((part, index) =>
          terms.some(
            (t) => t.toLocaleLowerCase() === part.toLocaleLowerCase(),
          ) ? (
            <mark key={index}>{part}</mark>
          ) : (
            part
          ),
        )}
    </>
  );
}
export function formatDate(value: string) {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}
export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024
    ? `${Math.round(bytes / 1024)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
