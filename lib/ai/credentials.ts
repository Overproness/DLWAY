const memory = new Map<string, string>();
const prefix = "studio:credential:";
export function getCredential(ref: string): string {
  if (memory.has(ref)) return memory.get(ref)!;
  return typeof localStorage === "undefined" ? "" : localStorage.getItem(prefix + ref) ?? "";
}
export function setCredential(ref: string, key: string, remember: boolean): void {
  memory.set(ref, key);
  if (typeof localStorage !== "undefined") { if (remember) localStorage.setItem(prefix + ref, key); else localStorage.removeItem(prefix + ref); }
}
export function deleteCredential(ref: string): void { memory.delete(ref); if (typeof localStorage !== "undefined") localStorage.removeItem(prefix + ref); }
