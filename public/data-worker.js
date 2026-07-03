/* Data Processing Web Worker — CSV/TSV parsing */

function parseCSV(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return { headers: [], rows: [] };

  function splitCSVLine(line) {
    const result = [];
    let inQuote = false;
    let current = "";
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuote = !inQuote;
        continue;
      }
      if (ch === "," && !inQuote) {
        result.push(current.trim());
        current = "";
        continue;
      }
      current += ch;
    }
    result.push(current.trim());
    return result;
  }

  const headers = splitCSVLine(lines[0]);
  const rows = lines.slice(1).map((line) =>
    splitCSVLine(line).map((cell) => {
      const n = Number(cell);
      return isNaN(n) || cell === "" ? cell : n;
    }),
  );
  return { headers, rows };
}

function parseTSV(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return { headers: [], rows: [] };
  const headers = lines[0].split("\t").map((h) => h.trim());
  const rows = lines.slice(1).map((line) =>
    line.split("\t").map((cell) => {
      const n = Number(cell.trim());
      return isNaN(n) || cell.trim() === "" ? cell.trim() : n;
    }),
  );
  return { headers, rows };
}

self.onmessage = async (e) => {
  const { type, text, id, operation, headers, rows } = e.data;
  if (type === "index-file") {
    const { file, delimiter } = e.data; // File is structured-cloneable, transfers without copy
    try {
      const offsets = [0];
      let position = 0;
      let rowCount = 0;
      const reader = file.stream().getReader();
      const decoder = new TextDecoder();
      let carry = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const text = carry + decoder.decode(value, { stream: true });
        const textStartPos = position - carry.length; // true file byte offset where `text` begins
        let idx = 0;
        while ((idx = text.indexOf("\n", idx)) !== -1) {
          rowCount++;
          offsets.push(textStartPos + idx + 1);
          idx++;
        }
        // keep any partial last line as carry for the next chunk
        const lastNewline = text.lastIndexOf("\n");
        carry = lastNewline === -1 ? text : text.slice(lastNewline + 1);
        position += value.length;
        if (rowCount % 50000 === 0) {
          self.postMessage({ type: "progress", id, rowsIndexed: rowCount });
        }
      }
      self.postMessage({
        type: "result",
        id,
        data: { offsets, totalRows: rowCount },
      });
    } catch (err) {
      self.postMessage({ type: "error", id, text: String(err) });
    }
    return;
  }
  try {
    if (type === "parse-csv") {
      const data = parseCSV(text);
      self.postMessage({ type: "result", id, data });
    } else if (type === "parse-tsv") {
      const data = parseTSV(text);
      self.postMessage({ type: "result", id, data });
    }
  } catch (err) {
    self.postMessage({ type: "error", id, text: String(err) });
  }
};

self.postMessage({ type: "ready" });
