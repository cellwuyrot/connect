/** @type {import('next').NextConfig} */
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";

// In the monorepo, npm workspaces hoist dependencies to the *root*
// node_modules, so the old `path.resolve("node_modules/…")` (relative to the
// app's own directory) no longer finds them. `require.resolve` locates each
// package by walking up the module tree, which works whether the dependency is
// hoisted to the root or nested under apps/web.
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pub = (...p) => path.join(__dirname, "public", ...p);

// Resolve a file inside an installed package (e.g. "pdfjs-dist/build/…") to an
// absolute path, regardless of where the package was hoisted. Returns null if
// the package cannot be found.
const resolvePkgFile = (spec) => {
  try {
    return require.resolve(spec);
  } catch {
    return null;
  }
};

// Resolve the on-disk root of an installed package by its package.json.
const resolvePkgDir = (pkg) => {
  const manifest = resolvePkgFile(`${pkg}/package.json`);
  return manifest ? path.dirname(manifest) : null;
};

// Copy the @jitsi/rnnoise-wasm binary to public/ at build time. The RNNoise
// AudioWorklet instantiates this WASM directly (see
// public/worklets/rnnoise-processor.js), so the Emscripten "sync" glue is not
// needed and is intentionally not copied.
try {
  const rnnoiseWasm = resolvePkgFile("@jitsi/rnnoise-wasm/dist/rnnoise.wasm");
  if (rnnoiseWasm && fs.existsSync(rnnoiseWasm))
    fs.copyFileSync(rnnoiseWasm, pub("rnnoise.wasm"));
} catch (err) {
  console.warn("[next.config] rnnoise copy skipped:", err.message);
}

// The worker and library must match exactly. A missing or different version
// fails the build rather than serving an old vulnerable worker from public/.
const pdfjsVersion = "4.10.38";
const pdfjsDir = resolvePkgDir("pdfjs-dist");
if (!pdfjsDir || JSON.parse(fs.readFileSync(path.join(pdfjsDir, "package.json"), "utf8")).version !== pdfjsVersion) {
  throw new Error("Unexpected pdfjs-dist version; update the pinned worker and client together");
}
const pdfWorker = resolvePkgFile("pdfjs-dist/build/pdf.worker.min.mjs");
if (!pdfWorker) throw new Error("PDF worker is missing");
fs.copyFileSync(pdfWorker, pub(`pdf.worker-${pdfjsVersion}.min.mjs`));
for (const dir of ["standard_fonts", "cmaps"]) {
  const source = path.join(pdfjsDir, dir);
  if (!fs.existsSync(source)) throw new Error(`PDF asset directory missing: ${dir}`);
  fs.cpSync(source, pub("pdfjs", dir), { recursive: true });
}

const securityHeaders = [
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(self), geolocation=()",
  },
  /* FIX-CSP: правила CSP переехали в src/middleware.ts.

     Здесь заголовок статичен, а значит единственным способом разрешить
     собственные встроенные скрипты было 'unsafe-inline' — а он сводит защиту
     от XSS к нулю: ровно таким скриптом и выглядит встроенная в страницу
     чужая врезка. Middleware выдаёт на каждый ответ свой nonce. */
];

// pdfjs-dist (used only client-side via a worker, see the copy step above)
// contains an optional `require("canvas")` fallback for Node-side rendering
// that we never exercise. Left unresolved, it breaks both the webpack and
// Turbopack production builds on machines/CI without a prebuilt native
// `canvas` binary for the current platform/Node version. Alias it to a no-op
// shim instead of installing the native dependency we don't need.
const emptyCanvasShim = path.join(__dirname, "scripts", "empty-canvas-shim.js");

const nextConfig = {
  // Application typecheck stays strict; test fixture types are checked separately.
  typescript: { tsconfigPath: "tsconfig.build.json" },
  output: "standalone",
  turbopack: {
    // Turbopack's resolveAlias resolves relative to this config file, not as
    // an absolute filesystem path.
    resolveAlias: {
      canvas: "./scripts/empty-canvas-shim.js",
    },
  },
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      canvas: emptyCanvasShim,
    };
    return config;
  },
  // FIX-CLIENTMEDIA: изображения пользователей (аватары, иконки сообществ,
  // баннеры) больше НЕ проходят через серверный оптимизатор Next.js.
  //
  // По умолчанию каждый <Image> запрашивает /_next/image?url=…&w=…&q=…, и
  // сервер на лету декодирует и пережимает картинку через sharp, складывая
  // результат в свой кеш. Для пользовательского контента это чистые накладные
  // расходы: файлы и так небольшие, зато нагрузка на CPU и задержка первого
  // показа — на сервере. Теперь браузер получает исходный файл по прямой
  // ссылке /uploads/… и масштабирует его сам, а десктоп-клиент вдобавок держит
  // копию на диске (apps/desktop/src/main/mediaCache.ts).
  images: { unoptimized: true },
  // We live in a monorepo (apps/web). Point Next's dependency tracing at the
  // repository root so `output: "standalone"` traces hoisted, root-level
  // node_modules correctly and stops warning about multiple lockfiles.
  outputFileTracingRoot: path.join(__dirname, "../../"),
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
      // FIX-BLANK: HTML страниц мессенджера НИКОГДА не кешируется на клиенте.
      //
      // Каждая сборка Next.js выпускает новые имена чанков
      // (/_next/static/chunks/<hash>.js) и удаляет прежние, а nginx отдаёт
      // статику с `immutable, max-age=1y`. Если у клиента в кеше осел HTML
      // прошлой сборки, после деплоя он запрашивает уже удалённые чанки: HTML
      // приходит из кеша (200), весь JS — 404, React не монтируется и
      // пользователь видит пустой тёмный экран. В десктоп-оболочке это
      // «лечилось» только переустановкой (она удаляла кеш вместе с userData).
      //
      // Сами чанки по-прежнему кешируются на год — их имена содержат хеш,
      // поэтому свежий HTML всегда попадает на актуальные файлы.
      {
        source: "/connect",
        headers: [{ key: "Cache-Control", value: "no-store, must-revalidate" }],
      },
      {
        source: "/connect/:path*",
        headers: [{ key: "Cache-Control", value: "no-store, must-revalidate" }],
      },
    ];
  },
};

export default nextConfig;
