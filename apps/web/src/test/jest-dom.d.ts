/**
 * Type-only augmentation for Vitest's `Assertion` interface with jest-dom
 * matchers (toBeInTheDocument, toHaveAttribute, …).
 *
 * `setupDom.ts` registers the matchers at *runtime* via `expect.extend(...)`
 * instead of `import "@testing-library/jest-dom/vitest"`, because that
 * subpath's own `vitest.d.ts` does `import 'vitest'` resolved from inside
 * the *hoisted root* `node_modules/@testing-library/jest-dom/`, which never
 * finds `vitest` (only installed under `apps/web/node_modules`) — the same
 * resolution failure `setupDom.ts` documents for the runtime import.
 * `tsc --noEmit -p tsconfig.json` hits the identical failure when resolving
 * types, so matcher calls failed with TS2339 even though the tests
 * themselves passed under Vitest.
 *
 * The fix is to declare the same augmentation ourselves, from a file that
 * already lives under `apps/web` so `import "vitest"` resolves correctly
 * here, while still sourcing the matcher signatures from jest-dom's own
 * (resolution-safe) `./matchers` export.
 */
import "vitest";
import type { TestingLibraryMatchers } from "@testing-library/jest-dom/matchers";

declare module "vitest" {
  interface Assertion<T = unknown> extends TestingLibraryMatchers<unknown, T> {}
  interface AsymmetricMatchersContaining extends TestingLibraryMatchers<unknown, unknown> {}
}
