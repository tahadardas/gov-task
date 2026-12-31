# خطة التعافي من الكوارث — نسخ age محمولة

## النطاق والأسرار

النسخة تشمل قاعدة التطبيق المخصصة كاملة، بما فيها `core` و`auth` و`jobs` وextension dependencies مثل pgcrypto، مع مجلد ciphertext اختياري إذا خزنت الملفات خارج DB. لا توجه backup service إلى قاعدة مشتركة مع تطبيقات أخرى. تحتوي auth على hashes وحالة MFA محمية؛ تعامل معها كمادة شديدة الحساسية. لا تشمل cluster globals أو كلمات مرور أدوار PostgreSQL أو ملفات الاتصال/JWT/TLS أو مفاتيح MLS الخاصة بالعملاء. هذه تُدار وتُسترد من مخازن أسرار مستقلة، وليس من repo أو backup DB. اختيار schemas فقط قد يحذف extensions اللازمة؛ dump الكامل المقصود يتفادى ذلك.

التشفير باستخدام binary رسمي موثوق لـ`age`، لا DPAPI أو crypto مخصص. ولّد recipient والمفتاح الخاص بأداة age المعتمدة خارج المستودع، وسجّل provenance/hash للإصدار. ملف recipient عام يوضع لدى مشغّل النسخ؛ المفتاح الخاص لا يحتاجه هذا المشغّل، ويُحفظ في مخزن استرداد منفصل/offline مع نسخة احتياطية وdual control. لا تضع الاثنين مع النسخة. لا تولّد مفاتيح إنتاج أثناء تجربة السكربتات.

لا يكتب السكربت raw pg_dump على القرص: ينقل archive ثنائياً من stdout إلى stdin الخاص بـage دون PowerShell text pipeline. الاستعادة تنقل age مباشرة إلى pg_restore. ملفات المرفقات المصدرية يجب أن تكون مشفرة من التطبيق أصلاً؛ السكربت لا يستطيع إثبات ذلك ولا يحول تخزين plaintext إلى E2EE. لا تشمل مجلد أسرار ضمن `CiphertextDirectory`.

## أخذ نسخة

1. ابدأ نافذة صيانة وأوقف/جمّد كتابات API والهوية والجدولة والملفات طوال النسخ. dump DB متسق داخلياً لكن لا توجد atomic snapshot مع filesystem؛ حركة الملفات بعد فحص hash أو حذفها لا يعالجها السكربت. موافقة `ConfirmWritersQuiesced` مسؤولية المشغّل وليست أداة إيقاف.
2. طبّق migrations حتى 010 على الأقل بحساب الترحيل المستقل؛ 010 يمنح rt_backup قراءة core/auth/jobs/sequences وسياسات FOR SELECT USING(true) بلا BYPASSRLS، ويطبق FORCE RLS على auth مع سياسات identity/backup فقط. جهّز LOGIN مستقلاً يرث rt_backup ولا يرث أدوار runtime/admin ولا يملك DB/schema/table. credentials خارجية وTLS verify-full كما في دليل المشغّل. السكربت يرفض دائماً admin/BYPASSRLS/replication/CREATE ROLE/CREATE DB والملكية المباشرة أو الموروثة؛ **لا يوجد أي استثناء تشغيلي أو test override**.

3. pg_dump يستخدم --enable-row-security. قبل dump يتحقق السكربت من SELECT على جميع العلاقات وعدم صلاحيات كتابة الجداول، ومن سياسة rt_backup غير المشروطة لكل جدول RLS وعدم policy restrictive مطبقة على الحساب؛ تغيير سياسة/إضافة جدول دون grants/policy يفشل closed بدلاً من نسخة صفوفها ناقصة. يحتاج أي إصدار جديد مراجعة مستقلة للصلاحيات والنسخ، لا منح bypass لإصلاح فشل.
4. وجهة خارج repo على قرص ACL مقيد، ومساحة كافية. نفّذ:

```powershell
.\scripts\Backup-Local.ps1 -Destination $env:GOVTASK_BACKUP_DIRECTORY `
  -BackupService $env:GOVTASK_BACKUP_SERVICE `
  -RecipientFile $env:GOVTASK_AGE_RECIPIENT_FILE `
  -ConfirmWritersQuiesced
# أضف -CiphertextDirectory فقط عند وجود مخزن ملفات مشفرة خارجي فعلي.
```

5. لا تعتبر الحزمة مكتملة إلا بنجاح الأمر ووجود manifest. ‏`database.dump.age` وملفات `files/*.age` مشفرة؛ manifest يحوي SHA256 لكل archive ومسارات المرفقات وhash لمحتواها المشفر أصلاً ونسخة schema الفعلية في قاعدة المصدر وRowSecurityEnabled=true. لا يشترط أن تطابق أحدث migration في checkout؛ النسخ التاريخية قابلة للاسترداد ثم الترقية offline. سجل hash manifest الذي يطبعه السكربت في inventory مستقل محمي/موقّع. ملف manifest.sha256 المجاور وسيلة نقل فقط، ليس مصدراً للثقة. المسارات metadata؛ اجعل أسماء ملفات المخزن عشوائية لا أسماء أشخاص/وثائق.
6. انقل الحزمة المكتملة إلى نسخة خارجية/offline وتحقق من hashes؛ راجع retention/legal hold وسياسة منع الحذف. لا تحذف النسخة السابقة قبل تمرين الاسترداد. فشل backup يترك ciphertext جزئياً للتشخيص بلا manifest صالح؛ لا يُعاد استعماله كنسخة مكتملة.

## تمرين الاسترداد المعزول

1. اختر نسخة ذات manifest hash من inventory مستقل، لا قيمة يُمليها نفس القرص أو مهاجم. افحص trusted age/pg_restore وموافقة مصدر النسخة؛ dump غير موثوق قد ينفذ SQL أثناء الاستعادة، وليس مجرد ملف بيانات.
2. DBA يجهّز cluster/DB اختبار فارغة مع role استرداد مستقل يملك صلاحيات DDL المطلوبة ولا يُستخدم للـAPI. لا حاجة للـsuperuser أثناء تشغيل التطبيق؛ إذا احتاجت extension امتيازاً يُجهّزها DBA منفصلةً. الشبكة معزولة ولا خدمات كتابة أو إرسال إشعارات. Restore يرفض DB فيها user relations ولا يستخدم clean أو createdb أو إسكات الأخطاء.
3. جهّز مفتاح recovery الخاص في ملف خارجي محمي على آلة الاسترداد، ودوّر مفاتيح توقيع جلسات البيئة المستردة قبل أي تشغيل. لا تخلط signing key مع مفاتيح تغليف MFA أو MLS؛ الأخيرة تحتاج آلية استرداد مستقلة متوافقة مع البيانات.
4. نفّذ:

```powershell
.\scripts\Restore-Test.ps1 -BackupPath $env:GOVTASK_BACKUP_PACKAGE `
  -ExpectedManifestSha256 $env:GOVTASK_TRUSTED_MANIFEST_SHA256 `
  -RecoveryIdentityFile $env:GOVTASK_AGE_RECOVERY_IDENTITY_FILE `
  -RestoreService $env:GOVTASK_RESTORE_SERVICE `
  -ConfirmSigningKeysRotated -ConfirmServicesIsolated
# أضف -CiphertextDestination لمجلد جديد خارجي عند وجود مرفقات في النسخة.
```

5. يتحقق من hashes قبل DDL، ثم pg_restore ‏`--exit-on-error --single-transaction --no-owner --no-acl` ويتحقق من مطابقة schema version للـmanifest. أي فشل حقيقي يوقف العمل؛ لا تجاهل sequence error ولا ترقيع ثم ادعاء نجاح. عدم استعادة ACL مقصود: راجع grants على التنفيذ/الترحيلات واستعدها في transaction مستقلة بحساب مخوّل، ولا تعِد تشغيل migrations المسجلة وغير idempotent فوق نسخة كاملة. بعد quarantine يمكن تشغيل Setup على هدف الاسترداد المعزول لتطبيق migrations الأحدث المكتشفة بترتيبها قبل release حديث؛ لا ترقي قاعدة المصدر أثناء التمرين.
6. سكربت deploy/sql/invalidate-restored-sessions.sql يُنفَّذ دائماً: يصفر gov.user_id/device_id/session_id/role transaction-local، ويلغي sessions/challenges/devices ويجمد channels ويلغي reminders غير المكتملة ويصفّر leases. منذ015 يلغي auth.refresh_family وauth.refresh_token ويستهلك tokens؛ منذ017 يلغي/يستهلك auth.mfa_pending وauth.mfa_backup_code وauth.recovery_ticket ويمسح protected_seed. هذه **أسماء مراجَعة من migrations** لا اكتشاف SQL عشوائي؛ to_regclass يحمي snapshots الأقدم من undefined-table، ويُفشل اختلاف column/schema غير المراجع. تُعطّل FORCE مؤقتاً على كل الجداول المعروفة قبل trigger cascades ثم تُعاد داخل transaction، بلا منح runtime/bypass دائم. يتحقق من عدم بقاء family/token/ticket/MFA/session قابل للاستعمال. منذ012 تضيف triggers metadata-only وactor NULL؛ زيادة audit counts متوقعة ولا تُحذف. Issuer/token خارجي غير هذه الجداول يحتاج إلغاءه أيضاً وSQL مراجَع عبر SessionInvalidationSqlPath؛ confirmation لا يثبت إلغاء issuer أو تدوير keys.
7. المرفقات تُفك إلى ciphertext الأصلي في مجلد جديد بلا overwrite وتُفحص ContentSha256. failure بعد DB restore يبقي DB مستعادة لكن offline وربما ملفات جزئية؛ لا تحاول promotion ولا retry فوق DB غير فارغة. أعد التمرين إلى هدف جديد أو نفذ تنظيفاً مفوّضاً ومحدداً.

## قبل العودة للخدمة

- وثّق النسخة والـhash والوقت وأعداد الجداول/الملفات ونتائج session revocation ومالك الوظائف SECURITY DEFINER وصلاحيات runtime الفعلية. الاستعادة تجعل دور restore مالكاً؛ لا تجعل API مالك الجداول أو وظائف definer.
- قارن audit وحالة العضوية مع المصادر الموثوقة بعد نقطة الاستعادة؛ لا تُحيِ جهازاً أُلغي بعد النسخة. حافظ على قنوات مجمدة حتى إعادة تسجيل الأجهزة وتوافق MLS epochs والتحقق من سياسة RESTRICTED. استعادة server DB لا تستعيد client keys ولا تضمن فك المحتوى.
- أعد توليد reminders/outbox والسياسات بعد مراجعة لتجنب إرسال مكرر؛ لا تُعيد jobs القديمة تلقائياً. اختبر login/MFA والتفويض وHTTPS والمرفقات ورفض جلسة قديمة وتوقف التطبيق عند غياب DB.
- يوافق مالك الخدمة والأمن على cutover بتغيير اتصال خارجي مقيد وبعد خطة رجوع؛ السكربت لا ينفذ promotion أو يبدأ خدمة أو يفتح جداراً. اجعل الأصل/shipping client ثابتاً وخاضعاً لتحديث موثوق.
- سجّل RPO/RTO المُقاسين ووافق على الهدف وفق أثر العمل؛ القياسات أدناه اصطناعية صغيرة وليست أداء إنتاج مثبتاً. التمرين دوري وبعد كل تغيير schema/هوية/مفاتيح، مع مراجعة احتفاظ ونسخة خارج الموقع.

## نتائج التمرين الاصطناعي — 2026-12-31

ثُبّت PowerShell v7.7.1 محمولاً من `https://github.com/PowerShell/PowerShell/releases/tag/v7.7.1` في TMP المعتمد دون sudo/cask. SHA256 لأرشيف osx-arm64 هو `3f52dfa9246041c054f5014f43662e0823c25ad4a0e61401c878ad15b7863e27`، مطابق لـhashes.sha256 من نفس release الرسمي عبر HTTPS؛ هذه مطابقة release manifest وليست تحقق توقيع مستقل.

| فحص فعلي | النتيجة |
|---|---|
| Parser لجميع scripts الـ11 تحت pwsh 7.7.1 | نجاح؛ ليس إثبات Windows PowerShell 5.1 runtime |
| المصدر النهائي المستقل | govtask_setup11_ddf98110b0، أُنشئ واكتشف migrations001–012 ثم زُرعت بيانات اصطناعية فقط؛ لا تعديل لأي DB قبول يملكها parent |
| حساب backup الحقيقي | LOGIN جديد govtask_backup_login_988689860a؛ current_user=session_user، عضويته الوحيدة rt_backup، بلا super/BYPASS/CREATE ROLE/CREATE DB/ownership |
| الصلاحيات والبيانات | جميع الجداول الـ22 غير فارغة؛ تطابق count وrow fingerprint للحساب الحقيقي مع operator على كل جدول؛ SELECT متاح للجميع ولا INSERT/UPDATE/DELETE/TRUNCATE |
| Backup-Local | نجاح بـ--enable-row-security والسياسات الحقيقية، بلا test override أو SET ROLE أو حساب DBA في مسار النسخ؛ PostgreSQL18.7 عبر socket خاص 0700 للاختبار فقط، بلا تغيير TCP auth |
| Restore-Test النهائي | نجاح إلى govtask_restore12_868a2dda33 الجديدة؛ restore service اختير صراحةً بحساب operator للاختبار المعزول فقط، لا fallback ولا promotion |
| محتوى الاستعادة | تحقق كل الجداول22: counts متطابقة للجداول21، وaudit ارتفع10→16 بالأحداث الستة المتوقعة؛ fingerprints متطابقة للجداول16 غير المعدلة، وصفوف audit الأصلية محفوظة، والمصدر لم يتغير |
| quarantine | 3 sessions و3 devices و3 challenges ملغاة/مستهلكة، 4 channels مجمدة، reminder عدد2 ملغيان وleases فارغة؛ FORCE RLS true للجداول auth الأربعة وchannel/reminder |
| hashes/audit | تطابق SHA256 لكل archive والملف الاصطناعي4096 بايت؛ manifest schema12 وRowSecurityEnabled=true. hashes لسلسلة audit16 صحيحة؛ أحداث الإلغاء الجديدة6 كلها actor NULL وcontext={} رغم تمرير actor قديم عمداً في اتصال الاختبار؛ لا NEW/OLD plaintext JSON |
| رفض الحسابات غير الآمنة | admin وBYPASSRLS وowner logins رُفضت قبل إنشاء output؛ أزيلت فقط fixture roles/schema السلبية التي أنشأها هذا الاختبار، ولم يُغيَّر الحساب الصحيح |
| اكتشاف migrations | Fresh Setup نجح حتى012؛ 011 finance-writer trigger و012 identity-audit/bind permission، بلا جدول بيانات جديد بعد010. أعيدت تجربة النسخ/الاستعادة الفعلية على012، دون كامل acceptance suite |

**القياس النهائي على012:** Backup wall-clock ‏0.539 ثانية؛ Restore wall-clock ‏0.586 ثانية، شاملاً pwsh والتحقق/DB restore/quarantine/audit/ملف واحد. هذا RTO تقني اصطناعي محدود وليس RTO خدمة إنتاجية: لا يشمل توفير الأدوات/DB أو مراجعة بشرية أو استرداد أسرار/MFA/MLS أو cutover. جميع جداول المصدر22 تحمل بيانات صغيرة؛ لا تستنتج throughput أو هدف إنتاج. RPO هو snapshot المختار وليس ضمان تغييرات بعده.

manifest SHA256 النهائي على012: `4d420ae3709eaa1232c72c9528cac19a628e1b61d1294d00a9277832b17d9e93`. الدليل في TMP المعتمد داخل govtask-backup-rls10-y2_croft، وschema12 في test-context.json مع backup12-output.txt وrestore12-output.txt. الحزمة/المفاتيح الاختبارية خارج repo وبصلاحيات مقيدة. بقيت DBs الاختبار للمراجعة؛ تنظيفها قرار مخوّل محدد. النتائج الحالية تستخدم login حقيقياً محدوداً، لا استثناء إداري.

نجحت سابقاً اختبارات age v1.4.0 لبيانات2 MiB ومفتاح خاطئ/ciphertext معدل ورفض manifest/hash خاطئ وDB غير فارغة. الاختبار الحالي focused backup/RLS/audit حتى012؛ لم يُعَد كامل API acceptance الخاص بالـparent. الإنتاج يحتاج مراجعة مستقلة لـgrants/policies/definer ونسخة كبيرة على البنية الفعلية. لم يبدأ API مسترد ولم تُصدر tokens أو مفاتيح توقيع إنتاج؛ تأكيد key rotation ليس اختبار JWT/cookie قديم. لم تُختبر أعطال فقدان ملف/امتلاء قرص/فشل quarantine متعمد أو Windows أو مفاتيح عميل فعلية أو nginx/systemd. DataProtection/MFA خارج DB backup وتحتاج مخزن استرداد مستقلاً.

## تحقق إضافي للـrefresh/MFA/recovery — schema017

Fresh Setup مستقل نجح إلى017 في govtask_recovery17_bb52c516d9. أُنشئت حالة اصطناعية active لكل refresh family/token وMFA pending/backup code/recovery ticket/session/device/challenge/channel. تشغيل SQL quarantine المراجع في transaction أعاد جميع تسعة state checks إلى0، واستهلك/revoked كل tokens/codes/tickets ومسح protected_seed؛ FORCE RLS أعيد true للجداول الاختيارية الخمسة، ولا SYNTHETIC_PENDING_SEED أو NEW/OLD row JSON في audit. Snapshot مستقل أقدم بلا تلك الجداول مرّ أيضاً دون undefined-table. الدليل TMP/opencode/govtask-recovery17-test-5v6t1t37.

منذ016 توجد delivery leases في jobs.outbox: quarantine يوقف unpublished rows بـnext_attempt=infinity ويصفر lease_token/lease_until **دون تعديل published_at أو ادعاء وصول إشعار**. يتحقق من أربعة columns المراجَعة، ويتخطى schema القديم دونها، ويُفشل schema16 ناقصاً. نجح اختبار pending Outbox واحد بقي unpublished لكنه غير قابل dispatch، وsnapshot قديم بلا delivery columns نجح. لا تُستأنف تلك الصفوف إلا بعد مراجعة مصدرها وعضوياتها ومنع التكرار؛ reminders ملغاة وoccurrence history محفوظة.

هذا **اختبار SQL quarantine مركز** وليس إعادة whole backup/restore017 أو API acceptance. آخر whole backup/restore المقاس أعلاه كان012. API الجديد يدير single-use refresh families/permissions وpersistent delivery/MFA؛ backup grants والسياسات للجداول الجديدة تُراجع مع migrations13–17 قبل backup إنتاجي. لا تحوّل refresh replay إلى retry تلقائي، ولا تستعد MFA pending أو recovery ticket صالحاً. Signed public crypto authority/revocation state يبقى metadata للمراجعة؛ SourceKeys/private MLS authority لا تُخزن على الخادم أو في النسخة. تبقى قنوات RESTRICTED مجمدة/blocked إلى استرداد managed devices وثقة العميل الحقيقية.

Final package/build وSBOM للمرحلة الجديدة مؤجلان أثناء عمل agents الآخرين؛ لا نشر أو signing إنتاج. أدوات Sign/Verify تستخدم owner-provided keys خارج repo/package؛ لا يوجد CA/signing/private recovery key في الحزمة. Schema/source changes بعد الاختبارات تحتاج review وإعادة تمرين مناسبة، لا ادعاء أن قبول012 يثبت017.

## A14 الكامل النهائي — schema020، بيانات حقيقية التشفير اصطناعية المحتوى

نجح scripts/Test-Recovery.mjs باستخدام **prelude فقط** من test helper المشترك، دون تعديل/تشغيل بقية اختبارات119/310/89/70 أو أي fixture عميلة. نُسخت server Release binaries وWASM Node إلى مجلد خاص مع SHA256 مقارنة بالأصل، ثم أُنشئت DB جديدة crypto_6759f3ec5119 وترحيلات001–020 وحسابات Production منفصلة. لا gov data أو acceptance DB أو Android/Web build mutations، ولا whole package build أثناء UI agents.

- Real Production Kestrel HTTPS وRuntimeGuard020 وGET ready200؛ owner/peer مسجلان عبر API مع credential من WASM authority.sign_cert وidentity.enroll، لا login-only أو fake certificate.
- WORK/FINANCE groups فعلية من OpenMLS، key packages/claim/commit/welcome عبر API، ورسائل AEAD/AAD فعلية فُكّت على النظير. Expense واحدة approved:3 بحدثين immutable و3 FINANCE packets؛ WORK packet واحدة، receipt TMA2 حقيقية binary، expense link/download وattachment.open ناجحة.
- MFA pending و10 backup codes وrecovery ticket وrefresh families/tokens أُنشئت عبر API/step-up/P256، لا مجرد rows خالية. أُوقف **API/worker الخاص بهذا الاختبار فقط**؛ أضيف pending lease اصطناعي بعد الوقف لاختبار pause، ثم ثُبّت snapshot.
- LOGIN a14_backup_6759f3ec5119: current_user=session_user، عضوية واحدة rt_backup، بلا SUPER/BYPASS/CREATE/ownership. Counts/fingerprints لكل32 جدول تطابقت مع operator، ثم pg_dump --enable-row-security مباشرة إلى age. Recipient في public-recipient، private age key في private-recovery؛ ملفات client/TLS/JWT/role/wrapping secrets خارج backup.
- Restore-Test الفعلية إلى DB فارغة مستقلة a14_restore_6759f3ec5119؛ hashes لكل encrypted archive وreceipt ciphertext مطابقة. لا raw dump على القرص ولا --clean أو restore فوق المصدر. manifest SHA256: `f3aebb1d72393d3c4f97646136b8769a1bb65415e213db27f0da7fc3aacbab2e`.
- Counts/fingerprints لكل الجداول قورنت؛ immutable financial data/packet/attachment/history relationships محفوظة، audit الأصلي47 rows محفوظ bytes، وزاد20 metadata recovery events إلى67، كلها actor NULL/context={} وسلسلة SHA256 صحيحة. حالات access/refresh/MFA/recovery كلها ملغاة/مستهلكة، protected_seed ممسوحة، channels مجمدة، reminders ملغاة، pending Outbox paused/infinity وleases فارغة دون fake published_at.
- لأن --no-acl مقصود، استُخرجت ACL metadata الأصلية المراجَعة من fixture المصدر وأعيدت في transaction مستقلة؛ شملت schema/table/column/function/sequence REVOKE/GRANT ولا role passwords. **494 effective ACL entries** تطابقت مع المصدر، وFORCE عاد لكل علاقة لديها RLS، وpublished Outbox الأصلي لم يتغير. لا تعِد migrations غير idempotent على snapshot كامل؛ default PUBLIC function EXECUTE بعد no-acl ليس بديلاً عن صلاحيات المصدر. Host الجديد اجتاز Production RuntimeGuard بحسابات non-owner/non-super.
- Signing key الاختبارية دُوّرت؛ original access token أعطت401. ثم مُنحت JWT جديدة **valid HS256 signature under new issuer key** وclaims/session tuple القديم (بدون endpoint/backdoor)، فأعطت401 على auth/me وcontent أيضاً. هذا يثبت DB session/device invalidation لا مجرد فشل signature القديمة.
- API/worker restart مرتان مع انتظار دورة5s لكل واحدة؛ Outbox8 وoccurrences0 بلا duplication أو resurrected state/leases. المصدر quiesced ظل بنفس all-table fingerprints. No new user/device enrollment أو automatic principal/root repair.

| الجدول | source | restored |
|---|---:|---:|
| auth.app_user | 3 | 3 |
| auth.device | 3 | 3 |
| auth.device_challenge | 6 | 6 |
| auth.mfa_backup_code | 10 | 10 |
| auth.mfa_pending | 1 | 1 |
| auth.organisation | 1 | 1 |
| auth.recovery_ticket | 1 | 1 |
| auth.refresh_family | 3 | 3 |
| auth.refresh_token | 3 | 3 |
| auth.session | 3 | 3 |
| auth.user_permission | 0 | 0 |
| core.attachment | 1 | 1 |
| core.audit_event | 47 | 67 |
| core.channel | 4 | 4 |
| core.channel_device | 4 | 4 |
| core.expense | 1 | 1 |
| core.expense_event | 2 | 2 |
| core.idempotency | 5 | 5 |
| core.key_package | 2 | 2 |
| core.key_package_claim | 2 | 2 |
| core.membership_update | 2 | 2 |
| core.obstacle | 0 | 0 |
| core.obstacle_event | 0 | 0 |
| core.packet | 4 | 4 |
| core.schema_version | 20 | 20 |
| core.task | 1 | 1 |
| core.task_member | 1 | 1 |
| core.task_transition | 2 | 2 |
| core.welcome | 4 | 4 |
| jobs.outbox | 8 | 8 |
| jobs.reminder | 1 | 1 |
| jobs.reminder_occurrence | 0 | 0 |

**آخر قياسات A14:** backup0.602s، decrypt/restore/quarantine0.650s، technical RTO14.054s من بدء الاستعادة إلى checks/ACL/Production startup وrestart cycles (يتضمن11s انتظار مقصود). Technical RPO0s للfixture فقط: لم توجد writes بعد snapshot، وثبت المصدر unchanged؛ ليس offsite/production RPO SLA. لا تقارن هذه العينة الصغيرة بزمن disaster production.

الدليل النهائي: TMP/opencode/govtask-a14-020-P2l5eJ/A14-RESULT.json؛ يحتوي counts/fingerprints/checks/times لا client secrets. Client secret state/TLS/DP/JWT/role secrets محفوظة خارج encrypted backup في private fixture directories، وليست أصول نشر. تبقى unmeasured: Web/Android/client MLS/MFA/key recovery، principal/root custody وإعادة اعتماد الأجهزة بعد quarantine، real user availability، offsite replication/cutover/production RTO. API ready/old tokens401 لا يعني أن مستخدماً أعيد تشغيله بنجاح؛020 governance fail-closed ولا automatic admin recovery.

Baseline parent2613c33 (non-root API/nginx only، logging off، JSON Production template، PS5-safe process handling) محفوظ دون overwrite. apksigner الحالي SDK37/version0.9 اكتُشف، لكن لا immutable unsigned APK + prior SHA256 تحت artifacts حالياً؛ لا نقرأ active Android build output أو ننشئ substitute APK لإدعاء test signing. APK test مؤجل لحين نسخة ثابتة يوفرها المالك، ولا production signing keys أو generation/deploy. Whole package/source build ينتظر انتهاء UI agents؛ parent suite results ليست إعادة acceptance نفذناها هنا.
