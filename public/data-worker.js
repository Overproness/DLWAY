/* Data Processing Web Worker — CSV/TSV parsing */
importScripts("papaparse.min.js");

function parseCSV(text) {
  const result = Papa.parse(text, { skipEmptyLines: true });
  const [headers, ...dataRows] = result.data;
  const rows = dataRows.map((row) =>
    row.map((cell) => {
      const n = Number(cell);
      return isNaN(n) || cell === "" ? cell : n;
    }),
  );
  return { headers, rows };
}

function parseTSV(text) {
  const result = Papa.parse(text, { delimiter: "\t", skipEmptyLines: true });
  const [headers, ...dataRows] = result.data;
  const rows = dataRows.map((row) =>
    row.map((cell) => {
      const n = Number(cell);
      return isNaN(n) || cell === "" ? cell : n;
    }),
  );
  return { headers, rows };
}

self.onmessage = async (e) => {
  const { type, text, id, operation, headers, rows } = e.data;
  if (type === "index-file") {
    const { file, delimiter } = e.data;
    try {
      const offsets = [0];
      let position = 0;
      let rowCount = 0;
      let inQuote = false;
      const reader = file.stream().getReader();
      const decoder = new TextDecoder();
      let carry = "";
      let carryStartPos = 0;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const text = carry + decoder.decode(value, { stream: true });
        const textStartPos = carryStartPos;

        let lastRealNewlineIdx = -1;
        for (let i = 0; i < text.length; i++) {
          const ch = text[i];
          if (ch === '"') {
            inQuote = !inQuote;
            continue;
          }
          if (ch === "\n" && !inQuote) {
            rowCount++;
            offsets.push(textStartPos + i + 1);
            lastRealNewlineIdx = i;
          }
        }

        carry = lastRealNewlineIdx === -1 ? text : text.slice(lastRealNewlineIdx + 1);
        carryStartPos = lastRealNewlineIdx === -1 ? textStartPos : textStartPos + lastRealNewlineIdx + 1;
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