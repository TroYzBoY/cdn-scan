# Chapter → CDN scan → ZIP

```powershell
cd "...\op script"
npm install
npm run web
```

Хөтөч: **`http://127.0.0.1:3847/`** (`$env:PORT` өөрчилж болно).

Manga slug/URL, chapter интервал, **CDN суурь** (DevTools-оос manga hash) бөглөөд Scan, дараа нь **ZIP**. ZIP дотор **`chapter_0001/`**, **`chapter_0002/`** гэж задарна.

Холболт удаан бол: `$env:SCAN_JOB_TIMEOUT_MS="7200000"` (2 цаг). Порт зангтай бол эхний `node` процессыг зогсооно (`netstat -ano`, `taskkill`).

Интернетэд нээхээсээ өмнө **authentication** нэм.
