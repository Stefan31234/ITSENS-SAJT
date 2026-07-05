const csvInput = document.getElementById("csvInput");
const statusEl = document.getElementById("status");
const canvas = document.getElementById("chart");

const timeFromEl = document.getElementById("timeFrom");
const timeToEl = document.getElementById("timeTo");
const applyBtn = document.getElementById("applyRange");
const resetBtn = document.getElementById("resetRange");
const toggleTableBtn = document.getElementById("toggleTable");

const seriesListEl = document.getElementById("seriesList");
const statsContainer = document.getElementById("statsContainer");
const tableContainer = document.getElementById("tableContainer");
const clockEl = document.getElementById("clock");

let chart = null;
let parsedCsv = null;
let seriesState = [];
let tableVisible = true;
let lastFilteredIdx = null;

function pad2(n) {
  return String(n).padStart(2, "0");
}

function tickClock() {
  if (!clockEl) return;
  const d = new Date();
  clockEl.textContent = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}
tickClock();
setInterval(tickClock, 1000);

function setStatus(msg, isError = false) {
  if (!statusEl) return;
  statusEl.textContent = msg || "";
  statusEl.style.color = isError ? "#ffdddd" : "#ffffff";
}

function parseNumberLoose(v) {
  const s = String(v ?? "").trim();
  if (!s) return NaN;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}

function formatSeconds(v) {
  if (!Number.isFinite(v)) return "";
  const rounded = Math.round(v * 100) / 100;
  return String(rounded);
}

function parseCSV(text) {
  const lines = text
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length > 0);

  if (lines.length < 2) throw new Error("CSV nema dovoljno redova.");

  const headers = lines[0].split(",").map(h => h.trim());
  let rows = lines.slice(1).map(line => line.split(",").map(x => x.trim()));

  if (rows.length) {
    const first = (rows[0][0] ?? "").trim();
    const firstNum = parseNumberLoose(first);
    const firstLooksLikeTime = /^(\d{1,2}:\d{2})(?::\d{2})?$/.test(first);
    if (!Number.isFinite(firstNum) && !firstLooksLikeTime) rows = rows.slice(1);
  }

  const rawLabels = rows.map(r => r[0] ?? "");
  const labelSec = rawLabels.map(v => parseNumberLoose(v));

  const dataCols = headers.slice(1).map((_, idx) => {
    const colIndex = idx + 1;
    return rows.map(r => {
      const v = parseNumberLoose(r[colIndex] ?? "");
      return Number.isFinite(v) ? v : null;
    });
  });

  const secsFinite = labelSec.filter(Number.isFinite);
  const minSec = secsFinite.length ? Math.min(...secsFinite) : 0;
  const maxSec = secsFinite.length ? Math.max(...secsFinite) : 0;

  return { headers, labelSec, dataCols, rowsCount: rows.length, minSec, maxSec };
}

function buildSeriesState(headers) {
  const palette = ["#1f77b4", "#ff7f0e", "#2ca02c", "#d62728", "#9467bd", "#8c564b", "#e377c2", "#7f7f7f"];
  seriesState = headers.slice(1).map((h, i) => ({
    name: (h || "").trim(),
    color: palette[i % palette.length],
    checked: true
  }));
}

function buildSeriesUI() {
  seriesListEl.innerHTML = "";
  seriesState.forEach((s, i) => {
    const wrap = document.createElement("div");
    wrap.className = "seriesItem";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = s.checked;

    const color = document.createElement("input");
    color.type = "color";
    color.value = s.color;

    const label = document.createElement("label");
    label.textContent = s.name;

    cb.addEventListener("change", () => {
      seriesState[i].checked = cb.checked;
      renderAllOrFiltered();
    });

    color.addEventListener("input", () => {
      seriesState[i].color = color.value;
      renderAllOrFiltered();
    });

    wrap.appendChild(cb);
    wrap.appendChild(color);
    wrap.appendChild(label);
    seriesListEl.appendChild(wrap);
  });
}

function getCheckedSeriesIndexes() {
  const idx = [];
  for (let i = 0; i < seriesState.length; i++) if (seriesState[i].checked) idx.push(i);
  return idx;
}

function calcStats(values) {
  const nums = values.filter(v => typeof v === "number" && Number.isFinite(v));
  const n = nums.length;
  if (!n) return { n: 0, min: null, max: null, avg: null };
  let min = nums[0], max = nums[0], sum = 0;
  for (const v of nums) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  return { n, min, max, avg: sum / n };
}

function updateStatsPerSeries(filteredIdx) {
  const cards = [];
  seriesState.forEach((s, seriesIdx) => {
    if (!s.checked) return;

    const values = filteredIdx
      ? filteredIdx.map(i => parsedCsv.dataCols[seriesIdx][i])
      : parsedCsv.dataCols[seriesIdx];

    const st = calcStats(values);

    cards.push(`
      <div class="statCard">
        <h4><span class="badge" style="background:${s.color}"></span>${s.name}</h4>
        <div>Min: <b>${st.n ? st.min.toFixed(2) : "—"}</b></div>
        <div>Max: <b>${st.n ? st.max.toFixed(2) : "—"}</b></div>
        <div>Average: <b>${st.n ? st.avg.toFixed(2) : "—"}</b></div>
      </div>
    `);
  });

  statsContainer.innerHTML = cards.length ? `<div class="statsGrid">${cards.join("")}</div>` : "";
}

function buildDatasetsSeconds(filteredIdx, checkedCols) {
  const datasets = [];

  checkedCols.forEach((seriesIdx) => {
    const s = seriesState[seriesIdx];
    const points = [];
    for (const i of filteredIdx) {
      const x = parsedCsv.labelSec[i];
      const y = parsedCsv.dataCols[seriesIdx][i];
      if (!Number.isFinite(x) || y == null) continue;
      points.push({ x, y });
    }

    datasets.push({
      label: s.name,
      data: points,
      borderColor: s.color,
      backgroundColor: s.color,
      pointRadius: 0,
      borderWidth: 2,
      tension: 0.2
    });
  });

  return datasets;
}

function drawChartSeconds(datasets, fromSec, toSec) {
  if (chart) chart.destroy();

  chart = new Chart(canvas, {
    type: "line",
    data: { datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      parsing: false,
      interaction: { mode: "nearest", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: true,
          callbacks: {
            title: (items) => {
              const x = items?.[0]?.raw?.x;
              return `t = ${formatSeconds(Number(x))} s`;
            },
            label: (item) => {
              const name = item.dataset.label || "";
              const y = item.raw?.y;
              const val = (typeof y === "number" && Number.isFinite(y)) ? y.toFixed(2) : "";
              return `${name}: ${val}`;
            }
          }
        }
      },
      scales: {
        x: {
          type: "linear",
          min: fromSec,
          max: toSec,
          ticks: {
            maxTicksLimit: 10,
            callback: (v) => formatSeconds(Number(v))
          }
        }
      }
    }
  });
}

function setupSecondsInputsUX(minSec, maxSec) {
  if (timeFromEl) {
    timeFromEl.type = "number";
    timeFromEl.step = "0.01";
    timeFromEl.min = String(minSec);
    timeFromEl.max = String(maxSec);
    timeFromEl.placeholder = `Od (s)`;
    timeFromEl.value = "";
  }
  if (timeToEl) {
    timeToEl.type = "number";
    timeToEl.step = "0.01";
    timeToEl.min = String(minSec);
    timeToEl.max = String(maxSec);
    timeToEl.placeholder = `Do (s)`;
    timeToEl.value = "";
  }
}

function getRangeSecondsFromInputs(minSec, maxSec) {
  const fromRaw = String(timeFromEl?.value ?? "").trim();
  const toRaw = String(timeToEl?.value ?? "").trim();

  if (!fromRaw && !toRaw) return { fromSec: null, toSec: null };

  const fromN = fromRaw ? parseNumberLoose(fromRaw) : null;
  const toN = toRaw ? parseNumberLoose(toRaw) : null;

  if (fromN != null && !Number.isFinite(fromN)) throw new Error(`Od: unesi broj sekundi (${formatSeconds(minSec)}–${formatSeconds(maxSec)}).`);
  if (toN != null && !Number.isFinite(toN)) throw new Error(`Do: unesi broj sekundi (${formatSeconds(minSec)}–${formatSeconds(maxSec)}).`);

  const fromSec = (fromN == null) ? minSec : fromN;
  const toSec = (toN == null) ? maxSec : toN;

  if (fromSec < minSec || fromSec > maxSec) throw new Error(`Od: mora biti u opsegu ${formatSeconds(minSec)}–${formatSeconds(maxSec)} s.`);
  if (toSec < minSec || toSec > maxSec) throw new Error(`Do: mora biti u opsegu ${formatSeconds(minSec)}–${formatSeconds(maxSec)} s.`);
  if (fromSec > toSec) throw new Error("Greška: Od ne sme biti veće od Do.");

  return { fromSec, toSec };
}

function buildFilteredIndexesBySeconds(fromSec, toSec) {
  const idx = [];
  for (let i = 0; i < parsedCsv.labelSec.length; i++) {
    const sec = parsedCsv.labelSec[i];
    if (!Number.isFinite(sec)) continue;
    if (sec >= fromSec && sec <= toSec) idx.push(i);
  }
  return idx;
}

function renderTable(filteredIdx) {
  const rowIdx = filteredIdx ?? [...Array(parsedCsv.rowsCount).keys()];
  const checkedCols = getCheckedSeriesIndexes();

  const headerCells = [
    `<th class="timeCol">Time (s)</th>`,
    ...checkedCols.map((colIndex) => {
      const color = seriesState[colIndex].color;
      const name = seriesState[colIndex].name;
      return `<th class="colMark" style="border-left-color:${color}">${name}</th>`;
    })
  ].join("");

  const bodyRows = rowIdx.map((r) => {
    const cells = [
      `<td class="timeCol">${formatSeconds(parsedCsv.labelSec[r])}</td>`,
      ...checkedCols.map((colIndex) => {
        const color = seriesState[colIndex].color;
        const v = parsedCsv.dataCols[colIndex][r];
        const out = (v === null || v === undefined) ? "" : String(v);
        return `<td class="colMark" style="border-left-color:${color}">${out}</td>`;
      })
    ].join("");
    return `<tr>${cells}</tr>`;
  }).join("");

  const shown = rowIdx.length;

  tableContainer.innerHTML = `
    <div class="tableHead">
      <div><b>Tabela podataka</b></div>
      <div class="hint">Prikazano: ${shown}</div>
    </div>
    <div class="tableScroll">
      <table>
        <thead><tr>${headerCells}</tr></thead>
        <tbody>${bodyRows}</tbody>
      </table>
    </div>
  `;
}

function renderAllOrFiltered() {
  if (!parsedCsv) return;

  let filteredIdx;

  try {
    const { fromSec, toSec } = getRangeSecondsFromInputs(parsedCsv.minSec, parsedCsv.maxSec);
    if (fromSec != null && toSec != null) filteredIdx = buildFilteredIndexesBySeconds(fromSec, toSec);
    else filteredIdx = [...Array(parsedCsv.rowsCount).keys()];
    setStatus("");

    lastFilteredIdx = filteredIdx;

    const checkedCols = getCheckedSeriesIndexes();
    const datasets = buildDatasetsSeconds(filteredIdx, checkedCols);

    const xMin = (fromSec == null) ? parsedCsv.minSec : fromSec;
    const xMax = (toSec == null) ? parsedCsv.maxSec : toSec;

    drawChartSeconds(datasets, xMin, xMax);
    updateStatsPerSeries(filteredIdx);

    if (tableVisible) {
      renderTable(filteredIdx);
      tableContainer.classList.remove("hidden");
    } else {
      tableContainer.classList.add("hidden");
    }
  } catch (e) {
    setStatus(e?.message || "Greška u opsegu.", true);
  }
}

async function loadCsvText(text, labelForStatus) {
  try {
    parsedCsv = parseCSV(text);

    buildSeriesState(parsedCsv.headers);
    buildSeriesUI();

    if (applyBtn) applyBtn.disabled = false;
    if (resetBtn) resetBtn.disabled = false;
    if (toggleTableBtn) toggleTableBtn.disabled = false;

    setupSecondsInputsUX(parsedCsv.minSec, parsedCsv.maxSec);

    setStatus(`Učitano: ${labelForStatus}`);
    renderAllOrFiltered();
  } catch (err) {
    console.error(err);
    setStatus(err?.message || "Greška pri učitavanju CSV.", true);
  }
}

csvInput?.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const text = await file.text();
  loadCsvText(text, file.name);
});

applyBtn?.addEventListener("click", () => renderAllOrFiltered());

resetBtn?.addEventListener("click", () => {
  if (timeFromEl) timeFromEl.value = "";
  if (timeToEl) timeToEl.value = "";
  renderAllOrFiltered();
});

toggleTableBtn?.addEventListener("click", () => {
  if (!parsedCsv) return;
  tableVisible = !tableVisible;

  if (tableVisible) {
    toggleTableBtn.textContent = "Sakrij tabelu";
    renderTable(lastFilteredIdx ?? [...Array(parsedCsv.rowsCount).keys()]);
    tableContainer.classList.remove("hidden");
  } else {
    toggleTableBtn.textContent = "Tabela";
    tableContainer.classList.add("hidden");
  }
});

if (toggleTableBtn) toggleTableBtn.textContent = "Sakrij tabelu";

fetch("data.CSV")
  .then(res => {
    if (!res.ok) throw new Error(`Ne mogu da učitam data.CSV (HTTP ${res.status})`);
    return res.text();
  })
  .then(text => loadCsvText(text, "data.CSV"))
  .catch(err => {
    console.error(err);
    setStatus(err?.message || "Greška pri automatskom učitavanju CSV.", true);
  });
