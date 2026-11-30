import { useCallback, useEffect, useMemo, useRef } from "react";
import { Navigate, Outlet, useLocation, useMatch } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, errorText, Http, id } from "../api/http";
import type { Session, Space } from "../api/contracts";
import { WorkspaceProvider } from "./WorkspaceProvider";
import { Login } from "../features/Login";
import { Layout } from "./Layout";

const guest = new Http();
const sessionKey = ["session"] as const;
async function getSession(signal: AbortSignal) {
  try {
    const session = await guest.json<Session>(
      "/auth/me",
      "GET",
      undefined,
      signal,
    );
    return session.csrf_token ? session : null;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}
function Failure({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="fatal">
      <h1>暂时无法连接工作区</h1>
      <p>{errorText(error)}</p>
      <button className="button" onClick={retry}>
        重新连接
      </button>
    </div>
  );
}
export function Account() {
  const client = useQueryClient();
  const location = useLocation();
  const signedOutAt = useRef<string | null>(null);
  const query = useQuery({
    queryKey: sessionKey,
    queryFn: ({ signal }) => getSession(signal),
    refetchOnWindowFocus: "always",
    retry: false,
  });
  const reset = useCallback(async () => {
    await client.cancelQueries({ queryKey: ["private"] });
    client.removeQueries({ queryKey: ["private"] });
  }, [client]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === "trace-session-change") {
        void reset();
        void client.resetQueries({ queryKey: sessionKey });
      }
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [client, reset]);
  const changeSession = useCallback(
    async (session: Session | null) => {
      await client.cancelQueries({ queryKey: sessionKey });
      await reset();
      client.setQueryData(sessionKey, session);
      try {
        localStorage.setItem("trace-session-change", crypto.randomUUID());
      } catch {
        /* same-tab auth still works */
      }
    },
    [client, reset],
  );
  if (query.isPending)
    return (
      <div className="fatal" role="status">
        正在恢复会话…
      </div>
    );
  if (query.isError)
    return <Failure error={query.error} retry={() => void query.refetch()} />;
  if (!query.data) {
    if (location.pathname !== "/login")
      return (
        <Navigate
          replace
          to="/login"
          state={
            signedOutAt.current === location.key
              ? null
              : {
                  from: location.pathname + location.search + location.hash,
                }
          }
        />
      );
    return (
      <Login
        onSubmit={async (register, email, password) => {
          const session = await guest.json<Session>(
            register ? "/auth/register" : "/auth/login",
            "POST",
            { email, password },
          );
          await changeSession(session);
        }}
      />
    );
  }
  return (
    <SignedIn
      key={query.data.user.id + query.data.csrf_token}
      session={query.data}
      onSignOut={() => {
        signedOutAt.current = location.key;
        return changeSession(null);
      }}
    />
  );
}
function SignedIn({
  session,
  onSignOut,
}: {
  session: Session;
  onSignOut: () => Promise<void>;
}) {
  const client = useQueryClient();
  const api = useMemo(
    () =>
      new Http(session.csrf_token, () => {
        void client.resetQueries({ queryKey: sessionKey });
      }),
    [session.csrf_token, client],
  );
  useEffect(() => () => api.close(), [api]);
  const query = useQuery({
    queryKey: ["private", session.user.id, "spaces"],
    queryFn: ({ signal }) => api.list<Space>("/workspaces", signal),
  });
  const location = useLocation();
  const matched = useMatch("/w/:spaceId/*");
  if (!query.data)
    return query.isError ? (
      <Failure error={query.error} retry={() => void query.refetch()} />
    ) : (
      <div className="fatal">正在读取个人空间…</div>
    );
  const first = query.data[0];
  if (!first) return <div className="fatal">账户暂时没有可用空间。</div>;
  const home = `/w/${id(first.id)}`;
  if (location.pathname === "/login") {
    const from = location.state?.from;
    return (
      <Navigate
        replace
        to={typeof from === "string" && from.startsWith("/w/") ? from : home}
      />
    );
  }
  if (!matched)
    return location.pathname === "/" ? (
      <Navigate replace to={home} />
    ) : (
      <Outlet />
    );
  if (matched.params.spaceId === "personal")
    return (
      <Navigate
        replace
        to={
          location.pathname.replace("/w/personal", home) +
          location.search +
          location.hash
        }
      />
    );
  const space = query.data.find((s) => s.id === matched.params.spaceId);
  if (!space)
    return (
      <div className="fatal">
        <h1>无法访问这个空间</h1>
        <a className="button" href={home}>
          打开我的空间
        </a>
      </div>
    );
  return (
    <WorkspaceProvider
      key={space.id}
      session={session}
      api={api}
      space={space}
      spaces={query.data}
      logout={async () => {
        await api.json("/auth/logout", "POST");
        await onSignOut();
      }}
    >
      <Layout />
    </WorkspaceProvider>
  );
}
