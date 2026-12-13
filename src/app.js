import {
  getRegionExtensionForVersion,
  planVersionConversion,
  resolveBuildRepairTarget
} from "./version-converter.js";

const worldInput = document.getElementById("world-input");
const dropzone = document.getElementById("dropzone");
const diagnosticCard = document.getElementById("diagnostic-card");
const convertCard = document.getElementById("convert-card");
const targetSelect = document.getElementById("target-version");
const repairBtn = document.getElementById("repair-btn");
const progressBar = document.getElementById("progress-bar");
const logOutput = document.getElementById("log-output");
const downloadBox = document.getElementById("download-box");
const downloadLink = document.getElementById("download-link");

const worker = new Worker(new URL("./worker.js", import.meta.url));

let versions = [];
let blockMappings = null;
let currentSession = null;
let activeDownloadUrl = null;

function log(message) {
  logOutput.textContent += `${message}\n`;
  logOutput.scrollTop = logOutput.scrollHeight;
}

function resetDownload() {
  downloadBox.classList.add("hidden");
  downloadLink.removeAttribute("href");
  if (activeDownloadUrl) {
    URL.revokeObjectURL(activeDownloadUrl);
    activeDownloadUrl = null;
  }
}

async function initData() {
  const [versionsRes, mappingsRes] = await Promise.all([
    fetch("data/versions.json"),
    fetch("data/block-mappings.json")
  ]);

  versions = await versionsRes.json();
  blockMappings = await mappingsRes.json();

  const groups = new Map();
  for (const v of versions) {
    if (!groups.has(v.era)) {
      const optgroup = document.createElement("optgroup");
      optgroup.label = v.era;
      groups.set(v.era, optgroup);
      targetSelect.appendChild(optgroup);
    }
    const option = document.createElement("option");
    option.value = v.id;
    option.textContent = v.id;
    groups.get(v.era).appendChild(option);
  }
}

worker.onmessage = (event) => {
  const { type, value, data, message } = event.data || {};

  if (type === "progress") {
    progressBar.value = value;
    return;
  }

  if (type === "error") {
    repairBtn.disabled = false;
    log(`Error: ${message}`);
    alert(`World processing failed: ${message}`);
    return;
  }

  if (type === "scan-complete") {
    const {
      rootPrefix,
      levelInfo,
      regionCount,
      totalCorrupt,
      detectedExt,
      scannedRegions
    } = data;

    currentSession = {
      ...currentSession,
      rootPrefix,
      levelInfo,
      scannedRegions,
      detectedExt
    };

    document.getElementById("diag-world-name").textContent =
      rootPrefix.replace(/\/$/, "") || currentSession.file.name.replace(/\.zip$/i, "");
    document.getElementById("diag-version").textContent =
      detectedExt === "mcregion" ? "1.0–1.1 (McRegion)" : "1.2.1+ (Anvil)";

    const lvlBadge = document.getElementById("diag-level-status");
    lvlBadge.textContent = levelInfo.status;
    lvlBadge.className = `badge ${levelInfo.status === "Healthy" ? "ok" : "warn"}`;

    document.getElementById("diag-regions").textContent = String(regionCount);

    const corruptBadge = document.getElementById("diag-corrupt");
    corruptBadge.textContent = String(totalCorrupt);
    corruptBadge.className = `badge ${totalCorrupt === 0 ? "ok" : "bad"}`;

    diagnosticCard.classList.remove("hidden");
    convertCard.classList.remove("hidden");
    log(`Scan complete: ${regionCount} region files checked, ${totalCorrupt} corrupted chunks found.`);
    return;
  }

  if (type === "build-complete") {
    const { blob, logs } = data;
    logs.forEach((entry) => log(entry));

    activeDownloadUrl = URL.createObjectURL(blob);
    const baseName = currentSession.file.name.replace(/\.zip$/i, "");
    const targetVersionId = currentSession.pendingTargetVersionId || "fixed";
    const fileName = `${baseName}_fixed_${targetVersionId}.zip`;

    downloadLink.href = activeDownloadUrl;
    downloadLink.download = fileName;
    downloadBox.classList.remove("hidden");
    repairBtn.disabled = false;
    log(`Ready! Click "Download Uncorrupted World (.zip)" to save ${fileName}.`);
  }
};

function handleFile(file) {
  if (!file || !file.name.toLowerCase().endsWith(".zip")) {
    alert("Please select a .zip archive of your Minecraft world.");
    return;
  }

  resetDownload();
  logOutput.textContent = "";
  progressBar.value = 0;
  currentSession = { file };

  log(`Scanning ${file.name} in background worker...`);
  worker.postMessage({
    type: "scan",
    payload: { file }
  });
}

// Helper for resolving exact X/Y/Z build coordinates and block overrides
export function prepareCoordinateFix(x, y, z, blockName) {
  const targetVersionId = targetSelect.value || versions[0]?.id || "1.21.11";
  return resolveBuildRepairTarget(x, y, z, blockName, blockMappings, targetVersionId);
}

repairBtn.addEventListener("click", () => {
  if (!currentSession || !currentSession.scannedRegions) return;

  repairBtn.disabled = true;
  resetDownload();
  progressBar.value = 50;

  const targetVersionObj = versions.find((v) => v.id === targetSelect.value) || versions[0];
  currentSession.pendingTargetVersionId = targetVersionObj.id;

  const notes = planVersionConversion(currentSession.detectedExt, targetVersionObj);
  notes.forEach((note) => log(note));

  const targetExt = getRegionExtensionForVersion(targetVersionObj);
  const shouldRestoreLevelDat =
    currentSession.levelInfo.status.startsWith("Corrupted") &&
    Boolean(currentSession.levelInfo.hasBackup);

  // Clone scannedRegions payload so buffers remain valid if user runs another export
  const regionsPayload = currentSession.scannedRegions.map((item) => ({
    path: item.path,
    repairedBuffer: item.repairedBuffer.slice(0),
    corruptChunks: item.corruptChunks
  }));

  worker.postMessage(
    {
      type: "build",
      payload: {
        targetExt,
        shouldRestoreLevelDat,
        scannedRegions: regionsPayload
      }
    },
    regionsPayload.map((r) => r.repairedBuffer)
  );
});

worldInput.addEventListener("change", (e) => handleFile(e.target.files[0]));
dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropzone.classList.add("dragover");
});
dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropzone.classList.remove("dragover");
  handleFile(e.dataTransfer.files[0]);
});

initData();
