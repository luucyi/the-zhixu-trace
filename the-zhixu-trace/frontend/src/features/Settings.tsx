import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { User, Download, Layers } from "lucide-react";
import { useWorkspace } from "../app/useWorkspace";
import { downloadBlob, errorText, id } from "../api/http";
import { formatSize } from "../components/ui";
import { LegacyBackup } from "./LegacyBackup";
export function Settings() {
  const {
    data,
    session,
    spaces,
    space,
    canWrite,
    api,
    path,
    notify,
    setPreferences,
    logout,
  } = useWorkspace();
  const [name, setName] = useState(data.settings.name),
    [compact, setCompact] = useState(data.settings.compact),
    [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  async function exportData() {
    setBusy(true);
    try {
      const job = await api.json<{ export_id: string; job_id: string }>(
        path + "/exports",
        "POST",
        undefined,
        undefined,
        crypto.randomUUID(),
      );
      await api.waitJob(job.job_id);
      downloadBlob(
        await api.blob("/exports/" + id(job.export_id) + "/download"),
        "知序-空间备份.zip",
      );
      notify("备份已生成");
    } catch (error) {
      notify(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="page settings-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">WORKSPACE SETTINGS</div>
          <h1>空间设置</h1>
        </div>
      </div>
      <section className="settings-section">
        <div className="settings-section-heading">
          <User size={20} />
          <div>
            <h2>账户与空间</h2>
            <p>{session.user.email}</p>
          </div>
        </div>
        <label className="field">
          当前空间
          <select
            value={space.id}
            onChange={(e) => navigate("/w/" + id(e.target.value) + "/settings")}
          >
            {spaces.map((s) => (
              <option value={s.id} key={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <button
          className="button"
          onClick={() => void logout().catch((e) => notify(errorText(e)))}
        >
          退出登录
        </button>
        <form className="settings-form" onSubmit={async e => {
          e.preventDefault();
          const form = e.currentTarget, fields = new FormData(form);
          setBusy(true);
          try {
            await api.json("/auth/password", "POST", Object.fromEntries(fields));
            form.reset();
            window.location.assign("/login");
          } catch (err) {
            notify(errorText(err));
          } finally {
            setBusy(false);
          }
        }}>
          <label className="field">当前密码<input type="password" name="current_password" autoComplete="current-password" required maxLength={256} /></label>
          <label className="field">新密码<input type="password" name="new_password" autoComplete="new-password" required minLength={10} maxLength={256} /></label>
          <button className="button" disabled={busy}>修改密码并退出所有会话</button>
        </form>
      </section>
      <section className="settings-section">
        <div className="settings-section-heading">
          <Layers size={20} />
          <div>
            <h2>显示偏好</h2>
            <p>保存在当前浏览器中。</p>
          </div>
        </div>
        <form
          className="settings-form"
          onSubmit={(e) => {
            e.preventDefault();
            setPreferences({ name: name.trim(), compact });
          }}
        >
          <label className="field">
            显示名称
            <input
              required
              maxLength={48}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={compact}
              onChange={(e) => setCompact(e.target.checked)}
            />{" "}
            紧凑布局
          </label>
          <div>
            <button className="button">保存偏好</button>
          </div>
        </form>
      </section>
      <section className="settings-section">
        <div className="settings-section-heading">
          <Download size={20} />
          <div>
            <h2>空间导出</h2>
            <p>
              {data.documents.length} 份资料 ·{" "}
              {formatSize(data.documents.reduce((n, d) => n + d.size, 0))} ·{" "}
              {data.notes.length} 条笔记
            </p>
          </div>
        </div>
        <p className="muted">下载包含原文件、笔记和引用的 ZIP 备份。</p>
        <button
          className="button"
          disabled={busy || !canWrite}
          onClick={() => void exportData()}
        >
          {busy ? "正在生成备份…" : "导出空间数据"}
        </button>
        <LegacyBackup />
      </section>
    </div>
  );
}
