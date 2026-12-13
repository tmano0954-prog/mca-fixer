export async function checkLevelDat(zip, rootPrefix, pakoLib) {
  const primary = zip.file(`${rootPrefix}level.dat`);
  const backup = zip.file(`${rootPrefix}level.dat_old`);

  const testEntry = async (entry) => {
    if (!entry) return false;
    try {
      const buf = await entry.async("uint8array");
      pakoLib.ungzip(buf);
      return true;
    } catch {
      return false;
    }
  };

  if (await testEntry(primary)) {
    return { status: "Healthy", levelEntry: primary, backupEntry: backup };
  }
  if (await testEntry(backup)) {
    return { status: "Corrupted (Backup Available)", levelEntry: primary, backupEntry: backup };
  }
  return { status: "Missing / Corrupted", levelEntry: primary, backupEntry: backup };
}

export function getRegionExtensionForVersion(versionObj) {
  return versionObj?.format === "mcregion" ? ".mcr" : ".mca";
}

export function planVersionConversion(sourceFormat, targetVersionObj) {
  const notes = [
    `Target version: ${targetVersionObj.id} (DataVersion ${targetVersionObj.dataVersion})`
  ];
  if (sourceFormat !== targetVersionObj.format) {
    notes.push(`Format shift: ${sourceFormat} -> ${targetVersionObj.format}`);
  }
  if (targetVersionObj.minY < 0) {
    notes.push(`Extended vertical height enabled (${targetVersionObj.minY} to ${targetVersionObj.maxY})`);
  }
  return notes;
}

export function resolveBuildRepairTarget(x, y, z, blockName, mappings, targetVersionId) {
  const trimmed = String(blockName || "").trim();
  const normalizedBlock = trimmed.includes(":") ? trimmed : `minecraft:${trimmed}`;
  const versionRule = mappings?.byVersion?.[targetVersionId] || {};
  const overridden = versionRule.overrides?.[normalizedBlock];

  const rx = Math.floor(x / 512);
  const rz = Math.floor(z / 512);
  const cx = Math.floor(x / 16);
  const cz = Math.floor(z / 16);

  return {
    worldPos: { x, y, z },
    region: {
      rx,
      rz,
      file: `r.${rx}.${rz}`
    },
    chunk: {
      cx,
      cz,
      slotX: ((cx % 32) + 32) % 32,
      slotZ: ((cz % 32) + 32) % 32
    },
    local: {
      lx: ((x % 16) + 16) % 16,
      ly: y,
      lz: ((z % 16) + 16) % 16
    },
    block: overridden ?? normalizedBlock
  };
}
  
