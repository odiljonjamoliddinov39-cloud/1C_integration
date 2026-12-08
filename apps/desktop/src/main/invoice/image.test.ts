import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { readAttachments } from "../attachments.js";
import { couldBeAPage, imageSize } from "./image.js";
import type { Ocr } from "./ocr.js";

const fixture = (name: string) => new Uint8Array(readFileSync(join(__dirname, "fixtures", name)));

/** A JPEG header of the given size (a start-of-frame segment only): enough to tell its size. */
const jpeg = (width: number, height: number) =>
  new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0x00,
    0x04,
    0x00,
    0x00,
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    0x01,
    0x01,
    0x11,
    0x00,
  ]);

describe("the size of a picture, from its header", () => {
  it("is read for a PNG and a JPEG, and unknown for anything else", () => {
    const png = imageSize(fixture("invoice-clean.png"));
    expect(png?.width).toBeGreaterThan(1000);
    expect(imageSize(jpeg(1600, 1200))).toEqual({ width: 1600, height: 1200 });
    expect(
      imageSize(
        new Uint8Array([
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25,
        ]),
      ),
    ).toBeNull();
  });

  it("makes a small picture (an icon, a thumbnail) not worth reading as a page", () => {
    expect(couldBeAPage(jpeg(1600, 1200))).toBe(true);
    expect(couldBeAPage(jpeg(120, 120))).toBe(false);
    expect(couldBeAPage(jpeg(1600, 200))).toBe(false);
  });
});

describe("how many pictures of a message are read as invoices", () => {
  it("is the first three; the rest, and the small ones, go to the model as they are", async () => {
    let calls = 0;
    const ocr: Ocr = async () => {
      calls += 1;
      return null;
    };
    const files = [
      ...[1, 2, 3, 4, 5].map((n) => ({ name: `p${n}.jpg`, data: jpeg(1600, 1200) })),
      { name: "icon.jpg", data: jpeg(64, 64) },
    ];
    const got = await readAttachments(files, undefined, ocr);
    expect(calls).toBe(3);
    expect(got.blocks.filter((b) => b.type === "image")).toHaveLength(6);
  });
});
