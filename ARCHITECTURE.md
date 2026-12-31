# البنية المعمارية

## المكوّنات
| المكوّن | التقنية | الشبكة |
|---|---|---|
| API (`src/Server/TaskManagement.Api`) | ASP.NET Core 10, SignalR | `https://<LAN-IP>:8443` — الوحيد المتاح للشبكة |
| خدمة الهوية (`TaskManagement.Identity`) | عملية منفصلة | `https://127.0.0.1:8444` فقط؛ الـ API يمرر إليها طلبات `/auth` |
| العامل (`TaskManagement.Worker`) | Background Service | لا منفذ |
| PostgreSQL 18 | مثيل مستقل داخل `runtime/pgdata` | `127.0.0.1:55432` فقط |
| برنامج المدير | WPF / .NET 10 | عميل API فقط، لا اتصال بالقاعدة |
| تطبيق Android | Kotlin / Compose | عميل API فقط |
| نواة التشفير (`src/Crypto/tm-crypto`) | Rust + OpenMLS 0.10 | داخل العملاء فقط؛ لا توجد في الخادم |

## تقسيم المسؤوليات
- **قاعدة البيانات هي المرجع للصلاحيات وحالات العمل**: حساب `rt_api` يقرأ عبر RLS فقط،
  وكل كتابة تمر بدوال `api.*` من نوع `SECURITY DEFINER`.
- **العملاء هم المرجع لفك التشفير**: الخادم يخزن حزم MLS ولا يملك أي مفتاح محتوى.
- `TaskManagement.Contracts`: أشكال الطلبات والردود المشتركة بين الخادم وبرنامج Windows.
- `TaskManagement.Client`: عميل API + مخزن محلي مشفر + محرك المزامنة (يستخدمه WPF والاختبارات).

## الوضع المعتمد بعد حزمة GovTask-Codex

- لوحة المدير أصبحت `src/Web` بتطبيق React + TypeScript strict واتجاه RTL، وتُبنى عبر Vite إلى ملفات ثابتة.
- تطبيق Android واحد في `src/Android/app` يستخدم Kotlin وJetpack Compose وMaterial 3، ويحتوي شاشة المدير/الموظف الموحدة حسب الصلاحية.
- خدمة API في `src/Server/TaskManagement.Api` تستهدف ASP.NET Core 10 وتفصل نماذج المهمات ونقاط النهاية عن طبقة التخزين. النص الحساس لا يدخل إلى API؛ الحقول المحتوية على المحتوى مصممة كحزم مشفرة opaque.
- `Database/Migrations/001_initial.sql` مهاجرة مستقلة قابلة للتكرار لقاعدة LocalLan. ملف `TaskDB-v1.sql.txt` مرجع للمقارنة فقط ولا يُشغّل مباشرة.
- نواة Rust الحالية تبقى المصدر المشترك لـ MLS وملفات المرفقات؛ مسار WASM لم يُنفّذ بعد ويظل معيار قبول مفتوحاً.

## قنوات التشفير لكل مهمة
`WORK` (التفاصيل والتنفيذ والمعوقات) · `CHAT` (المحادثة) · `FINANCE` (المبالغ والفواتير) ·
`RESTRICTED` (للأجهزة المُدارة فقط). كل قناة مجموعة MLS مستقلة بمعرف `task:<uuid>:<KIND>`.
