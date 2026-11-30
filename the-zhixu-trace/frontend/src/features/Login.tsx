import { useState, type FormEvent } from "react";
import { Layers, BookOpen } from "lucide-react";
import { errorText } from "../api/http";
import { LegacyBackup } from "./LegacyBackup";
export function Login({
  onSubmit,
}: {
  onSubmit: (
    register: boolean,
    email: string,
    password: string,
  ) => Promise<void>;
}) {
  const [register, setRegister] = useState(false),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSubmit(register, email.trim(), password);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="brand">
          <span className="brand-mark">
            <Layers size={23} />
          </span>
          <span>
            知序<span className="brand-en">Trace</span>
          </span>
        </div>
        <h1>{register ? "创建个人空间" : "登录知识空间"}</h1>
        <p className="muted">
          {register
            ? "用邮箱创建账户，开始整理你的资料和出处。"
            : "打开你的课程资料、文献和阅读笔记。"}
        </p>
        <form className="auth-form" onSubmit={submit}>
          <label className="field">
            邮箱
            <input
              type="email"
              autoComplete="username"
              required
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="field">
            密码
            <input
              type="password"
              autoComplete={register ? "new-password" : "current-password"}
              minLength={register ? 10 : 1}
              maxLength={256}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          {register && <small className="caption">密码至少 10 个字符。</small>}
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <button className="button primary" disabled={busy}>
            {busy ? "正在连接…" : register ? "注册并进入空间" : "登录"}
          </button>
        </form>
        <button
          className="text-link auth-alternative"
          disabled={busy}
          onClick={() => {
            setRegister(!register);
            setPassword("");
            setError("");
          }}
        >
          <BookOpen size={16} />
          {register ? "已有账户，去登录" : "创建账户"}
        </button>
        <LegacyBackup />
      </section>
    </main>
  );
}
