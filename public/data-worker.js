/* Data Processing Web Worker — CSV/TSV parsing and preprocessing off main thread */

function parseCSV(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return { headers: [], rows: [] };

  function splitCSVLine(line) {
    const result = [];
    let inQuote = false;
    let current = "";
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { inQuote = !inQuote; continue; }
      if (ch === "," && !inQuote) { result.push(current.trim()); current = ""; continue; }
      current += ch;
    }
    result.push(current.trim());
    return result;
  }

  const headers = splitCSVLine(lines[0]);
  const rows = lines.slice(1, 201).map(line =>
    splitCSVLine(line).map(cell => {
      const n = Number(cell);
      return isNaN(n) || cell === "" ? cell : n;
    })
  );
  return { headers, rows };
}

function parseTSV(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return { headers: [], rows: [] };
  const headers = lines[0].split("\t").map(h => h.trim());
  const rows = lines.slice(1, 201).map(line =>
    line.split("\t").map(cell => {
      const n = Number(cell.trim());
      return isNaN(n) || cell.trim() === "" ? cell.trim() : n;
    })
  );
  return { headers, rows };
}

function preprocess(operation, headers, rows) {
  let newHeaders = [...headers];
  let newRows = rows.map(r => [...r]);

  if (operation === "Fill Missing Values") {
    for (let col = 0; col < newHeaders.length; col++) {
      const numericVals = newRows.map(r => r[col]).filter(v => v !== "NaN" && !isNaN(Number(v))).map(Number);
      const mean = numericVals.length > 0 ? Math.round(numericVals.reduce((a, b) => a + b, 0) / numericVals.length) : 0;
      for (let row = 0; row < newRows.length; row++) {
        if (newRows[row][col] === "NaN") newRows[row][col] = mean;
      }
    }
  }

  if (operation === "Normalize") {
    for (let col = 0; col < newHeaders.length; col++) {
      if (newHeaders[col] === "label") continue;
      const nums = newRows.map(r => Number(r[col])).filter(n => !isNaN(n));
      const max = Math.max(...nums, 1);
      for (let row = 0; row < newRows.length; row++) {
        const v = Number(newRows[row][col]);
        if (!isNaN(v)) newRows[row][col] = Number((v / max).toFixed(3));
      }
    }
  }

  if (operation === "One-Hot Encode") {
    const labelIdx = newHeaders.indexOf("label");
    if (labelIdx >= 0) {
      const uniqueLabels = [...new Set(newRows.map(r => Number(r[labelIdx])))].sort((a, b) => a - b);
      const newCols = uniqueLabels.map(l => "label_" + l);
      newHeaders = [...newHeaders.filter((_, i) => i !== labelIdx), ...newCols];
      newRows = newRows.map(r => {
        const label = Number(r[labelIdx]);
        const row = r.filter((_, i) => i !== labelIdx);
        return [...row, ...uniqueLabels.map(l => l === label ? 1 : 0)];
      });
    }
  }

  if (operation === "Tokenize") {
    if (!newHeaders.includes("text_tokens")) {
      newHeaders = [...newHeaders, "text", "text_tokens"];
      newRows = newRows.map((r, i) => [...r, "sample_" + i, "[101, " + (1000 + i) + ", 102]"]);
    }
  }

  return { headers: newHeaders, rows: newRows };
}

self.onmessage = (e) => {
  const { type, text, id, operation, headers, rows } = e.data;

  try {
    if (type === "parse-csv") {
      const data = parseCSV(text);
      self.postMessage({ type: "result", id, data });
    } else if (type === "parse-tsv") {
      const data = parseTSV(text);
      self.postMessage({ type: "result", id, data });
    } else if (type === "preprocess") {
      const data = preprocess(operation, headers, rows);
      self.postMessage({ type: "result", id, data });
    }
  } catch (err) {
    self.postMessage({ type: "error", id, text: String(err) });
  }
};

self.postMessage({ type: "ready" });
