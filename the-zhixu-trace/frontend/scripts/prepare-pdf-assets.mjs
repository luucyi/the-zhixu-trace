import { cpSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Serve PDF.js fonts, CMaps and decoders from the app's own origin.
// Assets are generated from the locked dependency, rather than fetched at runtime.
const packageRoot = new URL("../node_modules/pdfjs-dist/", import.meta.url);
const publicRoot = new URL("../public/pdf-assets/", import.meta.url);
for (const directory of ["cmaps", "standard_fonts", "wasm"]) {
  const source = fileURLToPath(new URL(`${directory}/`, packageRoot));
  const destination = fileURLToPath(new URL(`${directory}/`, publicRoot));
  if (!existsSync(source))
    throw new Error(`缺少 PDF.js 资源 ${directory}，请先执行 npm install。`);
  mkdirSync(destination, { recursive: true });
  cpSync(source, destination, { recursive: true });
}
console.log("PDF.js 本地字体、字符映射与解码资源已准备。");
