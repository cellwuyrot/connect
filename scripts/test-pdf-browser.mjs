// Local regression test; it launches sandbox Chromium, not a production server.
// Run after npm ci and `npm run build` so the pinned worker/assets exist.
import { build } from "esbuild";
import { chromium } from "playwright";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve, sep } from "node:path";
import assert from "node:assert/strict";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "apps/web/public");
const bundle = await build({
  stdin: {
    contents: `import {loadPdf, extractPageText, exportAnnotatedPdf} from './src/components/workspace/pdf';
      window.runPdfCheck = async (input) => {
        const doc = await loadPdf(input);
        const page = await doc.getPage(1); const viewport = page.getViewport({scale: 1});
        const canvas = document.createElement('canvas'); canvas.width = viewport.width; canvas.height = viewport.height;
        await page.render({canvasContext: canvas.getContext('2d'), viewport}).promise;
        const text = (await extractPageText(doc, 0)).map(x => x.text).join(' ');
        let saved; const oldCreate = URL.createObjectURL, oldRevoke = URL.revokeObjectURL;
        URL.createObjectURL = b => { saved = b; return 'blob:synthetic'; }; URL.revokeObjectURL = () => {};
        const prevent = e => e.preventDefault(); document.addEventListener('click', prevent);
        try { await exportAnnotatedPdf(input, [{page: 0, x: 20, y: 40, size: 12, text: 'Annotation'}], 'test.pdf', 1); }
        finally { URL.createObjectURL = oldCreate; URL.revokeObjectURL = oldRevoke; document.removeEventListener('click', prevent); }
        const bytes = new Uint8Array(await saved.arrayBuffer());
        let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
        const exported = await loadPdf('data:application/pdf;base64,' + btoa(binary));
        return { pages: doc.numPages, exportedPages: exported.numPages, text, pixel: canvas.getContext('2d').getImageData(0,0,1,1).data.length };
      };`,
    resolveDir: join(root, "apps/web"), sourcefile: "pdf-browser-test.ts", loader: "ts",
  }, bundle: true, format: "esm", platform: "browser", write: false, logLevel: "silent",
});
const fixture = await PDFDocument.create();
const page = fixture.addPage([300, 220]);
page.drawText("Hello secure PDF", { x: 20, y: 160, size: 14, font: await fixture.embedFont(StandardFonts.Helvetica) });
const input = `data:application/pdf;base64,${Buffer.from(await fixture.save()).toString("base64")}`;
const server = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    if (pathname === "/") { res.writeHead(200, { "content-type": "text/html" }); return res.end('<!doctype html><script type="module" src="/test.js"></script>'); }
    if (pathname === "/test.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(bundle.outputFiles[0].contents); }
    const p = resolve(publicDir, "." + pathname);
    if (!p.startsWith(publicDir + sep)) throw new Error("invalid path");
    const body = await readFile(p); res.writeHead(200, {"content-type": pathname.endsWith(".mjs") ? "text/javascript" : "application/octet-stream"}); res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((resolveListen, reject) => server.listen(0, "127.0.0.1", resolveListen).once("error", reject));
let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.PDF_TEST_CHROMIUM || "/usr/local/bin/chromium", args: ["--no-sandbox"] });
  const tab = await browser.newPage();
  let workerOk = false; const errors = [];
  tab.on("response", r => { if (r.url().includes("pdf.worker-4.10.38.min.mjs") && r.status() === 200) workerOk = true; });
  tab.on("pageerror", e => errors.push(e.message));
  await tab.goto(`http://127.0.0.1:${server.address().port}/`);
  await tab.waitForFunction(() => typeof window.runPdfCheck === "function");
  const result = await tab.evaluate(data => window.runPdfCheck(data), input);
  assert.equal(result.pages, 1); assert.equal(result.exportedPages, 1);
  assert.match(result.text, /Hello secure PDF/); assert.equal(result.pixel, 4);
  assert.equal(workerOk, true, "the pinned worker must load successfully");
  assert.deepEqual(errors, []);
  console.log("PDF: worker, render, text extraction, annotation export and reload passed");
} finally {
  if (browser) await browser.close();
  await new Promise(resolveClose => server.close(resolveClose));
}
