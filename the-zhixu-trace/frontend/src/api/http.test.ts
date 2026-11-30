import { afterEach, describe, expect, it, vi } from "vitest";
import { Http, ApiError } from "./http";
import { citationUrl, selectedAnchor } from "../lib/locator";
import type { Citation } from "./contracts";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe("服务端传输", () => {
  it("通过 SSE 接收阶段、结论与完成事件，再读取最终状态", async () => {
    let source!: MockSource;
    class MockSource extends EventTarget {
      close = vi.fn();
      constructor(readonly url: string, readonly options: EventSourceInit) { super(); source = this; }
    }
    vi.stubGlobal("EventSource", MockSource);
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({status:"queued",stage:"queued"}))
      .mockResolvedValueOnce(Response.json({status:"succeeded"}));
    vi.stubGlobal("fetch", fetch);
    const stage = vi.fn(), claim = vi.fn(), api = new Http();
    const result = api.waitJob("abc", stage, undefined, claim);
    await vi.waitFor(() => expect(source).toBeDefined());
    expect(source.url).toMatch(/jobs\/abc\/events$/);
    expect(source.options.withCredentials).toBe(true);
    source.dispatchEvent(new MessageEvent("stage", {data: '{"stage":"indexing"}'}));
    source.dispatchEvent(new Event("claim"));
    source.dispatchEvent(new Event("completed"));
    await result;
    expect(stage).toHaveBeenCalledWith("indexing");
    expect(claim).toHaveBeenCalledOnce();
    expect(source.close).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("为上传携带会话、CSRF 和幂等键，并保留浏览器生成的 multipart 边界", async () => {
    const send = vi.fn().mockResolvedValue(Response.json({ document_id: "d" }));
    vi.stubGlobal("fetch", send);
    const payload = new FormData();
    payload.append("file", new Blob(["原文"]), "资料.md");
    await new Http("csrf").json(
      "/workspaces/w/documents",
      "POST",
      payload,
      undefined,
      "upload-key",
    );
    const [url, request] = send.mock.calls[0];
    expect(url).toBe("/api/v1/workspaces/w/documents");
    expect(request.credentials).toBe("include");
    expect(request.body).toBe(payload);
    expect(request.headers.get("X-CSRF-Token")).toBe("csrf");
    expect(request.headers.get("Idempotency-Key")).toBe("upload-key");
    expect(request.headers.has("Content-Type")).toBe(false);
  });
  it("带已有筛选参数翻页", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ items: ["a"], next_cursor: "b+b" }),
      )
      .mockResolvedValueOnce(
        Response.json({ items: ["b"], next_cursor: null }),
      );
    vi.stubGlobal("fetch", send);
    expect(await new Http().list("/notes?kind=test")).toEqual(["a", "b"]);
    expect(send.mock.calls[1][0]).toContain("kind=test&limit=100&cursor=b%2Bb");
  });
  it("区分会话过期和笔记修订冲突", async () => {
    const invalidate = vi.fn(),
      api = new Http("csrf", invalidate);
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json(
            { code: "revision_conflict", message: "冲突" },
            { status: 409 },
          ),
        )
        .mockResolvedValueOnce(
          Response.json({ code: "auth_required" }, { status: 401 }),
        ),
    );
    await expect(
      api.json("/notes/n", "PATCH", { revision: 1 }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(invalidate).not.toHaveBeenCalled();
    await expect(api.json("/auth/me")).rejects.toHaveProperty("status", 401);
    expect(invalidate).toHaveBeenCalledOnce();
  });
  it("索引作业先排队后完成，在失败时报告原因", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({ status: "queued", stage: "queued" }),
        )
        .mockResolvedValueOnce(Response.json({ status: "succeeded" }))
        .mockResolvedValueOnce(
          Response.json({ status: "failed", error: "无法解析" }),
        ),
    );
    const api = new Http(),
      stage = vi.fn(),
      done = api.waitJob("j", stage);
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    expect(stage).toHaveBeenCalledWith("queued");
    await expect(api.waitJob("j")).rejects.toThrow("无法解析");
  });
  it("退出会话时停止未完成的任务轮询", async () => {
    vi.useFakeTimers();
    const send = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ status: "running", stage: "indexing" }),
      );
    vi.stubGlobal("fetch", send);
    const api = new Http(),
      seen = vi.fn();
    const pending = expect(api.waitJob("j", seen)).rejects.toHaveProperty(
      "name",
      "AbortError",
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toHaveBeenCalledWith("indexing");
    api.close();
    await pending;
    await vi.advanceTimersByTimeAsync(3000);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
describe("原文位置", () => {
  it("绑定历史文档版本、解析批次、原文块和字符区间，并拒绝失效引用", () => {
    const c = {
      availability: "available",
      document_id: "doc",
      version_id: "old",
      extraction_id: "extract",
      block_id: "block",
      start_offset: 2,
      end_offset: 5,
      locator: { ordinal: 3 },
    } as Citation;
    const u = new URL(citationUrl("/w/space", c)!, "http://localhost");
    expect(u.pathname).toBe("/w/space/documents/doc");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      versionId: "old",
      extractionId: "extract",
      page: "4",
      anchorId: "block",
      start: "2",
      end: "5",
    });
    expect(
      citationUrl("/w/space", { ...c, availability: "deleted" }),
    ).toBeNull();
  });
  it("按 Unicode 字符计数，区分原文中重复出现的同一词", () => {
    const prefix = {
      selectNodeContents: vi.fn(),
      setEnd: vi.fn(),
      toString: () => "🙂证据；",
    };
    const range = { cloneRange: () => prefix, toString: () => "证据" };
    const selection = {
      rangeCount: 1,
      isCollapsed: false,
      getRangeAt: () => range,
    } as unknown as Selection;
    const element = { contains: () => true } as unknown as HTMLElement;
    expect(selectedAnchor(element, "b", selection)).toEqual({
      block_id: "b",
      start_offset: 4,
      end_offset: 6,
      quote: "证据",
    });
    expect(
      selectedAnchor(
        { contains: () => false } as unknown as HTMLElement,
        "b",
        selection,
      ),
    ).toBeNull();
  });
});
