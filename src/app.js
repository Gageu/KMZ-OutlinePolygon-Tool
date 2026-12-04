/**
 * Main browser application controller connecting KMZ/KML upload, layer filtering,
 * real-time bounding polygon optimization, interactive Canvas preview, and KML/GeoJSON export.
 */

import { METERS_PER_FOOT, formatArea, formatDistance } from './geo.js';
import { parseKmlDocuments, parseKmlText } from './kmlParser.js';
import { generateGeoJson, generateKml } from './kmlWriter.js';
import { MapCanvas } from './mapCanvas.js';
import { MAX_VERTICES, OptimizerSession } from './polygonOptimizer.js';
import { SAMPLES } from './samples.js';
import { generateShapefileZip } from './shapefileWriter.js';
import { extractKmz, isZipBytes } from './zip.js';

const state = {
  sourceName: '',
  isKmz: false,
  kmlFileNames: [],
  otherFiles: [],
  features: [],
  folders: [],
  stats: null,
  warnings: [],

  // Filter state
  includeTypes: {
    line: true,
    polygon: true,
    point: false,
    overlay: false,
  },
  ignoreHidden: true,
  enabledFolders: new Set(),
  includedFeatures: [],
  excludedFeatures: [],

  // Optimization settings
  mode: 'concave',
  targetK: 12,
  bufferValue: 15, // in current unitSystem (ft or m)
  unitSystem: 'imperial',
  outputName: 'Project Site Bounding Polygon',

  // Output
  result: null,
};

// DOM References
const els = {
  fileInput: document.getElementById('fileInput'),
  heroFileInput: document.getElementById('heroFileInput'),
  dropZoneMini: document.getElementById('dropZoneMini'),
  heroDropZone: document.getElementById('heroDropZone'),
  viewport: document.getElementById('viewport'),
  emptyState: document.getElementById('emptyState'),
  dragOverlay: document.getElementById('dragOverlay'),
  fileNameLabel: document.getElementById('fileNameLabel'),
  fileMetaLabel: document.getElementById('fileMetaLabel'),
  warningsBox: document.getElementById('warningsBox'),

  btnSampleMenu: document.getElementById('btnSampleMenu'),
  sampleDropdown: document.getElementById('sampleDropdown'),
  btnLoadFirstSample: document.getElementById('btnLoadFirstSample'),

  modeConcave: document.getElementById('modeConcave'),
  modeConvex: document.getElementById('modeConvex'),
  modeHelpText: document.getElementById('modeHelpText'),
  vertexSlider: document.getElementById('vertexSlider'),
  vertexInput: document.getElementById('vertexInput'),
  presetChips: [...document.querySelectorAll('.chip[data-k]')],

  bufferSlider: document.getElementById('bufferSlider'),
  bufferInput: document.getElementById('bufferInput'),
  unitFt: document.getElementById('unitFt'),
  unitM: document.getElementById('unitM'),
  outputNameInput: document.getElementById('outputNameInput'),

  kmzInventoryText: document.getElementById('kmzInventoryText'),
  includedCountBadge: document.getElementById('includedCountBadge'),
  chkLines: document.getElementById('chkLines'),
  chkPolygons: document.getElementById('chkPolygons'),
  chkPoints: document.getElementById('chkPoints'),
  chkOverlays: document.getElementById('chkOverlays'),
  cntLines: document.getElementById('cntLines'),
  cntPolygons: document.getElementById('cntPolygons'),
  cntPoints: document.getElementById('cntPoints'),
  cntOverlays: document.getElementById('cntOverlays'),
  chkIgnoreHidden: document.getElementById('chkIgnoreHidden'),
  cntHidden: document.getElementById('cntHidden'),
  folderListWrap: document.getElementById('folderListWrap'),
  folderList: document.getElementById('folderList'),
  btnFoldersAll: document.getElementById('btnFoldersAll'),
  btnFoldersNone: document.getElementById('btnFoldersNone'),

  verificationBadge: document.getElementById('verificationBadge'),
  metricArea: document.getElementById('metricArea'),
  metricAreaSub: document.getElementById('metricAreaSub'),
  metricPerimeter: document.getElementById('metricPerimeter'),
  metricVertices: document.getElementById('metricVertices'),
  metricClearance: document.getElementById('metricClearance'),
  metricClearanceSub: document.getElementById('metricClearanceSub'),
  metricSavings: document.getElementById('metricSavings'),
  metricSavingsSub: document.getElementById('metricSavingsSub'),

  btnDownloadShp: document.getElementById('btnDownloadShp'),
  btnDownloadKml: document.getElementById('btnDownloadKml'),
  btnCopyKml: document.getElementById('btnCopyKml'),
  btnPreviewKml: document.getElementById('btnPreviewKml'),
  btnDownloadGeoJson: document.getElementById('btnDownloadGeoJson'),

  mapCanvasEl: document.getElementById('mapCanvas'),
  mapBusyBanner: document.getElementById('mapBusyBanner'),
  mapBusyText: document.getElementById('mapBusyText'),
  mapToolbar: document.getElementById('mapToolbar'),
  mapLegend: document.getElementById('mapLegend'),
  legendGhost: document.getElementById('legendGhost'),
  coordReadout: document.getElementById('coordReadout'),
  btnFit: document.getElementById('btnFit'),
  btnZoomIn: document.getElementById('btnZoomIn'),
  btnZoomOut: document.getElementById('btnZoomOut'),
  btnToggleLabels: document.getElementById('btnToggleLabels'),
  btnToggleGhost: document.getElementById('btnToggleGhost'),
  btnToggleExcluded: document.getElementById('btnToggleExcluded'),
  btnToggleBasemap: document.getElementById('btnToggleBasemap'),

  previewModal: document.getElementById('previewModal'),
  modalBackdrop: document.getElementById('modalBackdrop'),
  btnCloseModal: document.getElementById('btnCloseModal'),
  kmlPreviewCode: document.getElementById('kmlPreviewCode'),
  btnModalCopy: document.getElementById('btnModalCopy'),
  btnModalDownload: document.getElementById('btnModalDownload'),
};

const map = new MapCanvas(els.mapCanvasEl, {
  onHoverCoords: (lat, lon) => {
    els.coordReadout.textContent = `Lat ${lat.toFixed(5)}, Lon ${lon.toFixed(5)}`;
  },
});

window.addEventListener('resize', () => map.resize());

/* ============================================================================
 * File & Sample Loading
 * ========================================================================== */

async function loadFile(file) {
  if (!file) return;
  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    if (isZipBytes(bytes)) {
      const { kmlFiles, otherFiles } = await extractKmz(bytes);
      const parsed = parseKmlDocuments(kmlFiles);
      applyLoadedDataset({
        sourceName: file.name,
        isKmz: true,
        kmlFileNames: kmlFiles.map((f) => f.name),
        otherFiles,
        parsed,
      });
    } else {
      const text = new TextDecoder('utf-8').decode(bytes);
      const parsed = parseKmlText(text, file.name);
      applyLoadedDataset({
        sourceName: file.name,
        isKmz: false,
        kmlFileNames: [file.name],
        otherFiles: [],
        parsed,
      });
    }
  } catch (err) {
    showLoadError(err instanceof Error ? err.message : String(err));
  }
}

function loadSample(sampleId) {
  const sample = SAMPLES.find((s) => s.id === sampleId);
  if (!sample) return;
  const parsed = parseKmlText(sample.kmlText, sample.fileName);
  applyLoadedDataset({
    sourceName: sample.fileName,
    isKmz: false,
    kmlFileNames: [sample.fileName],
    otherFiles: [],
    parsed,
  });
}

function showLoadError(message) {
  els.warningsBox.classList.remove('hidden');
  els.warningsBox.innerHTML = `<ul><li>${escapeHtml(message)}</li></ul>`;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function applyLoadedDataset({
  sourceName,
  isKmz,
  kmlFileNames,
  otherFiles,
  parsed,
}) {
  state.sourceName = sourceName;
  state.isKmz = isKmz;
  state.kmlFileNames = kmlFileNames;
  state.otherFiles = otherFiles;
  state.features = parsed.features;
  state.folders = parsed.folders;
  state.stats = parsed.stats;
  state.warnings = parsed.warnings;

  // Smart default type filters: Lines & Polygons ON; Points/Overlays ON only if no lines/polygons
  const hasLinesOrPolys =
    parsed.stats.line > 0 || parsed.stats.polygon > 0;
  state.includeTypes = {
    line: parsed.stats.line > 0 || hasLinesOrPolys,
    polygon: parsed.stats.polygon > 0 || hasLinesOrPolys,
    point: !hasLinesOrPolys && parsed.stats.point > 0,
    overlay: !hasLinesOrPolys && parsed.stats.point === 0 && parsed.stats.overlay > 0,
  };
  state.ignoreHidden = true;
  state.enabledFolders = new Set(parsed.folders.map((f) => f.id));

  const baseName = sourceName.replace(/\.(kmz|kml)$/i, '');
  state.outputName = `${baseName} Bounding Polygon`;
  els.outputNameInput.value = state.outputName;

  // Reveal map UI
  els.emptyState.classList.add('hidden');
  els.mapToolbar.classList.remove('hidden');
  els.mapLegend.classList.remove('hidden');
  map.resize();

  renderLoadedMetadata();
  refreshFeatures(true);
}

function renderLoadedMetadata() {
  const s = state.stats;
  els.fileNameLabel.textContent = state.sourceName;

  const assetNote =
    state.otherFiles.length > 0
      ? ` · ${state.otherFiles.length} embedded asset(s)`
      : '';
  els.fileMetaLabel.textContent = `${state.isKmz ? 'KMZ Archive' : 'KML Document'} · ${s.total} feature(s), ${s.totalVertices.toLocaleString()} coordinates${assetNote}`;

  // Warnings
  if (state.warnings.length > 0) {
    els.warningsBox.classList.remove('hidden');
    els.warningsBox.innerHTML = `<ul>${state.warnings
      .map((w) => `<li>${escapeHtml(w)}</li>`)
      .join('')}</ul>`;
  } else {
    els.warningsBox.classList.add('hidden');
    els.warningsBox.innerHTML = '';
  }

  // KMZ Inventory explanation
  const parts = [];
  if (state.isKmz) {
    parts.push(
      `Inside this KMZ: ${state.kmlFileNames.length} KML file(s) (${state.kmlFileNames.join(', ')})`
    );
    if (state.otherFiles.length > 0) {
      parts.push(
        `${state.otherFiles.length} non-KML file(s) such as icons/overlays (ignored for boundary calculation)`
      );
    }
  } else {
    parts.push(`Parsed ${s.total} geometry feature(s) from ${state.sourceName}.`);
  }
  els.kmzInventoryText.textContent = parts.join('. ');

  // Type counters & checkboxes
  els.cntLines.textContent = s.line;
  els.cntPolygons.textContent = s.polygon;
  els.cntPoints.textContent = s.point;
  els.cntOverlays.textContent = s.overlay;
  els.cntHidden.textContent = s.hidden;

  els.chkLines.checked = state.includeTypes.line;
  els.chkPolygons.checked = state.includeTypes.polygon;
  els.chkPoints.checked = state.includeTypes.point;
  els.chkOverlays.checked = state.includeTypes.overlay;
  els.chkIgnoreHidden.checked = state.ignoreHidden;

  // Folder list
  if (state.folders.length > 1 || (state.folders.length === 1 && state.folders[0].id !== 'Root')) {
    els.folderListWrap.classList.remove('hidden');
    els.folderList.innerHTML = '';
    for (const folder of state.folders) {
      const row = document.createElement('div');
      row.className = 'folder-item';
      const label = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = state.enabledFolders.has(folder.id);
      cb.addEventListener('change', () => {
        if (cb.checked) state.enabledFolders.add(folder.id);
        else state.enabledFolders.delete(folder.id);
        refreshFeatures(false);
      });
      const text = document.createElement('span');
      text.textContent = folder.id;
      text.title = folder.id;
      label.appendChild(cb);
      label.appendChild(text);

      const count = document.createElement('span');
      count.className = 'folder-count';
      count.textContent = `${folder.featureCount}`;

      row.appendChild(label);
      row.appendChild(count);
      els.folderList.appendChild(row);
    }
  } else {
    els.folderListWrap.classList.add('hidden');
  }
}

/* ============================================================================
 * Filtering, Optimization & Rendering
 * ========================================================================== */

function getFilteredFeatures() {
  const included = [];
  const excluded = [];
  for (const f of state.features) {
    const typeOk = !!state.includeTypes[f.type];
    const visOk = !state.ignoreHidden || f.visible;
    const folderOk =
      state.folders.length === 0 || state.enabledFolders.has(f.folderId);
    if (typeOk && visOk && folderOk) {
      included.push(f);
    } else {
      excluded.push(f);
    }
  }
  return { included, excluded };
}

function getBufferMeters() {
  return state.unitSystem === 'imperial'
    ? state.bufferValue * METERS_PER_FOOT
    : state.bufferValue;
}

/* ============================================================================
 * Web Worker + Latest-Wins Request Coalescing (with Sync Fallback)
 * ========================================================================== */

let worker = null;
let localSession = null;
let featureEpoch = 0;
let nextRequestId = 1;
let inFlightCompute = false;
let inFlightReqId = 0;
let pendingCompute = false;
let currentFeatureMinReqId = 0;
let busyTimer = null;

function setBusyStatus(stageText) {
  if (busyTimer) {
    clearTimeout(busyTimer);
    busyTimer = null;
  }
  els.mapBusyText.textContent = stageText;
  els.mapBusyBanner.classList.remove('hidden');
  els.verificationBadge.className = 'verify-pill busy';
  els.verificationBadge.innerHTML = `<span class="spinner" aria-hidden="true"></span><span>${escapeHtml(stageText)}</span>`;
}

function scheduleBusyIndicator(stageText = 'Calculating polygon…') {
  if (busyTimer) clearTimeout(busyTimer);
  busyTimer = setTimeout(() => {
    busyTimer = null;
    if (inFlightCompute) {
      setBusyStatus(stageText);
    }
  }, 80);
}

function clearBusyIndicator() {
  if (busyTimer) {
    clearTimeout(busyTimer);
    busyTimer = null;
  }
  els.mapBusyBanner.classList.add('hidden');
}

function initWorker() {
  if (typeof Worker === 'undefined') return null;
  try {
    const w = new Worker(new URL('./optimizerWorker.js', import.meta.url), {
      type: 'module',
    });
    w.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.type === 'featuresReady') {
        return;
      }
      if (msg.type === 'progress') {
        if (msg.requestId >= currentFeatureMinReqId && inFlightCompute) {
          if (busyTimer) {
            // Still under 80 ms, update message for when timer fires
            els.mapBusyText.textContent = msg.stage;
          } else {
            setBusyStatus(msg.stage);
          }
        }
        return;
      }
      if (msg.type === 'result') {
        if (msg.requestId === inFlightReqId) {
          inFlightCompute = false;
        }
        if (msg.requestId >= currentFeatureMinReqId) {
          clearBusyIndicator();
          applyComputeResult(msg.result);
        }
        if (pendingCompute && !inFlightCompute) {
          pendingCompute = false;
          dispatchCompute();
        }
        return;
      }
      if (msg.type === 'error') {
        if (msg.requestId === inFlightReqId) {
          inFlightCompute = false;
        }
        if (msg.requestId >= currentFeatureMinReqId) {
          clearBusyIndicator();
          renderEmptyResult(msg.message || 'Optimization error.');
        }
        if (pendingCompute && !inFlightCompute) {
          pendingCompute = false;
          dispatchCompute();
        }
      }
    };
    w.onerror = () => {
      // Fallback cleanly to in-thread OptimizerSession (e.g. if opened via file://)
      worker = null;
      inFlightCompute = false;
      clearBusyIndicator();
      if (state.includedFeatures.length > 0) {
        try {
          localSession = new OptimizerSession(state.includedFeatures);
          dispatchCompute();
        } catch (err) {
          renderEmptyResult(err instanceof Error ? err.message : String(err));
        }
      }
    };
    return w;
  } catch {
    return null;
  }
}

worker = initWorker();

function refreshFeatures(fitView = false) {
  if (state.features.length === 0) return;

  const { included, excluded } = getFilteredFeatures();
  state.includedFeatures = included;
  state.excludedFeatures = excluded;
  els.includedCountBadge.textContent = `${included.length} / ${state.features.length}`;

  if (included.length === 0) {
    state.result = null;
    localSession = null;
    inFlightCompute = false;
    pendingCompute = false;
    clearBusyIndicator();
    currentFeatureMinReqId = nextRequestId++;
    if (worker) {
      worker.postMessage({
        type: 'setFeatures',
        requestId: currentFeatureMinReqId,
        features: [],
      });
    }
    map.setData({
      includedFeatures: [],
      excludedFeatures: excluded,
      polygonWgs84: null,
      convexGhostWgs84: null,
    });
    if (fitView) map.fitToBounds();
    renderEmptyResult('No features match the current layer filters.');
    return;
  }

  // Render input lines immediately so large files appear on map right away
  map.setData({
    includedFeatures: included,
    excludedFeatures: excluded,
    polygonWgs84: null,
    convexGhostWgs84: null,
  });
  map.setOptions({ unitSystem: state.unitSystem });
  if (fitView) map.fitToBounds();

  featureEpoch++;
  currentFeatureMinReqId = nextRequestId++;
  inFlightCompute = false;
  pendingCompute = false;

  if (worker) {
    worker.postMessage({
      type: 'setFeatures',
      requestId: currentFeatureMinReqId,
      features: included,
    });
    dispatchCompute();
  } else {
    try {
      localSession = new OptimizerSession(included);
      dispatchCompute();
    } catch (err) {
      clearBusyIndicator();
      renderEmptyResult(err instanceof Error ? err.message : String(err));
    }
  }
}

let rafQueued = false;
function scheduleCompute() {
  if (state.includedFeatures.length === 0) return;
  if (!worker) {
    if (rafQueued) return;
    rafQueued = true;
    requestAnimationFrame(() => {
      rafQueued = false;
      dispatchCompute();
    });
    return;
  }
  if (inFlightCompute) {
    pendingCompute = true;
    return;
  }
  dispatchCompute();
}

function dispatchCompute() {
  if (state.includedFeatures.length === 0) return;
  const params = {
    mode: state.mode,
    targetK: state.targetK,
    bufferMeters: getBufferMeters(),
  };

  if (worker) {
    const reqId = nextRequestId++;
    inFlightCompute = true;
    inFlightReqId = reqId;
    scheduleBusyIndicator(`Optimizing ${params.targetK}-vertex polygon…`);
    worker.postMessage({
      type: 'compute',
      requestId: reqId,
      ...params,
    });
  } else if (localSession) {
    try {
      const res = localSession.compute(params);
      clearBusyIndicator();
      applyComputeResult(res);
    } catch (err) {
      clearBusyIndicator();
      renderEmptyResult(err instanceof Error ? err.message : String(err));
    }
  }
}

function applyComputeResult(res) {
  state.result = res;

  const showGhost =
    state.mode === 'concave' &&
    !res.usedConvexFallback &&
    res.savingsPercent >= 0.5;

  els.legendGhost.classList.toggle('hidden', !showGhost);

  map.setData({
    includedFeatures: state.includedFeatures,
    excludedFeatures: state.excludedFeatures,
    polygonWgs84: res.ringWgs84,
    convexGhostWgs84: showGhost ? res.convexRingWgs84 : null,
  });
  map.setOptions({ unitSystem: state.unitSystem });

  renderResultStats(res);
}

function renderEmptyResult(msg) {
  els.verificationBadge.className = 'verify-pill warn';
  els.verificationBadge.textContent = msg;
  els.metricArea.textContent = '—';
  els.metricAreaSub.textContent = '';
  els.metricPerimeter.textContent = '—';
  els.metricVertices.textContent = '0 vertices';
  els.metricClearance.textContent = '—';
  els.metricSavings.textContent = '—';
  els.btnDownloadShp.disabled = true;
  els.btnDownloadKml.disabled = true;
  els.btnCopyKml.disabled = true;
  els.btnPreviewKml.disabled = true;
  els.btnDownloadGeoJson.disabled = true;
}

function renderResultStats(res) {
  const v = res.verification;
  if (v.valid) {
    els.verificationBadge.className = 'verify-pill ok';
    const fallbackNote =
      state.mode === 'concave' && res.usedConvexFallback
        ? ' (convex hull minimal)'
        : '';
    const msNote = Number.isFinite(res.computeMs)
      ? ` · ${Math.max(1, Math.round(res.computeMs))} ms`
      : '';
    els.verificationBadge.textContent = `✓ 100% Contained · ${v.vertexCount} vertices · 0 crossings${fallbackNote}${msNote}`;
  } else {
    els.verificationBadge.className = 'verify-pill error';
    els.verificationBadge.textContent = `Warning: ${v.containedSegments}/${v.totalSegments} segments contained`;
  }

  const areaFmt = formatArea(res.areaSqMeters, state.unitSystem);
  els.metricArea.textContent = areaFmt.primary;
  els.metricAreaSub.textContent = areaFmt.secondary;

  els.metricPerimeter.textContent = formatDistance(res.perimeterMeters, state.unitSystem);
  els.metricVertices.textContent =
    state.mode === 'concave' &&
    res.maxDetailVertices !== null &&
    res.maxDetailVertices < res.targetK
      ? `${v.vertexCount} vertices (tightest fit)`
      : `${v.vertexCount} of ${res.targetK} max vertices`;

  els.metricClearance.textContent = formatDistance(v.minClearance, state.unitSystem);
  els.metricClearanceSub.textContent =
    res.requestedBufferMeters === 0 ? '5 cm safety margin' : 'min buffer clearance';

  if (state.mode === 'concave' && res.savingsPercent >= 0.5) {
    els.metricSavings.textContent = `−${res.savingsPercent.toFixed(1)}%`;
    els.metricSavingsSub.textContent = 'smaller than convex';
  } else if (state.mode === 'convex') {
    els.metricSavings.textContent = 'Convex';
    els.metricSavingsSub.textContent = 'minimal convex k-gon';
  } else {
    els.metricSavings.textContent = '0%';
    els.metricSavingsSub.textContent = 'convex is already tight';
  }

  els.btnDownloadShp.disabled = false;
  els.btnDownloadKml.disabled = false;
  els.btnCopyKml.disabled = false;
  els.btnPreviewKml.disabled = false;
  els.btnDownloadGeoJson.disabled = false;
}

/* ============================================================================
 * UI Event Listeners
 * ========================================================================== */

// File inputs & Drag/Drop
els.fileInput.addEventListener('change', (e) => {
  loadFile(e.target.files?.[0]);
  e.target.value = '';
});
els.heroFileInput.addEventListener('change', (e) => {
  loadFile(e.target.files?.[0]);
  e.target.value = '';
});
els.dropZoneMini.addEventListener('click', () => els.fileInput.click());
els.dropZoneMini.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    els.fileInput.click();
  }
});

function wireDropTarget(target, overClass) {
  target.addEventListener('dragover', (e) => {
    e.preventDefault();
    target.classList.add(overClass);
  });
  target.addEventListener('dragleave', () => {
    target.classList.remove(overClass);
  });
  target.addEventListener('drop', (e) => {
    e.preventDefault();
    target.classList.remove(overClass);
    const file = e.dataTransfer?.files?.[0];
    if (file) loadFile(file);
  });
}

wireDropTarget(els.dropZoneMini, 'drag-over');
wireDropTarget(els.heroDropZone, 'drag-over');

// Global viewport drag & drop
let dragDepth = 0;
els.viewport.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  if (state.features.length > 0) {
    els.dragOverlay.classList.remove('hidden');
  }
});
els.viewport.addEventListener('dragover', (e) => e.preventDefault());
els.viewport.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    els.dragOverlay.classList.add('hidden');
  }
});
els.viewport.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  els.dragOverlay.classList.add('hidden');
  const file = e.dataTransfer?.files?.[0];
  if (file) loadFile(file);
});

// Sample dropdown menu
for (const sample of SAMPLES) {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'dropdown-item';
  item.innerHTML = `<div class="dropdown-item-title">${escapeHtml(sample.label)}</div><div class="dropdown-item-desc">${escapeHtml(sample.description)}</div>`;
  item.addEventListener('click', () => {
    els.sampleDropdown.classList.add('hidden');
    loadSample(sample.id);
  });
  els.sampleDropdown.appendChild(item);
}

els.btnSampleMenu.addEventListener('click', (e) => {
  e.stopPropagation();
  els.sampleDropdown.classList.toggle('hidden');
});
document.addEventListener('click', () => {
  els.sampleDropdown.classList.add('hidden');
});
els.btnLoadFirstSample.addEventListener('click', () => loadSample(SAMPLES[0].id));

// Mode toggle
function setMode(mode) {
  state.mode = mode;
  els.modeConcave.classList.toggle('active', mode === 'concave');
  els.modeConvex.classList.toggle('active', mode === 'convex');
  els.modeHelpText.textContent =
    mode === 'concave'
      ? 'Traces the shape of corridors, L-shapes, and multi-wing sites for smaller area.'
      : 'Finds the minimum-area convex k-gon (rubber-band shape) enclosing all selected lines.';
  scheduleCompute();
}
els.modeConcave.addEventListener('click', () => setMode('concave'));
els.modeConvex.addEventListener('click', () => setMode('convex'));

// Vertex count controls (supports up to 1000 vertices)
function setTargetK(val) {
  const clamped = Math.max(3, Math.min(MAX_VERTICES, Math.round(Number(val) || 3)));
  state.targetK = clamped;
  els.vertexInput.value = clamped;
  els.vertexSlider.value = Math.min(Number(els.vertexSlider.max), clamped);
  for (const chip of els.presetChips) {
    chip.classList.toggle('active', Number(chip.dataset.k) === clamped);
  }
  scheduleCompute();
}

els.vertexSlider.addEventListener('input', (e) => setTargetK(e.target.value));
els.vertexInput.addEventListener('input', (e) => {
  const v = Number(e.target.value);
  if (Number.isFinite(v) && v >= 3 && v <= MAX_VERTICES) setTargetK(v);
});
els.vertexInput.addEventListener('blur', () => setTargetK(els.vertexInput.value));
for (const chip of els.presetChips) {
  chip.addEventListener('click', () => setTargetK(chip.dataset.k));
}

// Buffer & unit controls
function setBufferValue(val) {
  const clamped = Math.max(0, Math.min(10000, Number(val) || 0));
  state.bufferValue = clamped;
  els.bufferInput.value = Math.round(clamped * 10) / 10;
  els.bufferSlider.value = Math.min(Number(els.bufferSlider.max), clamped);
  scheduleCompute();
}

els.bufferSlider.addEventListener('input', (e) => setBufferValue(e.target.value));
els.bufferInput.addEventListener('input', (e) => {
  const v = Number(e.target.value);
  if (Number.isFinite(v) && v >= 0) setBufferValue(v);
});

function setUnitSystem(nextUnit) {
  if (state.unitSystem === nextUnit) return;
  const meters = getBufferMeters();
  state.unitSystem = nextUnit;
  els.unitFt.classList.toggle('active', nextUnit === 'imperial');
  els.unitM.classList.toggle('active', nextUnit === 'metric');
  if (nextUnit === 'imperial') {
    els.bufferSlider.max = '200';
    setBufferValue(Math.round(meters / METERS_PER_FOOT));
  } else {
    els.bufferSlider.max = '100';
    setBufferValue(Math.round(meters));
  }
  if (state.result) renderResultStats(state.result);
  map.setOptions({ unitSystem: state.unitSystem });
}

els.unitFt.addEventListener('click', () => setUnitSystem('imperial'));
els.unitM.addEventListener('click', () => setUnitSystem('metric'));

els.outputNameInput.addEventListener('input', (e) => {
  state.outputName = e.target.value;
});

// Type & folder filters
els.chkLines.addEventListener('change', (e) => {
  state.includeTypes.line = e.target.checked;
  refreshFeatures(false);
});
els.chkPolygons.addEventListener('change', (e) => {
  state.includeTypes.polygon = e.target.checked;
  refreshFeatures(false);
});
els.chkPoints.addEventListener('change', (e) => {
  state.includeTypes.point = e.target.checked;
  refreshFeatures(false);
});
els.chkOverlays.addEventListener('change', (e) => {
  state.includeTypes.overlay = e.target.checked;
  refreshFeatures(false);
});
els.chkIgnoreHidden.addEventListener('change', (e) => {
  state.ignoreHidden = e.target.checked;
  refreshFeatures(false);
});

els.btnFoldersAll.addEventListener('click', () => {
  state.enabledFolders = new Set(state.folders.map((f) => f.id));
  renderLoadedMetadata();
  refreshFeatures(false);
});
els.btnFoldersNone.addEventListener('click', () => {
  state.enabledFolders.clear();
  renderLoadedMetadata();
  refreshFeatures(false);
});

// Map toolbar
els.btnFit.addEventListener('click', () => map.fitToBounds());
els.btnZoomIn.addEventListener('click', () => map.zoomBy(1.45));
els.btnZoomOut.addEventListener('click', () => map.zoomBy(1 / 1.45));
els.btnToggleLabels.addEventListener('click', () => {
  const next = !map.showVertexNumbers;
  map.setOptions({ showVertexNumbers: next });
  els.btnToggleLabels.classList.toggle('active', next);
});
els.btnToggleGhost.addEventListener('click', () => {
  const next = !map.showConvexGhost;
  map.setOptions({ showConvexGhost: next });
  els.btnToggleGhost.classList.toggle('active', next);
});
els.btnToggleExcluded.addEventListener('click', () => {
  const next = !map.showExcluded;
  map.setOptions({ showExcluded: next });
  els.btnToggleExcluded.classList.toggle('active', next);
});
els.btnToggleBasemap.addEventListener('click', () => {
  if (!map.showBasemap) {
    const ok = window.confirm(
      'Enable optional OpenStreetMap background tiles?\n\nYour KMZ file and polygon NEVER leave your browser, but enabling the street basemap will fetch map tile images for the current viewport from tile.openstreetmap.org.'
    );
    if (!ok) return;
  }
  const next = !map.showBasemap;
  map.setOptions({ showBasemap: next });
  els.btnToggleBasemap.classList.toggle('active', next);
  els.btnToggleBasemap.textContent = next ? 'Basemap: On' : 'Basemap: Off';
});

// Export actions
function downloadBlob(data, filename, mime) {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getDownloadBaseName() {
  return (state.outputName || 'bounding_polygon')
    .trim()
    .replace(/[^\w\-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'bounding_polygon';
}

// Lazy export builders (computed on-demand on click so slider drags stay instantaneous)
function buildKmlText() {
  if (!state.result) return '';
  const res = state.result;
  const bufDisplay = formatDistance(res.effectiveBufferMeters, state.unitSystem);
  return generateKml({
    name: state.outputName.trim() || 'Project Site Bounding Polygon',
    description: `Generated locally from ${state.sourceName}`,
    ringWgs84: res.ringWgs84,
    stats: {
      areaSqMeters: res.areaSqMeters,
      perimeterMeters: res.perimeterMeters,
      bufferDisplay: bufDisplay,
    },
  });
}

function buildGeoJsonText() {
  if (!state.result) return '';
  const res = state.result;
  return generateGeoJson({
    name: state.outputName.trim() || 'Project Site Bounding Polygon',
    ringWgs84: res.ringWgs84,
    stats: {
      areaSqMeters: res.areaSqMeters,
      perimeterMeters: res.perimeterMeters,
    },
  });
}

function buildShapefileZip() {
  if (!state.result) return null;
  const res = state.result;
  return generateShapefileZip({
    name: state.outputName.trim() || 'Project Site Bounding Polygon',
    ringWgs84: res.ringWgs84,
    stats: {
      areaSqMeters: res.areaSqMeters,
    },
  });
}

els.btnDownloadShp.addEventListener('click', () => {
  const shpZip = buildShapefileZip();
  if (!shpZip) return;
  downloadBlob(shpZip.bytes, shpZip.fileName, 'application/zip');
});

els.btnDownloadKml.addEventListener('click', () => {
  const kmlText = buildKmlText();
  if (!kmlText) return;
  downloadBlob(
    kmlText,
    `${getDownloadBaseName()}.kml`,
    'application/vnd.google-earth.kml+xml'
  );
});

els.btnDownloadGeoJson.addEventListener('click', () => {
  const geoJsonText = buildGeoJsonText();
  if (!geoJsonText) return;
  downloadBlob(
    geoJsonText,
    `${getDownloadBaseName()}.geojson`,
    'application/geo+json'
  );
});

async function copyKmlToClipboard(btn) {
  const kmlText = buildKmlText();
  if (!kmlText) return;
  try {
    await navigator.clipboard.writeText(kmlText);
    const orig = btn.textContent;
    btn.textContent = 'Copied!';
    setTimeout(() => {
      btn.textContent = orig;
    }, 1500);
  } catch {
    openPreviewModal();
  }
}

els.btnCopyKml.addEventListener('click', () => copyKmlToClipboard(els.btnCopyKml));
els.btnModalCopy.addEventListener('click', () => copyKmlToClipboard(els.btnModalCopy));
els.btnModalDownload.addEventListener('click', () => els.btnDownloadKml.click());

function openPreviewModal() {
  const kmlText = buildKmlText();
  if (!kmlText) return;
  els.kmlPreviewCode.textContent = kmlText;
  els.previewModal.classList.remove('hidden');
}

els.btnPreviewKml.addEventListener('click', openPreviewModal);
els.btnCloseModal.addEventListener('click', () => els.previewModal.classList.add('hidden'));
els.modalBackdrop.addEventListener('click', () => els.previewModal.classList.add('hidden'));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    els.previewModal.classList.add('hidden');
  }
});
