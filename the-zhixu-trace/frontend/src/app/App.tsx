import { Component, type ReactNode } from "react";
import { createBrowserRouter, RouterProvider, Link } from "react-router-dom";
import { Account } from "./Account";
import { Home } from "../features/Home";
import { Library } from "../features/Library";
import { SearchPage } from "../features/Search";
import { Topics } from "../features/Topics";
import { Notes } from "../features/Notes";
import { Reader } from "../features/Reader";
import { Settings } from "../features/Settings";
function NotFound() {
  return (
    <div className="fatal">
      <h1>没有找到这个页面</h1>
      <Link className="button" to="/">
        返回工作台
      </Link>
    </div>
  );
}
const router = createBrowserRouter([
  {
    element: <Account />,
    errorElement: <NotFound />,
    children: [
      { path: "/", element: null },
      { path: "/login", element: null },
      {
        path: "/w/:spaceId",
        children: [
          { index: true, element: <Home /> },
          { path: "library", element: <Library /> },
          { path: "favorites", element: <Library /> },
          { path: "search", element: <SearchPage /> },
          { path: "topics", element: <Topics /> },
          { path: "topics/:topicId", element: <Topics /> },
          { path: "notes", element: <Notes /> },
          { path: "notes/:noteId", element: <Notes /> },
          { path: "documents/:documentId", element: <Reader /> },
          { path: "settings", element: <Settings /> },
          { path: "*", element: <NotFound /> },
        ],
      },
      { path: "*", element: <NotFound /> },
    ],
  },
]);
export default function App() {
  return <RouterProvider router={router} />;
}
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: boolean }
> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? (
      <div className="fatal">
        <h1>工作台遇到了问题</h1>
        <button className="button" onClick={() => location.reload()}>
          刷新页面
        </button>
      </div>
    ) : (
      this.props.children
    );
  }
}
