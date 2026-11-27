// Нативный аддон wasapi_capture нужен только на Windows (см. src/main/wasapiCapture.ts:
// на других платформах process.platform !== "win32" блокирует загрузку ещё до require()).
// node-gyp запускается автоматически из-за наличия apps/desktop/binding.gyp в корне пакета
// (стандартное поведение npm). Это раньше ломало `npm ci` на Linux/macOS, если в системе
// нет Python distutils/setuptools или toolchain C++ — хотя собранный .node всё равно не
// используется на этих платформах. Поэтому на не-Windows установку пропускаем.
import { spawnSync } from "node:child_process";

if (process.platform !== "win32") {
  console.log("[native-install] platform=" + process.platform + " — skipping node-gyp (wasapi_capture is Windows-only)");
  process.exit(0);
}

const result = spawnSync(
  process.platform === "win32" ? "npx.cmd" : "npx",
  ["node-gyp", "rebuild"],
  { stdio: "inherit" },
);
process.exit(result.status ?? 1);
