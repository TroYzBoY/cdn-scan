# Manga CDN Chapter Downloader

Манга сайтын өгөгдлийн сангаас chapter мэдээлэл уншиж, CDN дээр хадгалагдсан зургуудыг автоматаар шалган татаж ZIP файл болгон хадгалах веб хэрэгсэл.

## Онцлог

* Manga URL эсвэл slug ашиглан chapter хайна
* CDN дээрх зургуудыг автоматаар scan хийнэ
* Verification эсвэл authentication шаарддаггүй image CDN-тэй ажиллана
* Сонгосон chapter интервалаар татна
* Бүх зургуудыг ZIP файл болгон экспортлоно
* Chapter бүрийг тусдаа хавтсанд хадгална

## Шаардлага

* Node.js 18+
* npm

## Суулгах

```bash
cd "op script"
npm install
```

## Ажиллуулах

```bash
npm run web
```

Хөтөч дээр нээнэ:

```text
http://127.0.0.1:3847/
```

Портыг өөрчлөх бол:

```powershell
$env:PORT="8080"
npm run web
```

## Хэрэглэх заавар

1. Manga URL эсвэл slug оруулна.
2. Chapter эхлэл болон төгсгөлийн дугаар оруулна.
3. CDN Base URL (эсвэл manga hash) оруулна.
4. Scan товч дарна.
5. Илэрсэн зургуудыг шалгана.
6. ZIP товч дарж татна.

## ZIP бүтэц

```text
download.zip
│
├── chapter_0001/
│   ├── 001.jpg
│   ├── 002.jpg
│   └── ...
│
├── chapter_0002/
│   ├── 001.jpg
│   ├── 002.jpg
│   └── ...
│
└── ...
```

## Timeout нэмэх

Хэрэв олон chapter эсвэл удаан холболттой бол:

```powershell
$env:SCAN_JOB_TIMEOUT_MS="7200000"
npm run web
```

(7200000 ms = 2 цаг)

## Port ашиглагдаж байгаа үед

```powershell
netstat -ano
taskkill /PID <PID> /F
```

эсвэл тухайн портыг өөрчилж ажиллуулна.

## Анхааруулга

Энэхүү хэрэгсэл нь authentication, login, bcrypt verification зэрэг хамгаалалтгүйгээр шууд хандах боломжтой CDN зураг татах зориулалттай.

Хэрэв олон нийтэд нээлттэй сервер дээр ажиллуулах бол authentication болон access control нэмэхийг зөвлөж байна.
