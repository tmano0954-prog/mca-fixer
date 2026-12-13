export function scanAndRepairRegion(arrayBuffer, pakoLib) {
  const bytes = new Uint8Array(arrayBuffer);
  if (bytes.length < 8192) {
    return {
      repairedBuffer: arrayBuffer,
      corruptChunks: 0,
      totalChunks: 0,
      truncated: true
    };
  }

  const view = new DataView(arrayBuffer);
  const outBytes = new Uint8Array(arrayBuffer.slice(0));
  const outView = new DataView(outBytes.buffer);

  let corruptChunks = 0;
  let totalChunks = 0;

  for (let i = 0; i < 1024; i++) {
    const headerOffset = i * 4;
    const rawEntry = view.getUint32(headerOffset, false);
    const sectorOffset = rawEntry >>> 8;
    const sectorCount = rawEntry & 0xff;

    if (sectorOffset === 0 && sectorCount === 0) continue;
    totalChunks++;

    const byteOffset = sectorOffset * 4096;
    const byteSpan = sectorCount * 4096;

    let isValid = byteOffset >= 8192 && byteOffset + byteSpan <= bytes.length + 4096;

    if (isValid && byteOffset + 5 <= bytes.length) {
      const payloadLength = view.getUint32(byteOffset, false);
      const compressionType = bytes[byteOffset + 4];
      const payloadStart = byteOffset + 5;
      const payloadEnd = payloadStart + payloadLength - 1;

      if (payloadLength <= 1 || payloadEnd > bytes.length) {
        isValid = false;
      } else {
        try {
          const slice = bytes.subarray(payloadStart, payloadEnd);
          if (compressionType === 2) {
            pakoLib.inflate(slice);
          } else if (compressionType === 1) {
            pakoLib.ungzip(slice);
          } else {
            isValid = false;
          }
        } catch {
          isValid = false;
        }
      }
    } else {
      isValid = false;
    }

    if (!isValid) {
      corruptChunks++;
      outView.setUint32(headerOffset, 0, false);
    }
  }

  return {
    repairedBuffer: outBytes.buffer,
    corruptChunks,
    totalChunks,
    truncated: false
  };
}
  
