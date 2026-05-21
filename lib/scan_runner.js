"use strict";

const https = require("https");
const http = require("http");

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36";

const EXTENSIONS = ["jpg", "webp", "png", "jpeg"];
const IMAGE_START_DEFAULT = 1;
const REQUEST_TIMEOUT_MS = 15000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function chapterNumbersFromUrls(chapterUrls) {
  function extractChapterNumber(url) {
    const patterns = [
      /chapter-(\d+)/i,
      /chapter_(\d+)/i,
      /ch-(\d+)/i,
      /ch_(\d+)/i,
    ];
    for (const pattern of patterns) {
      const match = url.match(pattern);
      if (match) return Number(match[1]);
    }
    return null;
  }

  return [
    ...new Set(
      chapterUrls
        .map(extractChapterNumber)
        .filter((n) => Number.isInteger(n))
    ),
  ].sort((a, b) => a - b);
}

function checkUrlExistsHttps(url) {
  return new Promise((resolve) => {
    const client = url.startsWith("https:") ? https : http;
    const options = {
      method: "HEAD",
      headers: {
        "User-Agent": DEFAULT_UA,
        Referer: "https://manhwaclan.com/",
        Accept:
          "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
      },
    };
    const req = client.request(url, options, (res) => {
      if (res.statusCode === 200 || res.statusCode === 206) {
        res.resume();
        return resolve(true);
      }
      res.resume();
      resolve(false);
    });
    req.on("error", () => resolve(false));
    req.setTimeout(REQUEST_TIMEOUT_MS, () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

async function checkUrlExists(url) {
  try {
    const res = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      headers: {
        "User-Agent": DEFAULT_UA,
        Referer: "https://manhwaclan.com/",
        Accept: "image/avif,image/webp,image/apng,*/*;q=0.8",
      },
    });

    if (res.status === 200 || res.status === 206) return true;

    if (res.status === 405 || res.status === 403 || res.status === 501) {
      const r2 = await fetch(url, {
        method: "GET",
        redirect: "follow",
        headers: {
          "User-Agent": DEFAULT_UA,
          Referer: "https://manhwaclan.com/",
          Range: "bytes=0-0",
          Accept: "*/*",
        },
      });
      return r2.status === 200 || r2.status === 206;
    }

    return false;
  } catch {
    return checkUrlExistsHttps(url);
  }
}

function sanitizeCdnSegment(raw, fallback) {
  const t = String(raw ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "");
  return t || fallback;
}

/**
 * cdnFormat:
 *   "classic"  → chapter_N/ch_N_M.ext      (manhwaclan.com хуучин format)
 *   "padded"   → chapter-NNN/MMM.ext        (manhwaepisodes.com format, default)
 */
function buildImageUrl(params) {
  const {
    cdnBase,
    chapterNumber,
    imageIndex,
    ext,
    folderChapterOffset,
    fileChapterOffset,
    folderSegmentPrefix,
    fileImagePrefix,
    cdnFormat,
  } = params;
  const base = String(cdnBase).replace(/\/+$/, "");
  const fmt = cdnFormat || "padded";

  if (fmt === "classic") {
    const folderChapterNumber = chapterNumber + (folderChapterOffset ?? -1);
    const fileChapterNumber = chapterNumber + (fileChapterOffset ?? 0);
    const folderSeg = sanitizeCdnSegment(folderSegmentPrefix, "chapter");
    const fileSeg = sanitizeCdnSegment(fileImagePrefix, "ch");
    return `${base}/${folderSeg}_${folderChapterNumber}/${fileSeg}_${fileChapterNumber}_${imageIndex}.${ext}`;
  }

  // "padded": chapter-001/002.jpg  (manhwaepisodes.com)
  const pad3 = (n) => String(n).padStart(3, "0");
  return `${base}/chapter-${pad3(chapterNumber)}/${pad3(imageIndex)}.${ext}`;
}

/**
 * @param opts.chapterUrls {string[]}
 * @param opts.cdnBase зөвхөн https://c3.../manga_XXX (дуусахгүй /chapter)
 * @param opts.onProgress? (msg: {phase,chapterNumber?,imageIndex?,url?,hit?:boolean,text?:string}) => void
 */
async function runCdnScan(opts) {
  const chapterUrls = opts.chapterUrls;
  const cdnBase = String(opts.cdnBase || "").trim().replace(/\/+$/, "");
  const cdnFormat = opts.cdnFormat || "padded";

  const folderChapterOffset =
    opts.folderChapterOffset != null
      ? Number(opts.folderChapterOffset)
      : -1;
  const fileChapterOffset =
    opts.fileChapterOffset != null ? Number(opts.fileChapterOffset) : 0;

  const imageStart =
    opts.imageStart != null ? Number(opts.imageStart) : IMAGE_START_DEFAULT;
  const maxImagesPerChapter =
    opts.maxImagesPerChapter != null ? Number(opts.maxImagesPerChapter) : 300;
  const stopAfterConsecutiveMiss =
    opts.stopAfterConsecutiveMiss != null
      ? Number(opts.stopAfterConsecutiveMiss)
      : 10;

  const folderSegmentPrefix = sanitizeCdnSegment(
    opts.folderSegmentPrefix ?? process.env.CDN_CHAPTER_FOLDER_PREFIX,
    "chapter"
  );
  const fileImagePrefix = sanitizeCdnSegment(
    opts.fileImagePrefix ?? process.env.CDN_IMAGE_FILE_PREFIX,
    "ch"
  );

  const delayMs = opts.delayMs != null ? Number(opts.delayMs) : 0;
  const signal = opts.signal;
  const onProgress = opts.onProgress || (() => {});

  if (!cdnBase.startsWith("http")) {
    throw new Error("CDN суурь (cdnBase) URL байх ёстой.");
  }

  const chapterNums = chapterNumbersFromUrls(chapterUrls);
  if (!chapterNums.length) {
    throw new Error('Chapter тоо URLs дотор олдсонгүй (жишээ: .../chapter-1/).');
  }

  onProgress({ phase: "start", text: `${chapterNums.length} chapter (${chapterNums[0]}…${chapterNums[chapterNums.length - 1]})` });

  /** Эхний зурагийн URL таарч байгаа эсэх */
  let testWarn = "";
  const testUrl = buildImageUrl({
    cdnBase,
    chapterNumber: chapterNums[0],
    imageIndex: imageStart,
    ext: "jpg",
    folderChapterOffset,
    fileChapterOffset,
    folderSegmentPrefix,
    fileImagePrefix,
    cdnFormat,
  });
  const testOk = await checkUrlExists(testUrl);
  if (!testOk) {
    testWarn = `CDN/offset таарахгүй байж болно — шалгалт URL: ${testUrl}`;
    onProgress({ phase: "warning", text: testWarn });
  }

  const found = [];
  const missing = [];

  for (let c = 0; c < chapterNums.length; c++) {
    if (signal?.aborted) throw new Error("Цуцлагдсан");
    const chapterNumber = chapterNums[c];
    onProgress({
      phase: "chapter_start",
      chapterNumber,
      text: `[${c + 1}/${chapterNums.length}] chapter-${chapterNumber}`,
    });

    let consecutiveMissingIndexes = 0;

    for (let imageIndex = imageStart; imageIndex <= maxImagesPerChapter; imageIndex++) {
      if (signal?.aborted) throw new Error("Цуцлагдсан");

      let hitUrl = null;
      for (const ext of EXTENSIONS) {
        const candidate = buildImageUrl({
          cdnBase,
          chapterNumber,
          imageIndex,
          ext,
          folderChapterOffset,
          fileChapterOffset,
          folderSegmentPrefix,
          fileImagePrefix,
          cdnFormat,
        });
        const exists = await checkUrlExists(candidate);
        if (exists) {
          hitUrl = candidate;
          break;
        }
        if (delayMs > 0) await sleep(delayMs);
      }

      if (hitUrl) {
        found.push(hitUrl);
        consecutiveMissingIndexes = 0;
        onProgress({
          phase: "hit",
          chapterNumber,
          imageIndex,
          url: hitUrl,
          hit: true,
          foundTotal: found.length,
        });
      } else {
        const sample = buildImageUrl({
          cdnBase,
          chapterNumber,
          imageIndex,
          ext: "jpg",
          folderChapterOffset,
          fileChapterOffset,
          folderSegmentPrefix,
          fileImagePrefix,
          cdnFormat,
        });
        missing.push(sample);
        consecutiveMissingIndexes++;

        if (consecutiveMissingIndexes >= stopAfterConsecutiveMiss) {
          onProgress({
            phase: "chapter_break",
            chapterNumber,
            text: `${consecutiveMissingIndexes} дараалсан MISS — chapter дуусгав`,
          });
          break;
        }
      }

      if (delayMs > 0) await sleep(delayMs);
    }
  }

  onProgress({
    phase: "done",
    text: `Дууслаа: ${found.length} зураг`,
    foundTotal: found.length,
  });

  return { found, missing, testOk, testUrl, testWarn };
}

module.exports = {
  runCdnScan,
  chapterNumbersFromUrls,
  checkUrlExists,
  buildImageUrl,
};
