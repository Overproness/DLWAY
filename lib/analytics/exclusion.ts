// Which accounts DLWAY does not collect usage information from: the owner's admin and testing
// accounts. The list lives in an environment variable on the server (ANALYTICS_EXCLUDED_ACCOUNTS),
// so it can change without a release and is never sent to a browser.
//
// Entries are separated by commas or spaces and are not case sensitive:
//   alice@example.com   one email address
//   *@dlway.org         everyone at a domain (also written @dlway.org)
//   uid:abc123          one account id, as the access token carries it

export interface AccountRef {
  email?: string | null;
  userId?: string | null;
}

export function parseExclusions(raw: string | undefined | null): string[] {
  return (raw ?? "")
    .split(/[\s,;]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

export function isExcludedAccount(account: AccountRef, entries: string[]): boolean {
  if (entries.length === 0) return false;
  const email = account.email?.trim().toLowerCase() ?? "";
  const id = account.userId?.trim().toLowerCase() ?? "";
  const domain = email.includes("@") ? email.slice(email.lastIndexOf("@")) : "";
  return entries.some((entry) => {
    if (entry.startsWith("uid:")) return id !== "" && id === entry.slice(4);
    if (entry.startsWith("@")) return domain === entry;
    if (entry.startsWith("*@")) return domain === entry.slice(1);
    return (email !== "" && email === entry) || (id !== "" && id === entry);
  });
}
