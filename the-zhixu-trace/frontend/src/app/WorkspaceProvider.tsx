import { useState, useCallback, useMemo, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Http, errorText, id } from "../api/http";
import type {
  Collection,
  DocumentRow,
  NoteRow,
  Session,
  Space,
  Tag,
} from "../api/contracts";
import { WorkspaceContext, type Preferences } from "./WorkspaceContext";

export function WorkspaceProvider({
  children,
  session,
  space,
  spaces,
  api,
  logout,
}: {
  children: ReactNode;
  session: Session;
  space: Space;
  spaces: Space[];
  api: Http;
  logout: () => Promise<void>;
}) {
  const client = useQueryClient();
  const key = useMemo(
    () => ["private", session.user.id, space.id] as const,
    [session.user.id, space.id],
  );
  const path = `/workspaces/${id(space.id)}`;
  const prefKey = `trace-pref:${session.user.id}:${space.id}`;
  const [settings, setSettings] = useState<Preferences>(() => {
    let saved: Partial<Preferences> = {};
    try {
      saved = JSON.parse(localStorage.getItem(prefKey) || "{}") || {};
    } catch {
      /* preferences are optional */
    }
    return {
      name:
        typeof saved.name === "string"
          ? saved.name
          : session.user.email.split("@")[0],
      compact: saved.compact === true,
    };
  });
  const [toast, setToast] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const query = useQuery({
    queryKey: [...key, "overview"],
    queryFn: async ({ signal }) => {
      const [documents, notes, collections, tags] = await Promise.all([
        api.list<DocumentRow>(path + "/documents", signal),
        api.list<NoteRow>(path + "/notes", signal),
        api.list<Collection>(path + "/collections", signal),
        api.list<Tag>(path + "/tags", signal),
      ]);
      return { documents, notes, collections, tags };
    },
    refetchOnWindowFocus: "always",
    refetchInterval: (q) =>
      q.state.data?.documents.some((d) =>
        ["queued", "running"].includes(d.status),
      )
        ? 1500
        : false,
  });
  const refresh = useCallback(
    () => client.invalidateQueries({ queryKey: key }),
    [client, key],
  );
  const write = useCallback(
    async <T,>(operation: () => Promise<T>) => {
      try {
        const value = await operation();
        await refresh();
        return value;
      } catch (error) {
        setToast(errorText(error));
        throw error;
      }
    },
    [refresh],
  );
  if (!query.data)
    return (
      <div className="fatal" role="status">
        {query.isError ? (
          <>
            <h1>暂时无法打开工作区</h1>
            <p>{errorText(query.error)}</p>
            <button className="button" onClick={() => void query.refetch()}>
              重试
            </button>
          </>
        ) : (
          <>
            <span className="spinner" />
            <p>正在加载空间资料…</p>
          </>
        )}
      </div>
    );
  return (
    <WorkspaceContext.Provider
      value={{
        data: { ...query.data, settings },
        api,
        session,
        space,
        spaces,
        key,
        base: `/w/${id(space.id)}`,
        path,
        canWrite: space.role !== "viewer",
        refresh,
        write,
        logout,
        notify: setToast,
        setPreferences: (prefs) => {
          try {
            localStorage.setItem(prefKey, JSON.stringify(prefs));
            setSettings(prefs);
          } catch {
            setToast("浏览器未能保存显示偏好。");
          }
        },
        uploadOpen,
        openUpload: () => setUploadOpen(true),
        closeUpload: () => setUploadOpen(false),
      }}
    >
      {children}
      {toast && (
        <div className="toast" role="status">
          {toast}
          <button aria-label="关闭提示" onClick={() => setToast("")}>
            ×
          </button>
        </div>
      )}
    </WorkspaceContext.Provider>
  );
}
