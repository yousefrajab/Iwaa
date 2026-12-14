<div align="center">

# إيواء · Iwaa

### Shelter & aid management platform for multi-organisation relief work
### منصة إدارة الإيواء والإغاثة لعدة مؤسسات

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express)
![Prisma](https://img.shields.io/badge/Prisma-7-2D3748?logo=prisma)
![MariaDB](https://img.shields.io/badge/MariaDB-003545?logo=mariadb&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-offline--first-5A0FC8?logo=pwa)

**English** · [العربية](#-إيواء--بالعربية)

</div>

---

## Why it exists

Displacement camps are managed on paper and scattered spreadsheets: the same family gets aid twice from two organisations while a vulnerable one gets none, nobody can see where tents actually are, and donors cannot verify what was delivered. Iwaa was built from my day-to-day work as the data administrator for about 1,000 displaced families across five camps in Gaza.

## What it does

A multi-organisation platform: each organisation has its own camps, families and projects, and the system gives every role exactly the slice of data it should see (7 active roles).

- **Live satellite maps** of camp boundaries, sections and every family's tent, with a vulnerability heat-map and deliveries streaming in live.
- **Vulnerability index** per family, computed from a shared formula (children under two, pregnancy, disability, family size…), recalculated while the form is being filled.
- **Fair aid distribution:** eligibility rules per project, automatic candidate ranking up to the quota (most vulnerable, longest waiting, largest), a reason for every inclusion or exclusion, and a rule that blocks a family from receiving the same aid type from **any** organisation within N days.
- **Proof of delivery:** QR labels on tents, a field scanner that shows the family and the direction to their tent, duplicate prevention, and **offline delivery** that syncs when the signal returns.
- **Oversight layer:** per-camp monitors approve new families and audit finances; a senior oversight level handles complaints and signed reports with figures frozen at submission.
- **Data centre:** Excel templates with dropdowns, row-by-row validation before import, two auto-detected import layouts, and Excel/CSV export.
- **Civil registry** with Luhn-validated national IDs linking each person to parents and spouse, so typing a head-of-household ID suggests the whole family and warns if they are registered in another camp.
- **Family portal & Telegram bot:** families read their own record by QR + ID, get announcements, and message the oversight team.
- **Notifications:** live in-app (SSE), Web Push when the site is closed, group and direct chat with read receipts, installable PWA.

## Tech

| Layer | Stack |
|---|---|
| API | Node.js 22, Express 5, Prisma 7, MariaDB, REST under `/api/v1`, Server-Sent Events |
| Web | React 19, Vite, Tailwind 4, Leaflet (Esri satellite / OSM), TanStack Query |
| Shared | `packages/shared`: roles, permissions matrix, vulnerability formula and validation rules used by **both** server and client |

By the numbers: **38 data models · 35 API route modules · 40 pages · 7 roles**.

**Scoping is enforced on the server.** Every request passes through `campScope`, and permissions come from one `PERMISSIONS` map, so a camp manager can never read another camp even by editing a URL.

## Roles

| Role | Sees |
|---|---|
| Platform admin | all organisations and sites |
| Camps supervisor | head of several camp managers; publishes aid to their camps and approves their lists |
| Data entry (per camp) | own camp's registry: registration, lists, import/export |
| Camp manager | own camp |
| Field agent | delivery in own camp |
| Camp monitor | approves/rejects families, audits finance and aid for own camp |
| Senior oversight | every camp; complaints and reports |

## Quick start

Requires Node.js 22+ and MariaDB (XAMPP is enough).

```bash
npm install
cp apps/api/.env.example apps/api/.env       # set a long JWT_SECRET
mysql -u root -e "CREATE DATABASE iwaa CHARACTER SET utf8mb4"
npm run db:setup                              # tables + demo data (~8,600 families)
npm run dev:api                               # http://localhost:4100/api/v1
npm run dev:web                               # http://localhost:5273
```

`LIVE_DEMO=true` makes the server record a real delivery every few seconds so the maps and dashboards move like a distribution day. `npm run dev:phone` serves the app over HTTPS for the QR scanner and GPS. Production install: [`DEPLOY.md`](DEPLOY.md).

**Demo accounts** (password for all: `Iwaa@2026` — development only, all data is fictional):

| Role | Email |
|---|---|
| Platform admin | `admin@iwaa.test` |
| Camps supervisor | `sup@iwaa.test` |
| Data entry (Al-Salam camp) | `data@iwaa.test` |
| Camp manager | `camp@iwaa.test` |
| Field agent | `field@iwaa.test` |
| Senior oversight | `monitor@iwaa.test` |

> All names, ID numbers and camp locations in the demo data are fictional.

The full feature reference (Arabic) is in [`docs/FEATURES.ar.md`](docs/FEATURES.ar.md).

## Author

**Yousef R. A. Al Khateeb** · Computer Systems Engineer · Gaza, Palestine
[GitHub](https://github.com/yousefrajab) · [LinkedIn](https://www.linkedin.com/in/yousef-al-khateeb) · [Portfolio](https://yousefrajab.github.io/portfolio/) · yousefrajab2018@gmail.com

---

<div dir="rtl" align="right">

## 🇵🇸 إيواء — بالعربية

**منصة لعدة مؤسسات إغاثة:** لكل مؤسسة مخيماتها ومراكز الإيواء التابعة لها وأسرها ومشاريعها. تعرض مواقع الإيواء على خرائط أقمار صناعية حقيقية، وتحسب **مؤشر هشاشة** لكل أسرة، وتوثّق كل تسليم بإثبات، وتبث التسليمات لحظياً.

### لماذا بنيتها
المخيمات تُدار بأوراق وجداول مبعثرة: أسرة تستلم نفس المساعدة من جهتين وأسرة هشّة لا تستلم، ولا أحد يعرف أين الخيام فعلاً، والمتبرع لا يستطيع التحقق مما سُلّم. بنيتها من شغلي اليومي إداري بيانات لحوالي 1,000 أسرة نازحة في 5 مخيمات بغزة.

### أبرز ما فيها
- **خرائط أقمار صناعية حيّة** لحدود المخيم وقواطعه ومكان خيمة كل أسرة، وخريطة حرارية للهشاشة.
- **مؤشر الهشاشة** من معادلة مشتركة بين الخادم والواجهة، ويتحدّث أثناء تعبئة النموذج.
- **توزيع عادل:** شروط استحقاق لكل مشروع، ترشيح تلقائي حتى الحصة مع سبب لكل أسرة، ومنع تكرار نفس نوع المساعدة **من أي مؤسسة** خلال N يوماً.
- **إثبات التسليم:** ملصقات QR للخيام، قارئ ميداني يدلّك على اتجاه الخيمة، منع التكرار، و**تسليم دون إنترنت** يُرفع تلقائياً عند عودة الاتصال.
- **الرقابة:** عضو رقابة لكل مخيم يعتمد الأسر ويدقّق المالية، ورقابة عليا للشكاوى والتقارير بأرقام مجمّدة وقت الرفع.
- **مركز البيانات:** قالب Excel بقوائم منسدلة، فحص كل صف قبل الاستيراد، وتصدير Excel/CSV.
- **السجل المدني:** هوية بخانة تحقق Luhn تربط الفرد بأبيه وأمه وزوجه، فيقترح النظام العائلة كاملة من رقم رب الأسرة.
- **بوابة الأسرة وبوت تيليجرام**، وإشعارات لحظية وWeb Push ومحادثات وتطبيق PWA.

**الأرقام:** 38 نموذج بيانات · 35 ملف مسارات API · 40 صفحة · 7 أدوار.
**نطاق البيانات يُفرض في الخادم:** كل طلب يمر عبر `campScope` وكل الصلاحيات من خريطة `PERMISSIONS` واحدة.

### التشغيل
الأوامر في قسم **Quick start** أعلاه، والمرجع العربي الكامل للميزات في [`docs/FEATURES.ar.md`](docs/FEATURES.ar.md).

> البيانات التجريبية وهمية بالكامل (الأسماء وأرقام الهوية)، ومواقع المخيمات تقريبية، وكلمة مرور الحسابات للتطوير فقط.

</div>
