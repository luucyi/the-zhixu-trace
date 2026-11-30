import { useEffect, useRef, useState } from "react";
import { loadPdf } from "../../lib/pdf";

export default function PdfCanvas({
  file,
  pageNumber,
  scale,
}: {
  file: string;
  pageNumber: number;
  scale: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [width, setWidth] = useState(760);
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) =>
      setWidth(Math.max(240, entries[0].contentRect.width - 48)),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let active = true;
    let destroy: (() => Promise<void>) | undefined;
    let cancelRender: (() => void) | undefined;
    setLoading(true);
    setError("");
    void (async () => {
      const task = loadPdf(file);
      destroy = () => task.destroy();
      const pdf = await task.promise;
      if (!active) return;
      const page = await pdf.getPage(pageNumber);
      if (!active) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({
        scale: (width / original.width) * scale,
      });
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      const render = page.render({
        canvas,
        viewport,
        transform: [ratio, 0, 0, ratio, 0, 0],
      });
      cancelRender = () => render.cancel();
      await render.promise;
      if (active) setLoading(false);
    })().catch((reason) => {
      if (active) {
        setError(reason instanceof Error ? reason.message : "PDF 显示失败");
        setLoading(false);
      }
    });
    return () => {
      active = false;
      cancelRender?.();
      void destroy?.();
    };
  }, [file, pageNumber, scale, width]);
  return (
    <div className="pdf-container" ref={containerRef}>
      {loading && (
        <div className="pdf-loading" role="status">
          <span className="spinner" />
          正在渲染原始页面…
        </div>
      )}
      {error && <p className="warning">{error}</p>}
      <canvas ref={canvasRef} aria-label={`PDF 第 ${pageNumber} 页`} />
      {!loading && !error && (
        <p className="caption">
          原始 PDF 画面。需要选中摘录时，请切换到文本视图。
        </p>
      )}
    </div>
  );
}
