# تشغيل GovTask محلياً

## الوضع المتاح الآن

المسار الذي يمكن تشغيله فوراً هو وضع loopback للتطوير مع PostgreSQL مستقل. يشغل API على `http://127.0.0.1:5080` وواجهة React على `http://127.0.0.1:5173` وقاعدة البيانات على `127.0.0.1:55432`. هذا الوضع لا يفتح منفذاً على الشبكة ولا يفعّل HTTPS، ولذلك لا يصلح لاختبار Android عبر Wi‑Fi.

من جذر المشروع:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Doctor.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Setup-Local.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Start-Local.ps1
```

افتح `http://127.0.0.1:5173`. للإيقاف:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Stop-Local.ps1
```

لإيقاف PostgreSQL المستقل أيضًا بعد حفظ البيانات:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Stop-Local.ps1 -StopDatabase
```

لا توجد حسابات أو كلمات مرور تجريبية ثابتة في المستودع. API يحمي عمليات الكتابة بالمصادقة، ويقبل المحتوى كحزم opaque فقط. عند تشغيل `Setup-Local.ps1` يستخدم API قاعدة PostgreSQL الفعلية ويكتب الحزمة المشفرة فقط، مع فحص revision وتسجيل أحداث إنشاء المهمة وتأكيد الاستلام في `core.audit_event`. عند غياب قاعدة البيانات يعود المسار إلى بيانات عرض مؤقتة.

## APK

بعد `Build-Local.ps1` يوجد APK debug في `artifacts/LocalLan/GovTask-debug.apk`. لا تثبته على هاتف شخصي دون تفويض. البناء الحالي لم يُختبر على محاكي أو هاتف فعلي، ولا يحتوي مسار ثقة LAN أو عنوان خادم ثابت.

## النسخ والاستعادة

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Backup-Local.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Restore-Test.ps1 -BackupPath .\artifacts\LocalLan\backups\<file>.dpapi
```

النسخة تُشفّر بـ Windows DPAPI للمستخدم الحالي، والاستعادة تنشئ قاعدة `gov_task_restore_<timestamp>` مستقلة للتحقق ولا تعيد صلاحية جلسات أو مفاتيح عميل.

## ما يلزم قبل LAN

1. استكمال identity service وdevice binding وMFA وTLS بشهادة SAN لعنوان LAN، ثم إعداد Android Network Security Config للثقة التجريبية فقط.
2. تنفيذ MLS/WASM في Web Worker واختبار الرسالة العربية والملف في الاتجاهين قبل فتح أي معيار A05.
