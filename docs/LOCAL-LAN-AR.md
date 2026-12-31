# تجربة محلية وشبكة داخلية

تعليمات HTTP وfallback القديمة ملغاة. اقرأ `OPERATOR-GUIDE-AR.md` للإعداد الكامل و`IDENTITY-DEVICES-AR.md` للتأسيس الصريح. لا توجد حسابات افتراضية، ولا تجاوز TLS.

على Windows PowerShell5.1، بعد تجهيز أدوات وPostgreSQL18 مستقل على Loopback وحسابات DB منفصلة وأسرار وشهادة TLS خارج المستودع:

```powershell
.\scripts\Doctor.ps1
.\scripts\Test-ScriptSyntax.ps1
.\scripts\Setup-Local.ps1 -MigrationService $env:GOVTASK_MIGRATION_SERVICE
.\scripts\Build-Crypto.ps1 -BuildWeb -SkipAndroid
.\scripts\Build-Local.ps1
.\scripts\Start-Local.ps1 -Origin $env:GOVTASK_HTTPS_ORIGIN `
  -SecretsFile $env:GOVTASK_API_SECRETS_FILE `
  -CertificatePath $env:GOVTASK_TLS_PFX `
  -RuntimeDirectory $env:GOVTASK_RUNTIME_DIRECTORY -AllowLan
.\scripts\Test-Local.ps1 -Origin $env:GOVTASK_HTTPS_ORIGIN
```

الأصل مثل `https://<LAN-IP>:8443`، ليس عنواناً ثابتاً. شهادة PFX تحتاج SAN لهذا IP/اسم المضيف، وسلسلة CA موثوقة يثبتها المشغّل بإذن على Windows/Android التجريبي. مفتاح CA الخاص لا يدخل Git أو APK. Debug Android يسمح بثقة CA المثبتة يدوياً؛ Release يعتمد جذور النظام فقط. لا localhost لهاتف فعلي.

لا يغير Start الجدار دون إذن منفصل `-AllowFirewallChange -FirewallRemoteAddress <شبكة خاصة محددة>`، ولا يعطل Antivirus أو Firewall. PostgreSQL لا يفتح للشبكة. Web وAPI من أصل HTTPS واحد؛ لا Vite/HTTP في حزمة التشغيل.

للإيقاف: `Stop-Local.ps1 -RuntimeDirectory $env:GOVTASK_RUNTIME_DIRECTORY`. النسخ المشفر المحمول يعتمد age؛ اقرأ دليل التعافي، لا تستخدم DPAPI كحل مستقل لاستعادة Linux.

## ما اختُبر وما لم يُختبر

اختُبر الخادم الحقيقي على macOS عبر HTTPS وPostgreSQL18 مع اختبارات تفويض وMFA وجهاز وتخزين؛ واختُبر توافق WASM/Android على محاكي. Windows5.1 وWi-Fi وهاتف Android حقيقي **لم تختبر هنا**. الواجهات تعمل على بيانات وصفية حقيقية لكن إنشاء/فك محتوى المهمات داخل رحلة العميل ما زال محجوباً؛ ليست منظومة مكتملة أو جاهزة للإنتاج.
