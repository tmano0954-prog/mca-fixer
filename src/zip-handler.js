export async function loadWorldZip(file, zipLib) {
  const zip = await zipLib.loadAsync(file);
  const entries = Object.keys(zip.files);

  const levelEntry = entries.find(
    (path) => path.endsWith("level.dat") && !path.includes("__MACOSX/")
  );
  const rootPrefix = levelEntry
    ? levelEntry.slice(0, levelEntry.lastIndexOf("level.dat"))
    : "";

  return { zip, rootPrefix, entries };
}

export async function buildRepairedZip(zip, rootPrefix, modifiedFiles, zipLib) {
  for (const [relativePath, data] of Object.entries(modifiedFiles)) {
    zip.file(`${rootPrefix}${relativePath}`, data);
  }
  return await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
    }
                                                 
