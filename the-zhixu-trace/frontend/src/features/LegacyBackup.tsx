import { useEffect, useState } from "react";
import { get, createStore } from "idb-keyval";
import type { WorkspaceData } from "../lib/types";
import { errorText, downloadBlob } from "../api/http";
export function LegacyBackup() {
  const [found, setFound] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    if (typeof indexedDB !== "undefined")
      void get<WorkspaceData>(
        "workspace",
        createStore("trace-workspace", "data"),
      )
        .then((v) => {
          if (current) setFound(!!v);
        })
        .catch(() => {});
    return () => {
      current = false;
    };
  }, []);
  if (!found) return null;
  async function download() {
    setBusy(true);
    setError("");
    try {
      const store = createStore("trace-workspace", "data");
      const data = await get<WorkspaceData>("workspace", store);
      if (!data) throw new Error("未找到旧版资料。");
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      zip.file("workspace.json", JSON.stringify(data, null, 2));
      for (const d of data.documents) {
        const file = await get<File>(`file:${d.id}`, store);
        if (file)
          zip.file(
            `originals/${d.id}/${d.filename.replace(/[\\/]/g, "_")}`,
            await file.arrayBuffer(),
          );
      }
      for (const note of data.notes)
        zip.file(`notes/${note.id}.md`, `# ${note.title}\n\n${note.body}`);
      downloadBlob(
        await zip.generateAsync({ type: "blob" }),
        "trace-browser-backup.zip",
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="legacy-backup">
      <button
        className="text-link"
        disabled={busy}
        onClick={() => void download()}
      >
        {busy ? "正在导出…" : "导出旧版浏览器资料"}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
