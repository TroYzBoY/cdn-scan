"use strict";

/**
 * Локал хөтөч UI: chapter интервал, CDN суурь, scan (background job), ZIP.
 */

const path = require("path");
const crypto = require("crypto");
const express = require("express");
const archiver = require("archiver");
const { generateChapterUrls } = require("./lib/chapter_urls");
const { runCdnScan } = require("./lib/scan_runner");

const ROOT = path.join(__dirname, "public");

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT) || 3847;

const MAX_CHAPTERS_ONE_SHOT =
  Number(process.env.MAX_WEB_CHAPTERS) || 500;
const MAX_IMAGES_WEB =
  Number(process.env.MAX_WEB_IMAGES_DOWNLOAD) || 5000;

const SCAN_JOB_TIMEOUT_MS =
  Number(process.env.SCAN_JOB_TIMEOUT_MS) || 3_600_000;
const JOB_TTL_MS = Number(process.env.SCAN_JOB_TTL_MS) || 7_200_000;

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36";

const scanJobs = new Map();

function pruneOldJobs() {
  const now = Date.now();
  for (const [id, j] of scanJobs) {
    if (now - j.startedAt > JOB_TTL_MS) scanJobs.delete(id);
  }
}

setInterval(pruneOldJobs, 60_000).unref();

function safeBasename(urlStr, fallback) {
  try {
    const b = path.basename(new URL(urlStr).pathname);
    if (b && b.includes(".")) return b.slice(0, 200);
  } catch {
    /* */
  }
  return fallback;
}

/**
 * CDN файлын нэр: {prefix}_{chapter}_{pageIndex}.{ext} → жишээ ch_12_3.jpg
 */
function parseChapterAndPageFromBasename(bn) {
  const m = String(bn).match(/^[^/\\]+_(\d+)_(\d+)\.[^.]+$/);
  if (!m) return null;
  return { chapter: Number(m[1]), page: Number(m[2]) };
}

function sortKeyForUrl(urlStr) {
  const bn = safeBasename(urlStr, "");
  const p = parseChapterAndPageFromBasename(bn);
  if (p) return [p.chapter, p.page, urlStr];
  return [Number.MAX_SAFE_INTEGER, 0, urlStr];
}

function buildZipEntryPath(urlStr, usedPaths, fallbackIndex) {
  const bn = safeBasename(urlStr, `img_${fallbackIndex}.jpg`);
  const ext = path.extname(bn) || ".jpg";
  const parsed = parseChapterAndPageFromBasename(bn);
  if (!parsed) {
    const safeBn = bn.replace(/[/\\?%*:|"<>]/g, "_");
    let rel = `_other/${String(fallbackIndex).padStart(5, "0")}_${safeBn}`;
    let n = 0;
    while (usedPaths.has(rel)) {
      n++;
      rel = `_other/${String(fallbackIndex).padStart(5, "0")}_${n}_${safeBn}`;
    }
    usedPaths.add(rel);
    return rel;
  }
  const ch = String(parsed.chapter).padStart(4, "0");
  const pg = String(parsed.page).padStart(4, "0");
  let rel = `chapter_${ch}/${pg}${ext}`;
  let n = 1;
  while (usedPaths.has(rel)) {
    rel = `chapter_${ch}/${pg}_${n}${ext}`;
    n++;
  }
  usedPaths.add(rel);
  return rel;
}

async function appendUrlToZip(archive, imageUrl, entryName) {
  try {
    const res = await fetch(imageUrl, {
      headers: {
        "User-Agent": DEFAULT_UA,
        Referer: "https://manhwaclan.com/",
      },
    });

    if (!res.ok) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.byteLength) return false;
    archive.append(buf, { name: entryName });
    return true;
  } catch {
    return false;
  }
}

function buildScanParams(body) {
  const {
    mangaSlugOrUrl,
    chapterStart,
    chapterEnd,
    site,
    chapterSeg,
    chapterUrlsOverride,
    cdnBase,
    cdnFormat,
    folderChapterOffset,
    fileChapterOffset,
    stopAfterConsecutiveMiss,
    maxImagesPerChapter,
    folderSegmentPrefix,
    fileImagePrefix,
  } = body || {};

  const cdn = String(cdnBase || "").trim();
  if (!cdn) throw new Error("CDN суурийг оруулна уу (cdnBase).");

  let chapterUrls = Array.isArray(chapterUrlsOverride)
    ? chapterUrlsOverride.filter(Boolean)
    : null;

  if (!chapterUrls?.length) {
    chapterUrls = generateChapterUrls({
      mangaInput: (mangaSlugOrUrl || "").trim(),
      start: chapterStart,
      end: chapterEnd,
      site: site || undefined,
      chapterSeg: (chapterSeg || "chapter").replace(/-+$/, ""),
    });
  }

  if (!chapterUrls.length) throw new Error("Chapter URLs хоосон.");
  if (chapterUrls.length > MAX_CHAPTERS_ONE_SHOT) {
    throw new Error("Chapter тоо хэт том.");
  }

  return {
    chapterUrls,
    cdnBase: cdn,
    cdnFormat: cdnFormat || "padded",
    folderChapterOffset: folderChapterOffset ?? -1,
    fileChapterOffset: fileChapterOffset ?? 0,
    stopAfterConsecutiveMiss:
      stopAfterConsecutiveMiss != null
        ? Number(stopAfterConsecutiveMiss)
        : 10,
    maxImagesPerChapter:
      maxImagesPerChapter != null ? Number(maxImagesPerChapter) : 300,
    folderSegmentPrefix: folderSegmentPrefix ?? undefined,
    fileImagePrefix: fileImagePrefix ?? undefined,
  };
}

async function runScanInBackground(jobId, params) {
  const job = scanJobs.get(jobId);
  if (!job) return;

  const ac = new AbortController();
  const tId = setTimeout(() => ac.abort(), SCAN_JOB_TIMEOUT_MS);

  try {
    job.status = "running";

    const r = await runCdnScan({
      chapterUrls: params.chapterUrls,
      cdnBase: params.cdnBase,
      cdnFormat: params.cdnFormat,
      folderChapterOffset: params.folderChapterOffset,
      fileChapterOffset: params.fileChapterOffset,
      folderSegmentPrefix: params.folderSegmentPrefix,
      fileImagePrefix: params.fileImagePrefix,
      stopAfterConsecutiveMiss: params.stopAfterConsecutiveMiss,
      maxImagesPerChapter: params.maxImagesPerChapter,
      signal: ac.signal,
      delayMs: 0,
      onProgress(msg) {
        job.lastProgress = msg;
        job.activityAt = Date.now();
        if (msg.phase === "hit" && msg.url && job.previewLog.length < 400) {
          job.previewLog.push({
            chapter: msg.chapterNumber,
            i: msg.imageIndex,
            url: msg.url,
          });
        }
      },
    });

    clearTimeout(tId);

    if (r.found.length > 10_000) {
      job.status = "error";
      job.error = "Олдсон зураг маш их — хязгаарлалтаас хэтэрсэн.";
      return;
    }

    job.found = r.found;
    job.missingLogged = r.missing.length;
    job.testOk = r.testOk;
    job.testUrl = r.testUrl;
    job.testWarn = r.testWarn || null;
    job.status = "done";
  } catch (e) {
    clearTimeout(tId);
    job.status = "error";
    job.error =
      String(e.message || e) === "Цуцлагдсан"
        ? "Scan timeout — chapter тоог багасга эсвэл SCAN_JOB_TIMEOUT_MS (ms) ихэсгэ."
        : String(e.message || e);
  } finally {
    job.finishedAt = Date.now();
  }
}

function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "12mb" }));

  app.post("/api/chapters/preview", (req, res) => {
    try {
      const {
        mangaSlugOrUrl,
        chapterStart,
        chapterEnd,
        site,
        chapterSeg,
      } = req.body || {};

      const urls = generateChapterUrls({
        mangaInput: mangaSlugOrUrl?.trim?.() ?? "",
        start: chapterStart,
        end: chapterEnd,
        site: site || undefined,
        chapterSeg: (chapterSeg || "chapter").replace(/-+$/, ""),
      });

      if (urls.length > MAX_CHAPTERS_ONE_SHOT) {
        return res.status(400).json({
          error: `chapter тоо том байна (${urls.length}), ${MAX_CHAPTERS_ONE_SHOT}-ийг давсан.`,
        });
      }

      res.json({
        ok: true,
        count: urls.length,
        sample: urls.slice(0, 5),
      });
    } catch (e) {
      res.status(400).json({ error: String(e.message || e) });
    }
  });

  /** Урт scan: шууд хариу — background job; холбоос хаагдсан scan үргэлжилнэ */
  app.post("/api/scan/start", (req, res) => {
    try {
      const params = buildScanParams(req.body || {});
      const jobId = crypto.randomUUID();

      scanJobs.set(jobId, {
        status: "queued",
        startedAt: Date.now(),
        activityAt: Date.now(),
        found: [],
        previewLog: [],
        error: null,
      });

      setImmediate(() => runScanInBackground(jobId, params));

      res.json({
        ok: true,
        jobId,
        message:
          "Scan эхэллээ — poll GET /api/scan/status/<jobId> (түүхээ бүү хам хаа гэлтгүй сервер суусан газар үлдэнэ).",
      });
    } catch (e) {
      res.status(400).json({ error: String(e.message || e) });
    }
  });

  app.get("/api/scan/status/:jobId", (req, res) => {
    const job = scanJobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: "Job олдсонгүй." });

    const out = {
      status: job.status,
      foundCount:
        job.status === "done"
          ? job.found.length
          : job.lastProgress?.foundTotal ??
            job.previewLog?.length ??
            0,
      activityAt: job.activityAt,
      lastProgress: job.lastProgress || null,
      previewLog: job.previewLog?.slice?.(-120) ?? [],
      testOk: job.testOk,
      testUrl: job.testUrl,
      testWarn: job.testWarn ?? null,
      error: job.error || null,
    };

    if (job.status === "done") {
      out.found = job.found;
      out.foundCount = job.found.length;
      out.missingLogged = job.missingLogged;
    }

    res.json(out);
  });

  app.post("/api/download-zip", async (req, res) => {
    try {
      const urls = req.body?.urls;
      if (!Array.isArray(urls) || !urls.length) {
        return res
          .status(400)
          .json({ error: "URLs хоосон. Scan дуусаад дахин туршина уу." });
      }
      const list = urls.filter((u) => typeof u === "string" && u.startsWith("http"));
      if (list.length !== urls.length) {
        return res.status(400).json({ error: "Бүх утга нь HTTP URL байх ёстой." });
      }
      if (list.length > MAX_IMAGES_WEB) {
        return res
          .status(400)
          .json({ error: `ZIP хамгийн ихдээ ${MAX_IMAGES_WEB} зураг.` });
      }

      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="chapter-images.zip"'
      );

      const archive = archiver("zip", { zlib: { level: 9 } });

      archive.on("error", (err) => {
        try {
          res.statusCode = 500;
          res.end(String(err.message));
        } catch {
          /* */
        }
      });

      archive.pipe(res);

      const ordered = [...list].sort((a, b) => {
        const ka = sortKeyForUrl(a);
        const kb = sortKeyForUrl(b);
        if (ka[0] !== kb[0]) return ka[0] - kb[0];
        if (ka[1] !== kb[1]) return ka[1] - kb[1];
        return String(ka[2]).localeCompare(String(kb[2]));
      });

      let ok = 0;
      let fail = 0;
      let idx = 0;
      const usedPaths = new Set();

      for (const url of ordered) {
        idx++;
        const zipPath = buildZipEntryPath(url, usedPaths, idx);
        const added = await appendUrlToZip(archive, url, zipPath);
        if (added) ok++;
        else fail++;
      }

      archive.finalize();

      archive.on("end", () =>
        console.log(`ZIP: OK ${ok}, алдаа ${fail}`)
      );
    } catch (e) {
      if (!res.headersSent) res.status(500).json({ error: String(e.message || e) });
    }
  });

  app.use(express.static(ROOT));

  return app;
}

const app = createApp();

/* Express аль хувилбарт listen() callback нь алдааны үед бас дуудагдаж болно (Ж: EADDRINUSE). */
const server = app.listen(PORT, HOST, (err) => {
  if (err) return;
  console.log(
    `Хөтөч нээнэ уу → http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}/`
  );
  console.log(
    `API: POST /api/chapters/preview · POST /api/scan/start · GET /api/scan/status/:jobId · POST /api/download-zip`
  );
});

server.on("error", (err) => {
  if (err && err.code === "EADDRINUSE") {
    console.error(
      `Порт ${PORT} аль хэдийн ашиглагдаж байна — хуучин node/server ажиллуулсаар байвал шинэ server.js суухгүй.`,
      `\nЭхний процессоо унтраагаад дахин "npm run web" эсвэл өөр порт: $env:PORT=3999 npm run web`
    );
    process.exit(1);
    return;
  }
  if (err) console.error(err);
});
