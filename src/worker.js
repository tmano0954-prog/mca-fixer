importScripts(
  "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js",
  "https://cdn.jsdelivr.net/npm/pako@2.1.0/dist/pako.min.js"
);

let modulesPromise = null;

function getModules() {
  if (!modulesPromise) {
    modulesPromise = Promise.all([
      import("./zip-handler.js"),
      import("./region-scanner.js")
    ]).then(([zipMod, regionMod]) => ({
      loadWorldZip: zipMod.loadWorldZip,
      buildRepairedZip: zipMod.buildRepairedZip,
      scanAndRepairRegion: regionMod.scanAndRepairRegion
    }));
  }
  return modulesPromise;
}

function testGzipEntry(entry, pakoLib) {
  if (!entry) return Promise.resolve(false);
  return entry
    .async("uint8array")
    .then((buf) => {
      pakoLib.ungzip(buf);
      return true;
    })
    .catch(() => false);
}

async function inspectLevelDat(zip, rootPrefix, pakoLib) {
  const primary = zip.file(`${rootPrefix}level.dat`);
  const backup = zip.file(`${rootPrefix}level.dat_old`);

  if (await testGzipEntry(primary, pakoLib)) {
    return { status: "Healthy", hasBackup: Boolean(backup) };
  }
  if (await testGzipEntry(backup, pakoLib)) {
    return { status: "Corrupted (Backup Available)", hasBackup: true };
  }
  return { status: "Missing / Corrupted", hasBackup: Boolean(backup) };
}

let activeZip = null;
let activeRootPrefix = "";

self.onmessage = async (event) => {
  const { type, payload } = event.data || {};
  const { loadWorldZip, buildRepairedZip, scanAndRepairRegion } = await getModules();
  const zipLib = self.JSZip;
  const pakoLib = self.pako;

  try {
    if (type === "scan") {
      const { file } = payload;
      const { zip, rootPrefix, entries } = await loadWorldZip(file, zipLib);
      activeZip = zip;
      activeRootPrefix = rootPrefix;

      const levelInfo = await inspectLevelDat(zip, rootPrefix, pakoLib);
      const regionPaths = entries.filter(
        (path) => path.startsWith(rootPrefix) && (path.endsWith(".mca") || path.endsWith(".mcr"))
      );

      let totalCorrupt = 0;
      const scannedRegions = [];
      const transferBuffers = [];

      for (let i = 0; i < regionPaths.length; i++) {
        const path = regionPaths[i];
        const rawBuf = await zip.file(path).async("arraybuffer");
        const scan = scanAndRepairRegion(rawBuf, pakoLib);
        totalCorrupt += scan.corruptChunks;

        scannedRegions.push({
          path,
          repairedBuffer: scan.repairedBuffer,
          corruptChunks: scan.corruptChunks,
          totalChunks: scan.totalChunks,
          truncated: scan.truncated
        });
        transferBuffers.push(scan.repairedBuffer);

        const percent = Math.round(((i + 1) / Math.max(regionPaths.length, 1)) * 50);
        self.postMessage({ type: "progress", value: percent });
      }

      const detectedExt = regionPaths.some((path) => path.endsWith(".mcr")) ? "mcregion" : "anvil";

      self.postMessage(
        {
          type: "scan-complete",
          data: {
            rootPrefix,
            entries,
            levelInfo,
            regionCount: regionPaths.length,
            totalCorrupt,
            detectedExt,
            scannedRegions
          }
        },
        transferBuffers
      );
    } else if (type === "build") {
      if (!activeZip) {
        throw new Error("No world archive loaded in worker.");
      }

      const { targetExt, shouldRestoreLevelDat, scannedRegions } = payload;
      const modifiedFiles = {};
      const logs = [];

      if (shouldRestoreLevelDat) {
        const backupEntry = activeZip.file(`${activeRootPrefix}level.dat_old`);
        if (backupEntry) {
          modifiedFiles["level.dat"] = await backupEntry.async("uint8array");
          logs.push("Restored level.dat from level.dat_old.");
        }
      }

      for (let i = 0; i < scannedRegions.length; i++) {
        const item = scannedRegions[i];
        const relPath = item.path.slice(activeRootPrefix.length).replace(/\.(mca|mcr)$/, targetExt);
        modifiedFiles[relPath] = item.repairedBuffer;

        if (item.corruptChunks > 0) {
          logs.push(`Cleared ${item.corruptChunks} corrupted chunk(s) in ${relPath} for clean regeneration.`);
        }

        const percent = 50 + Math.round(((i + 1) / Math.max(scannedRegions.length, 1)) * 50);
        self.postMessage({ type: "progress", value: percent });
      }

      const outBlob = await buildRepairedZip(activeZip, activeRootPrefix, modifiedFiles, zipLib);
      self.postMessage({
        type: "build-complete",
        data: { blob: outBlob, logs }
      });
    }
  } catch (err) {
    self.postMessage({
      type: "error",
      message: err instanceof Error ? err.message : String(err)
    });
  }
};
      
