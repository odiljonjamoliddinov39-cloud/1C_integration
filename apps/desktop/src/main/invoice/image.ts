/** The size of a PNG or JPEG picture from its header (no decoding); null when it is neither or cannot be told. */
export function imageSize(data: Uint8Array): { width: number; height: number } | null {
  // PNG: the IHDR chunk follows the 8-byte signature: width and height are 32-bit big-endian numbers at 16 and 20.
  if (data.length > 24 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  // JPEG: segments of 0xFF marker, length; the start-of-frame segment has the height and the width.
  if (data.length > 4 && data[0] === 0xff && data[1] === 0xd8) {
    let at = 2;
    while (at + 9 < data.length) {
      if (data[at] !== 0xff) {
        at += 1;
        continue;
      }
      const marker = data[at + 1] as number;
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) {
        at += marker === 0xff ? 1 : 2;
        continue;
      }
      const length = ((data[at + 2] as number) << 8) | (data[at + 3] as number);
      const startOfFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
      if (startOfFrame) {
        return {
          height: ((data[at + 5] as number) << 8) | (data[at + 6] as number),
          width: ((data[at + 7] as number) << 8) | (data[at + 8] as number),
        };
      }
      at += 2 + length;
    }
  }
  return null;
}

/** A picture worth reading as an invoice: a page-sized one. A small picture (an icon, a thumbnail) is not one. */
export function couldBeAPage(data: Uint8Array): boolean {
  const size = imageSize(data);
  return size === null || (size.width >= 700 && size.height >= 400);
}
