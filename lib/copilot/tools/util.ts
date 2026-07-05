// Shared helpers used by several tool implementations.

export function normalizeWorkspacePath(raw: string): string {
  let p = raw.trim().replace(/\\/g, "/");
  while (p.startsWith("./")) p = p.slice(2);
  return p.replace(/^\/+/, "");
}

export function isSafePath(p: string): boolean {
  return !p.split("/").some((seg) => seg === "..");
}

function levenshtein(a: string, b: string): number {
  const dp: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [
    i,
    ...Array(b.length).fill(0),
  ]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[a.length][b.length];
}

/** Up to 5 workspace paths that most resemble `target`, for "file not found" errors. */
export function suggestSimilarPaths(target: string, candidates: string[], limit = 5): string[] {
  const targetBase = target.split("/").pop() ?? target;
  const scored = candidates.map((path) => {
    const base = path.split("/").pop() ?? path;
    let score = levenshtein(targetBase.toLowerCase(), base.toLowerCase());
    if (path.toLowerCase().includes(target.toLowerCase())) score -= 3;
    if (base.toLowerCase() === targetBase.toLowerCase()) score -= 5;
    return { path, score };
  });
  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, limit).map((s) => s.path);
}

export function catNumberedLines(content: string, offset = 0, limit = 2000): { text: string; truncated: boolean; totalLines: number } {
  const lines = content.split("\n");
  const totalLines = lines.length;
  const slice = lines.slice(offset, offset + limit);
  const truncated = offset + limit < totalLines;
  const text = slice.map((line, i) => `${String(offset + i + 1).padStart(6)}\t${line}`).join("\n");
  return { text, truncated, totalLines };
}

export const MAX_READ_BYTES = 50 * 1024;
export const MAX_READ_LINES = 2000;
