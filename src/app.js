import { loadWorldZip, buildRepairedZip } from "./zip-handler.js";
import { scanAndRepairRegion } from "./region-scanner.js";
import {
  checkLevelDat,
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

async function handleFile(file) {
  if (!file || !file.name.toLowerCase().endsWith(".zip")) {
    alert("Please select a .zip archive of your Minecraft world.");
    return;
  }

  resetDownload();
  logOutput.textContent = "";
  progressBar.value = 0;

  const { zip, rootPrefix, entries } = await loadWorldZip(file, window.JSZip);
  const levelInfo = await checkLevelDat(zip, rootPrefix, window.pako);

  const regionPaths = entries.filter(
    (path) => path.startsWith(rootPrefix) && (path.endsWith(".mca") || path.endsWith(".mcr"))
  );

  let totalCorrupt = 0;
  const scannedRegions = [];

  for (let i = 0; i < regionPaths.length; i++) {
    const path = regionPaths[i];
    const buf = await zip.file(path).async("arraybuffer");
    const scan = scanAndRepairRegion(buf, window.pako);
    totalCorrupt += scan.corruptChunks;
    scannedRegions.push({ path, scan });
    progressBar.value = Math.round(((i + 1) / Math.max(regionPaths.length, 1)) * 50);
  }

  const detectedExt = regionPaths.some((path) => path.endsWith(".mcr")) ? "mcregion" : "anvil";
  currentSession = {
    file,
    zip,
    rootPrefix,
    levelInfo,
    scannedRegions,
    detectedExt
  };

  document.getElementById("diag-world-name").textContent =
    rootPrefix.replace(/\/$/, "") || file.name.replace(/\.zip$/i, "");
  document.getElementById("diag-version").textContent =
    detectedExt === "mcregion" ? "1.0–1.1 (McRegion)" : "1.2.1+ (Anvil)";

  const lvlBadge = document.getElementById("diag-level-status");
  lvlBadge.textContent = levelInfo.status;
  lvlBadge.className = `badge ${levelInfo.status === "Healthy" ? "ok" : "warn"}`;

  document.getElementById("diag-regions").textContent = String(regionPaths.length);

  const corruptBadge = document.getElementById("diag-corrupt");
  corruptBadge.textContent = String(totalCorrupt);
  corruptBadge.className = `badge ${totalCorrupt === 0 ? "ok" : "bad"}`;

  diagnosticCard.classList.remove("hidden");
  convertCard.classList.remove("hidden");
  log(`Scan complete: ${regionPaths.length} region files checked, ${totalCorrupt} corrupted chunks found.`);
}

// Helper you can call when patching a specific x, y, z build spot with a chosen block
export function prepareCoordinateFix(x, y, z, blockName) {
  const targetVersionId = targetSelect.value || versions[0]?.id || "1.21.11";
  return resolveBuildRepairTarget(x, y, z, blockName, blockMappings, targetVersionId);
}

repairBtn.addEventListener("click", async () => {
  if (!currentSession) return;

  repairBtn.disabled = true;
  resetDownload();
  progressBar.value = 50;

  try {
    const targetVersionObj = versions.find((v) => v.id === targetSelect.value) || versions[0];
    const modifiedFiles = {};
    const notes = planVersionConversion(currentSession.detectedExt, targetVersionObj);
    notes.forEach((note) => log(note));

    if (currentSession.levelInfo.status.startsWith("Corrupted") && currentSession.levelInfo.backupEntry) {
      const backupBytes = await currentSession.levelInfo.backupEntry.async("uint8array");
      modifiedFiles["level.dat"] = backupBytes;
      log("Restored level.dat from level.dat_old.");
    }

    const ext = getRegionExtensionForVersion(targetVersionObj);
    for (let i = 0; i < currentSession.scannedRegions.length; i++) {
      const { path, scan } = currentSession.scannedRegions[i];
      const relPath = path.slice(currentSession.rootPrefix.length).replace(/\.(mca|mcr)$/, ext);
      modifiedFiles[relPath] = scan.repairedBuffer;

      if (scan.corruptChunks > 0) {
        log(`Cleared ${scan.corruptChunks} corrupted chunk(s) in ${relPath} for clean regeneration.`);
      }

      progressBar.value = 50 + Math.round(((i + 1) / Math.max(currentSession.scannedRegions.length, 1)) * 50);
    }

    const outBlob = await buildRepairedZip(
      currentSession.zip,
      currentSession.rootPrefix,
      modifiedFiles,
      window.JSZip
    );

    activeDownloadUrl = URL.createObjectURL(outBlob);
    const baseName = currentSession.file.name.replace(/\.zip$/i, "");
    const fileName = `${baseName}_fixed_${targetVersionObj.id}.zip`;

    downloadLink.href = activeDownloadUrl;
    downloadLink.download = fileName;
    downloadBox.classList.remove("hidden");
    log(`Ready! Click "Download Uncorrupted World (.zip)" to save ${fileName}.`);
  } finally {
    repairBtn.disabled = false;
  }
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
  
