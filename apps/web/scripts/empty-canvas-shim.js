// pdfjs-dist (apps/web/src/components/workspace/pdf.ts, PdfEditor.tsx) optionally
// requires the native "canvas" package for Node-side PDF rendering. We only use
// pdf.js in the browser (via its worker, see next.config.mjs), so no code path
// ever calls into this module at runtime. It exists purely so the bundler has
// something to resolve instead of failing because "canvas" has no prebuilt
// binary for this platform/Node version.
module.exports = {};
