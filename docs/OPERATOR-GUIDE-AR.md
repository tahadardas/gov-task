# دليل المشغّل — تشغيل آمن مشروط

هذا الدليل يصف السكربتات المُحدّثة، ويحل محل تعليمات HTTP/DPAPI القديمة للتشغيل والاسترداد. لا يثبت اكتمال المصادقة أو E2EE أو قبول Android، ولا يجيز نشر الإنتاج. لم تُنشأ حسابات أو كلمات مرور أو مفاتيح إنتاج في هذه المهمة.

## قبل أي تشغيل

1. ثبّت أدوات موثوقة وتحقّق من الإصدار والمصدر: .NET المطلوب في `global.json`، Node/npm، PostgreSQL clients، و`age` الرسمي من `https://age-encryption.org/`. لبناء Android يلزم Java/SDK/NDK وRust عند بناء النواة. لا ينزّل Doctor أدوات ولا يثبتها.
2. السكربتات تستهدف Windows PowerShell 5.1؛ الكشف من PATH، أو `DOTNET_ROOT` و`PG_BIN`، ثم مسار Program Files العام لـPostgreSQL، أو prefix الذي يعيده Homebrew لـdotnet@10/postgresql@18، بلا مسار مستخدم ثابت. أدوات Rust تُكتشف من PATH أو CARGO_HOME/bin، وwasm-bindgen أيضاً من WASM_BINDGEN_BIN؛ اضبط RUSTUP_HOME/CARGO_HOME لمخزن الأدوات الموثوق، ولا تثبّت مسار المستخدم أو أداة اختبار داخل سكربت. اضبط `ANDROID_HOME` أو `ANDROID_SDK_ROOT` للـSDK أو ANDROID_NDK_HOME للـNDK. وجود أداة لا يثبت توافق إصدارها أو سلامة أصلها.
3. DBA يجهّز قاعدة مستقلة وشبكة loopback/TLS وSCRAM أو شهادات، لا `trust` للإنتاج. يجهّز `rt_api` قبل migration 001، مع NOSUPERUSER/NOCREATEDB/NOCREATEROLE/NOBYPASSRLS؛ migration 002 يضيف فصل الهوية والجدولة وRLS. حساب الترحيل غير حساب API. لا يُنشئ Setup cluster ولا مستخدماً إدارياً أو كلمة مرور أو مفتاح توقيع، ويكتشف ملفات SQL المرقمة بترتيب الاسم ويوقف عند فجوة/تكرار أو فشل SQL.
4. وفّر `PGSERVICEFILE` خارج المستودع لخدمات اتصال منفصلة للترحيل والنسخ والاسترداد، مع `sslmode=verify-full` وCA مطابقة لـSAN. كلمات مرور PostgreSQL في `PGPASSFILE` خارجي محمي، لا PGPASSWORD ولا command line ولا سجل shell. خدمة الاسترداد تشير إلى قاعدة اختبار فارغة أنشأها DBA مسبقاً، وليس قاعدة التشغيل.
5. حسابات قاعدة البيانات للـAPI والهوية والجدولة والنسخ مختلفة. Production يتطلب TaskDb وIdentityDb وSchedulerDb خارجياً بأسماء ثلاثة مستخدمين مختلفة؛ backend يرفض superuser/BYPASSRLS/CREATE ROLE/CREATE DB أو مالك schema/table runtime ويتطلب PostgreSQL18+. التنفيذ الحالي يستضيف الهوية وworker داخل عملية API؛ فصل حساب DB ليس عزل عملية. غياب SchedulerDb في Production يفشل startup ولا يُعوَّض بإيقاف worker أو Development. راجع `deploy/linux/README-AR.md` لخطة فصل حسابات النظام والخدمات. إنشاء أول مسؤول وتسجيل الأجهزة وMFA عملية مفوّضة صريحة، لا bootstrap تلقائي.

## الإعداد والبناء

قيم متغيرات المثال أدناه يضبطها المشغّل؛ لا تتضمن أمثلة كلمات مرور:

```powershell
.\scripts\Doctor.ps1
.\scripts\Test-ScriptSyntax.ps1
.\scripts\Setup-Local.ps1 -MigrationService $env:GOVTASK_MIGRATION_SERVICE
.\scripts\Build-Crypto.ps1 -SkipAndroid -BuildWeb
.\scripts\Build-Local.ps1 -SkipAndroid
```

Setup يكتشف `001_*.sql` ثم `002_*.sql` وهكذا تلقائياً، ويقرأ كل versions المسجلة ويتخطاها ويتحقق من تسجيل كل migration جديدة؛ يشمل 003_runtime_services و004_channel_permissions وأي ملفات متسلسلة أحدث. ثبّت release ومحتوى migrations قبل الإنتاج؛ لا تستخدم مجلد مصدر يتغير أثناء الترقية أو تعتبر هذا أداة إصلاح جزئي. راجع transaction/نسخة DB قبل الترقية.

Build-Crypto يبني native للـhost الفعلي، لا يدّعي إنشاء Windows DLL على macOS. ‏`-BuildWeb` اختيار صريح يضيف target wasm32-unknown-unknown الرسمي عبر rustup ثم يبني بـ--locked ويشغل wasm-bindgen --target web المطابق لإصدار crate، ويخرج إلى src/Crypto/target/wasm-bindgen-web. لا يستعمل custom sysroot كـfallback. Android يحتاج NDK/linkers لكلا ABI قبل أي native/JNI عمل؛ عند غيابه يفشل ويطلب -SkipAndroid صراحةً. لا ينسخ JNI قبل نجاح بناء ABI الاثنين، ويقارن hashes، ولا يدّعي تحديث JNI حين يتخطاه.

Build-Local يستخدم npm ci ثم npm run crypto:assets قبل build، ويفشل عند غياب WASM/glue أو خروج ناقص. ينسخ dist إلى API/wwwroot ويتحقق من hashes للمحتوى الأساسي؛ الويب وAPI على أصل واحد بلا Vite منفصل. ‏-OutputDirectory يسمح بمجلد إخراج جديد، وقفل .build.lock يمنع تداخل تشغيل هذا السكربت إلى نفس المجلد؛ لا يمنع تحرير المصدر أو build آخر لا يحترم القفل، لذلك ثبّت checkout وأوقف builds المتزامنة للإنتاج. لا يحذف مفاتيح قد تكون عمل مشغّل؛ وجود ملفات key-like في المخرجات يفشل ويتطلب مراجعة يدوية.

بدون -SkipAndroid يُطلب assembleRelease وملف app-release-unsigned.apk فقط، ويخرج GovTask-release-unsigned.apk مع SHA256؛ لا signing key ولا substitution بـdebug APK. بناء APK لا يثبت حداثة JNI أو قبول Android؛ شغّل مسار native Android المفوّض قبل التعبئة، ولا تثبت unsigned APK باعتباره release معتمداً. راجع deploy/linux/RELEASE-SIGNING-AR.md لخطة توقيع/تحقق خارجيين بلا نشر فعلي.

## HTTPS واحد وأسرار خارجية

جهّز ملف JSON خارجي محمي بصلاحيات حساب الخدمة/المشغّل فقط. حقوله المسموحة:

- `ConnectionStrings__TaskDb`: اتصال فعلي مستقل لـAPI، ليس حساب الترحيل أو الهوية أو الجدولة؛ يتضمن تحقق TLS حسب البيئة.
- `ConnectionStrings__IdentityDb`: اتصال الهوية إلى نفس قاعدة البيانات لكن باسم مستخدم مختلف عن TaskDb؛ لا تستخدم حساب DBA أو scheduler.
- `ConnectionStrings__SchedulerDb`: مطلوب في Production؛ يشغّل worker داخل API بمستخدم ثالث مختلف، لا بمستخدم TaskDb/IdentityDb أو DBA. لا تشغّل بالتوازي خدمة scheduler مستقلة من القالب المستقبلي دون تغيير معماري مراجَع.
- `ConnectionStrings__AuditDb`: اختياري؛ عند ضبطه يحتاج مستخدماً رابعاً مختلفاً، read-only rt_audit بلا runtime/identity/scheduler privileges أو ownership/BYPASS. backend يفحص الدور، وغياب الاتصال يفشل audit endpoint بـ503 لا fallback. Start يمسح AuditDb الموروث إذا لم يقدمه ملف الأسرار. لا يوجد حقل SourceKeys أو private authority key للخادم.
- `Jwt__Key`: base64 لمادة عشوائية قوية مولّدة من أداة معتمدة خارج المستودع، تُفك إلى 32 بايت على الأقل. فحص الطول ليس فحصاً للعشوائية.
- `Security__KeyRingPath`: مسار مطلق موجود إلى مجلد DataProtection خارجي محمي بصلاحيات حساب الخدمة؛ مفاتيح cookies/حماية MFA حساسة ولا تُضمّن في DB backup.
- `ASPNETCORE_Kestrel__Certificates__Default__Password`: اختياري عند حاجة شهادة PFX إليه.

شهادة PFX ومفتاحها خارج المستودع، SAN مطابق للأصل المختار وثقة صريحة على كل جهاز. ملف runtime خارج المستودع أيضاً، مع ACL تمنع القراءة غير المخولة. `Assert-OutsideRepository` يرفض المسارات الداخلية وsymlink/junction الحالية، لكنه لا يعوض ACL أو يحمي من تبديل المسار بواسطة مستخدم يستطيع كتابة مجلداته.

```powershell
.\scripts\Start-Local.ps1 -Origin $env:GOVTASK_HTTPS_ORIGIN `
  -SecretsFile $env:GOVTASK_API_SECRETS_FILE `
  -CertificatePath $env:GOVTASK_TLS_PFX `
  -RuntimeDirectory $env:GOVTASK_RUNTIME_DIRECTORY
.\scripts\Test-Local.ps1 -Origin $env:GOVTASK_HTTPS_ORIGIN
.\scripts\Stop-Local.ps1 -RuntimeDirectory $env:GOVTASK_RUNTIME_DIRECTORY
```

Origin يجب أن يكون HTTPS واحداً بلا path/query/fragment أو credentials، ويُمرّر إلى `Security__PublicOrigin` وAllowedHosts. لا يبدأ Vite/HTTP كأصل ثانٍ، ويُشغّل API في Production. يعين webroot إلى API/wwwroot؛ إذا فشلت خدمة الملفات يفشل فحص الويب ويجب إصلاحها أو استخدام proxy من القالب المعدّل، لا الرجوع إلى HTTP. الثقة بالشهادة لا تُعطّل في الاختبار. الفحوص هي HTTP 200 على `/health/live` و`/health/ready` وصفحة الويب؛ backend يحدد schema المطلوبة وليس رقم ثابت داخل سكربت، ولا تثبت هذه الفحوص التفويض أو E2EE. حافظ على `Security:TrustedProxies` فارغة للتشغيل المباشر، ولا تورّث إعدادات proxy قديمة من البيئة. CSP يتطلب Trusted Types مع policy اسمها gov-task-worker وwasm-unsafe-eval للـWASM الموثوق؛ لا تستبدلها بـunsafe-eval/unsafe-inline.

## تهيئة المسؤول الصريحة فقط

لا يُستدعى bootstrap من أي سكربت. المشغّل المفوّض يستدعي تنفيذ backend مع `--bootstrap` ويرسل ProvisionUserRequest عبر stdin، لا arguments/logs/ملف داخل repo: `userName` و`displayName` و`password` قوية و`role=principal` و`totpSecret` ‏Base32 بطول 32 حرفاً على الأقل و`deviceId` و`devicePublicKey` ‏SPKI ECDSA P-256 بصيغة base64. جهّز المفاتيح وTOTP بعملية خارجية آمنة، وراجع MFA واعتماد الجهاز. لا توجد قيمة نموذجية أو حساب افتراضي هنا؛ لا تتجاوز التحقق أو تكرر bootstrap دون مراجعة حالة الهوية.

LAN يتطلب `-AllowLan`. السكربت لا يفتح جدار الحماية افتراضياً ولا يرفع الصلاحيات. تغيير الجدار يتطلب موافقة مستقلة عبر `-AllowFirewallChange -FirewallRemoteAddress <عنوان أو شبكة محددة>`، وبصلاحية مسؤول موجودة مسبقاً؛ القاعدة Private profile فقط، وليست Any. Binding LAN يكون على واجهات IPv4، فلا تعتمد عليه كعزل شبكة؛ Host/Origin وTLS والجدار مطلوبة معاً.

الإيقاف يطابق PID ووقت البدء ومسار executable ولا يقتل عمليات workspace أخرى أو PostgreSQL. إزالة قاعدة الجدار التي سجلها السكربت تتطلب موافقة `-AllowFirewallChange` أيضاً. عند فشل إنشاء الجدار قد تبقى العملية مسجلة؛ أوقفها صراحةً وراجع الشبكة. لا تحذف pids.json إذا كانت حالة الخدمة غير محسومة.

الأسرار تُورّث للعملية في البيئة، لا في command line، وتُعاد بيئة المشغّل بعد التشغيل؛ root/حساب الخدمة يستطيع قراءتها. لا تشارك logs أو process dumps أو ملف الأسرار. افحص أن سجلات التطبيق لا تكتب tokens/اتصالات/محتوى حساس.

## التشغيل الدوري والقبول

- راقب مساحة القرص، انتهاء TLS، أخطاء DB/401/403/429، فشل النسخ ومراجعات الترقيات، بسجلات metadata قليلة واحتفاظ معتمد.
- اختبر Host/Origin غير المعتمدين، جلسة منتهية/ملغاة وجهازاً ملغى، عدم وصول العضو لمهمة/قناة أخرى، رفض API حين تغيب DB، وسلامة عدم إعادة استخدام سياق connection pool.
- اختبر Web↔Android الحقيقي وMLS/إزالة عضو/استرداد جهاز خارج هذا الدليل؛ لا تصف النتائج غير المنفذة بأنها نجاح.
- نفّذ تمرين الاسترداد الدوري حسب `DISASTER-RECOVERY-AR.md`، وعالج الحوادث حسب `INCIDENT-RESPONSE-AR.md`.

## شهادة HTTPS محلية للاختبار فقط

Setup-Https.ps1 لا ينشئ CA إنتاج أو مفتاح توقيع إصدار. يحتاج موافقة ConfirmLocalTestCertificates وأصلاً HTTPS واحداً؛ SAN هو IP/DNS ذلك الأصل حصراً بلا wildcard/عنوان LAN ثابت، ويُفحص العدد والاسم والـchain. مجلد جديد خارج repo محمي: Unix0700 والملفات600، أو Windows ACL للمالك الحالي فقط مع inheritance. لا يستبدل material قديمة ولا ينسخ private CA إلى APK/Git، ولا يقبل SDK/NDK licences.

```powershell
.\scripts\Setup-Https.ps1 -Origin $env:GOVTASK_HTTPS_ORIGIN `
  -KeyDirectory $env:GOVTASK_NEW_TEST_TLS_DIRECTORY `
  -PfxPasswordEnvironment GOVTASK_TEST_PFX_PASSWORD -ConfirmLocalTestCertificates
```

GOVTASK_TEST_PFX_PASSWORD قيمة يقدمها المالك في البيئة، لا argument/log؛ تحتاج16 حرفاً على الأقل، ويستخدم OpenSSL passout env:NAME. Provider=openssl افتراضي مع OpenSSL3+ موثوق ومدة30 يوماً؛ Provider=mkcert اختيار صريح مع CAROOT خارجي وleaf/CA قياسية طويلة العمر **للاختبار فقط**، ولا يُستدعى mkcert -install. root private key لا يغادر مجلده.

لا تغيير trust/firewall/admin افتراضياً. TrustCA مع ConfirmTrustStoreChange يدعم Windows CurrentUser Root فقط بواسطة certutil، دون elevation؛ non-Windows يرفض التغيير من السكربت حتى مع flags. Windows LocalMachine/service trust أو Linux/macOS system trust مهمة مسؤول منفصلة بتفويض وصلاحيات موجودة، لا sudo آلي. يُركّب PUBLIC root فقط، ثم يُزال يدوياً بعد التمرين؛ بصمة root من قناة مستقلة. Android debug يمكنه trust user CA عبر إعداد debug-only يراجعه مالك Android؛ release يعتمد system/MDM-approved roots ولا private CA داخل APK ولا trust-all. لا تغيّر Android source/release trust أو تثبت شهادة على جهاز غير مفوّض عبر هذا الدليل.

## توقيع إصدار وتحقق خارجيان

Sign-Release.ps1 يحتاج ConfirmOwnerSigning وprivate key ملف يقدمه المالك خارج repo/package، مع trusted public key مستقل خارج repo/package أيضاً؛ لا ينشئ signing key. OpenSSL Ed25519 افتراضي، أو minisign موثوق مع owner-approved unencrypted key (-W) بلا invented password API. مسار encrypted Ed25519 يأخذ PrivateKeyPasswordEnvironment اسم متغير فقط؛ المفتاح غير المشفر يستخدم stdin فارغاً دون prompt. الملفات الخاصة يجب أن تكون محمية من المستخدمين غير المخولين قبل الاستدعاء.

```powershell
.\scripts\Sign-Release.ps1 -PackageDirectory $env:GOVTASK_FROZEN_PACKAGE `
  -OutputDirectory $env:GOVTASK_NEW_SIGNATURE_DIRECTORY -ReleaseId $env:GOVTASK_RELEASE_ID `
  -OwnerPrivateKeyFile $env:GOVTASK_OWNER_SIGNING_KEY `
  -TrustedPublicKeyFile $env:GOVTASK_PINNED_RELEASE_PUBLIC_KEY -ConfirmOwnerSigning
.\scripts\Verify-Release.ps1 -PackageDirectory $env:GOVTASK_FROZEN_PACKAGE `
  -ManifestPath $env:GOVTASK_RELEASE_MANIFEST -SignaturePath $env:GOVTASK_RELEASE_SIGNATURE `
  -TrustedPublicKeyFile $env:GOVTASK_PINNED_RELEASE_PUBLIC_KEY `
  -VerificationScratchDirectory $env:GOVTASK_PRIVATE_VERIFICATION_SCRATCH
```

Manifest detached govtask-release-v1 يوقع **bytes** manifest، مع SHA256 lowercase64 وlength لكل ملف وقائمة كاملة. يرفض verifier symlink/junction، traversal/absolute/Windows aliases، duplicate/unsafe names، missing/unlisted/tampered files أو key من نفس package. الأسماء المدعومة ASCII آمنة؛ ملفات secrets/backups/runtime/.git/build-lock مرفوضة. verification لا يغيّر package أو keys؛ ينشئ snapshot قصير العمر للـmanifest/signature العامين في scratch خارجي0700 ليحقق ويحلل نفس bytes دون download swap، ثم يحذفه. لا رفع أو نشر. signer/deployer شخصان/مرحلتان مستقلتان؛ deployer يعيد التحقق ويفرض version/expiry/rollback/approval على ملفات immutable قبل cutover. Windows .bat/.cmd wrappers ترفض metacharacters في paths/args؛ passwords تبقى env/stdin.

Sign-ApkRelease.ps1 مستقل ويحتاج unsigned release APK وowner-supplied keystore خارج repo وConfirmOwnerSigning وأسماء password env. apksigner من PATH/SDK موجود فقط؛ لا تنزيل tools/accept licence أو توليد production/debug key. يخرج APK جديداً خارج repo ويتحقق منه دون upload؛ لا يجعله MDM/RESTRICTED معتمداً. debug signing العادي من Android build ليس production signing ولا بديل keystore مؤسسي. minisign/apksigner غير متوفرين هنا فمسارهما لم يُنفذ.

Browser JavaScript self-verify لا يهزم compromised host/source؛ توقيع release خارجي ليس إثبات E2EE ولا يسمح RESTRICTED في browsers. راجع deploy/linux/RELEASE-SIGNING-AR.md وlicense/security gates.

## نتائج المرحلة الجديدة وحدود البناء

نجح20 فحصاً اصطناعياً للأدوات: OpenSSL Ed25519 صحيح/encrypted-key-env، wrong-key/tamper/unlisted/signed traversal/symlink/package-key رفضت، وOpenSSL DNS/IP وmkcert SAN/chain و0700/600 ناجحة بلا trust changes؛ missing consent/non-Windows TrustCA رفضا. ثم نجحت3 negatives لتوقيع manifest ذي SHA uppercase/string length/duplicate file، واختبارات AuditDb fourth/distinct وSourceKeys بأسباب الرفض المقصودة، دون API process. أصلح اختبار الحسابات dictionary-adapter bug بواسطة CLR ConnectionString setter؛ لا نعد rejection لسبب خاطئ نجاحاً. الدليل TMP/opencode/govtask-sign-https-tests-m14_rk6v؛ test keys فقط خارج repo. نجح quarantine017 للـfamilies/tokens وMFA pending/backup codes/recovery tickets مع cleared seeds وFORCE RLS، وsnapshot أقدم بلا هذه الجداول؛ دليل TMP/opencode/govtask-recovery17-test-5v6t1t37.

المصدر/API الجديد يفرض refresh-family rotation وpermissions وpersistent scheduling؛ optional AuditDb مستخدم رابع read-only. لا نعيد كامل acceptance suite الخاصة بالـparent هنا. **لم يُبنَ whole package جديد أثناء عمل agents الآخرين**؛ package المذكور أدناه نتيجة المرحلة012 السابقة، وليس release017/current source. البناء/SBOM النهائي مؤجل حتى إعلان انتهاء العمل، دون polling. Windows5.1 runtime/trust/ACL وminisign/apksigner وnginx/systemd غير مختبرة؛ PS7 parser/اختبارات الأدوات لا تعوضها. لا مفاتيح إنتاج أو توقيع إنتاج/publish/deploy؛ التواقيع الفعلية في هذه المرحلة اصطناعية فقط.

Parser الحالي للسكربتات15 نجح تحت pwsh7.7.1، وgit diff --check ناجح. اختبارات نهائية أثبتت signing غير مشفر دون prompt وpackage unchanged ورفض scratch داخله وwrong key؛ verifier لا يكتب داخل package. Windows5.1 غير متوفر فعلياً ولم ندّع تشغيله. apksigner/minisign غير متاحين فلم يُنفّذ مسارهما؛ أدوات Android لا تقبل SDK/NDK licences أو تصدر production/debug keys تلقائياً. مراجعة Android manifest/appId/debuggable/native freshness مسؤولية مالك الحزمة قبل أي signing.

SQL quarantine017 يوقف pending Outbox deliveries أيضاً بـnext_attempt=infinity وcleared leases، بلا fake published_at؛ نجح صف اختبار واحد وold-column-absent snapshot. إعادة تسليم هذه notifications ليست تلقائية بعد استرداد الجهاز بل بمراجعة operator.

## آخر متابعة A14 على020

نجح Test-Recovery.mjs باستقلال كامل:32 جدولاً/28 غير فارغ، real Production020 TLS/RuntimeGuard وcertified WASM devices وWORK/FINANCE packets وexpense approved/immutable events وTMA2؛ encrypted age backup وclean restore وall hashes/relationships/audit وإلغاء access/refresh/MFA/recovery، و494 effective ACL entries تطابقت. Original token وvalid new-key JWT بsession القديم401، وإعادة API/worker مرتين بلا duplicate Outbox/occurrences. آخر backup0.602s وrestore0.650s وtechnical RTO14.054s، RPO0s للfixture quiesced فقط. التفاصيل وجدول counts في DISASTER-RECOVERY-AR؛ لا قياس client/Web/Android/root-custody recovery أو production SLA.

يقرأ الاختبار helper prelude ولا يعدل tests/clients أو acceptance DBs، ويستخدم private copies للserver/WASM؛ لا whole source build أثناء agents. parent commit2613c33 محفوظ: API/nginx units فقط وnon-root/logging-off/JSON template/PS5-safe process handling. apksigner SDK37/version0.9 متاح الآن (الملاحظة القديمة عن عدم توفره تاريخية)، لكن immutable unsigned baseline مع checksum غير متاح تحت artifacts؛ لن نقرأ ongoing Android build outputs أو ندّعي signing test/production signing. Windows5 runtime وسيناريو client recovery تبقى غير مختبرة.

## حدود التحقق في هذه المهمة

توفرت .NET 10.0.405 وPostgreSQL 18.7 وage v1.4.0. ثُبّت PowerShell v7.7.1 محمولاً في مجلد TMP المعتمد، من release GitHub الرسمي مع مطابقة SHA256 لملف hashes.sha256 الرسمي، دون sudo/cask. نجح parser للسكربتات الـ11 ونجحت Backup/Restore وSetup فعلياً على بيانات اصطناعية معزولة؛ التفاصيل والقياسات في دليل التعافي.

نجح Build-Crypto -SkipAndroid -BuildWeb بـrustup1.101.0 الرسمي وwasm-bindgen0.2.132 خلال61.427 ثانية، ونجح رفض NDK المفقود دون تغيير JNI. آخر frontend run:6 ملفات و73 اختباراً ناجحاً. Build-Local -SkipAndroid النهائي إلى artifacts/OperatorBuild-Final-3719d4d045 نجح ويضم crypto:assets/WASM/glue/NotoSansArabic في API/wwwroot؛ تطابقت hashes لملفات dist العشرة، ومعها scripts/deploy والأدلة والمigrations المكتشفة001–012. Microsoft.OpenApi الفعلي2.7.5 وDLL يطابق مكتبة NuGet2.7.5؛ declared minimum2.0.0 ليس resolved package. Fresh Setup وBackup/Restore الحقيقي الأقل امتيازاً نجحا حتى012 على الجداول22 بلا admin override، مع audit metadata-only وactor reset؛ التفاصيل بدليل التعافي.

لم يُبنَ APK release أو JNI فعلي بسبب غياب NDK، ولم يبدأ API production من الحزمة أو يُنفذ توقيع/نشر. لا تثبت هذه النتائج Windows PowerShell5.1 runtime أو E2EE/قبول الإنتاج. nginx/systemd غير متوفرين ولم تُفحص القوالب بأدواتهما. أفاد parent بأن SBOM يضم535 مكوّناً ومراجعة التراخيص ما زالت pending؛ هذه بوابة إصدار وليست موافقة نشر من نجاح البناء.
