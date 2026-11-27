// Electron 45 removed WebSQL. Do not forward untrusted renderer strings or
// fall back to an omitted storages list, which could clear more than requested.
export const STORAGE_TYPES = ["cookies", "filesystem", "indexdb", "localstorage", "shadercache", "serviceworkers", "cachestorage"] as const;
export type StorageType = typeof STORAGE_TYPES[number];
export function parseStorageTypes(value: unknown): StorageType[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > STORAGE_TYPES.length ||
      value.some(x => typeof x !== "string" || !(STORAGE_TYPES as readonly string[]).includes(x))) {
    throw new Error("Invalid storage types");
  }
  return [...new Set(value)] as StorageType[];
}
