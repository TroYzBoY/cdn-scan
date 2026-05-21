"use strict";

const DEFAULT_SITE = "https://manhwaepisodes.com";

// /manga/ эсвэл /comic/ аль алиныг нь дэмжинэ
const MANGA_PATH_RE = /^\/(manga|comic)\/([^/]+)/i;

function normalizeMangaBase(input, site) {
  const baseSite = String(site || DEFAULT_SITE).replace(/\/+$/, "");
  const s = String(input || "").trim();
  if (!s) return null;

  if (s.startsWith("http")) {
    try {
      const u = new URL(s);
      const m = u.pathname.match(MANGA_PATH_RE);
      if (!m) return null;
      const origin = `${u.protocol}//${u.hostname}`;
      return `${origin}/${m[1]}/${m[2]}`;
    } catch {
      return null;
    }
  }

  const slug = s.replace(/^\/+|\/+$/g, "");
  if (!slug) return null;
  // slug-д / байвал шууд ашиглана, эс бөгөөс /comic/ ашиглана
  if (slug.includes("/")) return `${baseSite}/${slug}`;
  return `${baseSite}/comic/${slug}`;
}

/**
 * mangaInput: slug эсвэл бүрэн manga title URL
 * Төгсгөл chapter дугуйнаас тэгш утга тооцсон.
 */
function generateChapterUrls(opts) {
  const {
    mangaInput,
    start,
    end,
    site,
    chapterSeg = "chapter",
  } = opts;

  const a = Number(start);
  const b = Number(end);
  if (!Number.isFinite(a) || !Number.isFinite(b) || !mangaInput) {
    throw new Error("manga slug/URL ба эхлэл/ төгсгөл заавал");
  }
  if (a > b) throw new Error("Эхлэлийн дугаар төгсгөлөөсөө их байна");

  const base = normalizeMangaBase(mangaInput, site);
  if (!base) throw new Error("Manga slug эсвэл URL буруу");

  const seg = String(chapterSeg || "chapter").replace(/\/+$/, "").replace(/-+$/, "");
  const urls = [];
  for (let n = a; n <= b; n++) {
    urls.push(`${base.replace(/\/+$/, "")}/${seg}-${n}/`);
  }
  return urls;
}

module.exports = {
  normalizeMangaBase,
  generateChapterUrls,
  DEFAULT_SITE,
};
