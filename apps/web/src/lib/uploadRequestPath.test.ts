import { describe, expect, it } from "vitest";
import { unsafeUploadRequestPath } from "./uploadRequestPath";

describe("канонический адрес загрузки", () => {
  it.each([
    "/uploads/%64ocuments/a.docx", "/uploads/documents%2Fa.docx",
    "/uploads/%2e/documents/a.docx", "/%75ploads/documents/a.docx",
    "/uploads//documents/a.docx", "/foo/../uploads/documents/a.docx",
    "/uploads/%2564ocuments/a.docx", "/uploads/documents%5ca.docx",
    "/uploads/%ZZ/a.docx",
  ])("не передаёт неоднозначный путь в Next: %s", (path) => {
    expect(unsafeUploadRequestPath(path)).toBe(true);
  });
  it.each(["/uploads/documents/a.docx", "/uploads/avatars/a.png", "/connect", "/profile/%D1%82%D0%B5%D1%81%D1%82"]) ("оставляет обычный путь: %s", (path) => {
    expect(unsafeUploadRequestPath(path)).toBe(false);
  });
});
