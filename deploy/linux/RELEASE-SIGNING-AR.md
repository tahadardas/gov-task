# خطة توقيع والتحقق من إصدار Linux — لا نشر منفذ

لم يُولَّد مفتاح إنتاج ولم يُوقَّع أو يُنشر إصدار في هذه المهمة. استخدم أداة خارجية موثوقة: minisign (Ed25519) أو OpenSSL 3 مع Ed25519؛ لا crypto مخصص ولا توقيعاً بمفتاح JWT/TLS/age/Android. التفويض والمفتاح الخاص في خدمة توقيع/offline خارج repo والحزمة، مع فصل مسؤول البناء عن مسؤول الموافقة والتوقيع وdual control.

## حزمة الإصدار وموافقة البناء

1. ثبّت release/source revision ومحتوى migrations قبل البناء؛ لا تعبّئ checkout يتغير أثناء العمل المتوازي. سجل source SHA وحالة dirty، إصدارات الأدوات وlockfiles ومصدرها ونتائج القبول/SBOM. نجاح build ليس قبول أمان أو تفويض نشر.
2. `Build-Crypto.ps1 -SkipAndroid -BuildWeb` يستخدم rustup target الرسمي وwasm-bindgen CLI المطابق للـcrate؛ ثم `Build-Local.ps1` يشغّل crypto:assets قبل web build، ويضم الويب/WASM إلى API/wwwroot. artifact لا يحتوي بيئة الإنتاج أو JWT/TLS/key ring أو بيانات DB/backups أو credentials أو private signing key. لا تجمع مجلد runtime أو مخزن أسرار ضمن tar.
3. Android عند طلبه يخرج `GovTask-release-unsigned.apk` فقط عبر assembleRelease. unsigned APK ليس إصدار Android معتمداً ولا يصلح للتثبيت النهائي؛ توقيع Android بالمفتاح المؤسسي خارج المستودع عملية منفصلة مفوّضة، وليست نفس مفتاح Ed25519 الخاص بحزمة Linux. لا تستبدله بـdebug أو APK موقع بمفتاح مجهول.
4. جهّز archive immutable في staging منفصل، وmanifest UTF-8 ثابت البايتات يذكر release ID/source SHA، أسماء الملفات وSHA256/الأحجام، SHA256 للـarchive النهائي، versions ومدة دعم/صلاحية الإصدار، schema compatibility ورقم إصدار متزايد. manifest detached خارج archive حتى لا ينشأ اعتماد hash دائري. توثيق manifest أو canonicalization يجب أن يكون متفقاً قبل التوقيع؛ لا تغيّر bytes بعده.

## خيار minisign

أوامر خطة فقط؛ جميع المتغيرات والمسارات يجهزها المشغّل خارج repo، ولا يطبع محتوى المفتاح:

```sh
minisign -Sm "$GOVTASK_RELEASE_ARCHIVE" -s "$GOVTASK_RELEASE_SIGNING_KEY"
minisign -V -m "$GOVTASK_RELEASE_ARCHIVE" -p "$GOVTASK_PINNED_RELEASE_PUBLIC_KEY"
```

minisign يوقع archive نفسه؛ signature detached لا تحتوي private key. بعد تحقق signature راجع manifest الداخلي/الخارجي والـhashes والأسماء. public key مثبت مسبقاً من قناة ثقة مؤسسية مستقلة، لا مفتاح يأتي من نفس archive أو mirror. تحقق من provenance لأداة minisign نفسها. رفض توقيع خاطئ أو unknown signer أو rollback قديم واجب حتى لو SHA256 صحيح.

## خيار OpenSSL Ed25519

يتفق الفريق على بروتوكول manifest-detached؛ استخدم مفتاح Ed25519 خارجي مُجهّز مسبقاً ولا تولّده هنا:

```sh
openssl pkeyutl -sign -rawin -inkey "$GOVTASK_RELEASE_SIGNING_KEY" \
  -in "$GOVTASK_RELEASE_MANIFEST" -out "$GOVTASK_RELEASE_SIGNATURE"
openssl pkeyutl -verify -rawin -pubin -inkey "$GOVTASK_PINNED_RELEASE_PUBLIC_KEY" \
  -in "$GOVTASK_RELEASE_MANIFEST" -sigfile "$GOVTASK_RELEASE_SIGNATURE"
```

Ed25519 يوقع bytes manifest مباشرة؛ لا تضف SHA256 على شكل خوارزمية pkeyutl عشوائية. نجاح verify يثبت bytes manifest فقط؛ قارن archive SHA256 بقيمته الموقعة قبل فتحه، ثم قارن جميع ملفات الحزمة بقائمة manifest. لا تقبل manifest أعيدت كتابته أو مفتاحاً عاماً من المصدر غير الموثوق نفسه.

## تحقق الجهاز والعودة للخدمة

- verifier يفشل closed عند tool/signature/hash/expiry/source/schema mismatch أو signer غير معتمد. تحقق من عدم rollback حتى لحزمة موقعة صحيحة قديمة، ومن سياسة تدوير/revocation للمفتاح العام. signature/hash وحدهما لا يثبتان جودة المصدر أو صدق اختبارات الناشر.
- افحص قائمة archive قبل الاستخراج: لا absolute/.. أو symlink/hardlink خارجي أو device files أو ملفات أسرار، ثم استخرج في مجلد staging جديد غير root بصلاحيات محدودة، لا فوق حزمة نشطة. افحص file hashes والجرد وقابلية القراءة وعدم كتابة التطبيق إلى الكود/wwwroot.
- قبل تفعيل إصدار: نسخة DB مشفرة مجرّبة، migrations متسلسلة مع مراجعة grants/definer، ثلاثة اتصالات TaskDb/IdentityDb/SchedulerDb بحسابات مختلفة non-super/non-owner، trusted HTTPS/CSP/Trusted Types، فحص ready حسب backend الفعلي، واختبارات رفض الجلسات والأجهزة. metadata readiness لا تعوّض اختباراً أمنياً.
- مفاتيح TLS/JWT/DataProtection/age وملفات env تُحقن خارج الإصدار وبصلاحيات مختصة فقط. الحزمة الموقعة لا ينبغي أن تصبح وسيلة نقل أسرار.
- موافقة نشر منفصلة، نافذة صيانة، cutover محدود ومراقبة وخطة rollback للـapp/schema، مع منع resurrected sessions/devices وإشعارات مكررة عند استرداد DB. لا تفتح firewall أو تنشر أو تشغّل root تلقائياً من حزمة الإصدار.

## حالة الحزمة الحالية

Build-Local -SkipAndroid النهائي نجح في artifacts/OperatorBuild-Final-3719d4d045؛ ملفات wwwroot العشرة تطابق dist وتشمل WASM/glue والخط العربي. الحزمة تضم scripts وdeploy/linux وdeploy/sql والأدلة الأربعة وmigrations001–012 للمراجعة/الاسترداد. Build/Start تستهدف source checkout وليست ناشراً تلقائياً؛ Linux يُجهَّز بعد تفويض مستقل. Microsoft.OpenApi الفعلي2.7.5 وDLL مطابق لحزمة NuGet2.7.5 لا2.0.0. Fresh Setup وbackup/RLS/restore focused نجحا حتى012، مع إعادة ضبط actor وaudit metadata-only وحفظ السلسلة؛ لا جداول بيانات جديدة بعد010. readiness يقرره backend ولا schema ثابت في سكربت. لم يُوقَّع/يُنشر البناء ولا يمنح موافقة إنتاج.

بحسب parent، SBOM يضم535 مكوّناً ومراجعة licenses pending؛ يلزم إغلاقها قبل إعادة توزيع الحزمة بما فيها الخطوط، مع موافقات الأمن/MLS/Android المستقلة. هذه خطة مراجعة لا خدمة توقيع أو ناشر فعلي. يلزم تمرين بمفاتيح اختبار غير إنتاجية واختبارات رفض signature/hash/rollback قبل اعتمادها.

## أدوات owner-signing الحالية — مرحلة13–17

الحزمة012 أعلاه تاريخية. لا whole package/build جديد أثناء agents الآخرين؛ SBOM/final source ينتظران إعلان المالك دون polling. السكربتات الحالية:

- Sign-Release.ps1: owner private key وindependently trusted public key خارج repo/package، ConfirmOwnerSigning، manifest detached govtask-release-v1 يضم ReleaseId وScheme وقائمة File/Sha256 lowercase64/Length. لا key generation أو upload/deploy. OpenSSL Ed25519 أو minisign؛ encrypted OpenSSL key password عبر env NAME، unencrypted عبر stdin فارغ دون prompt، minisign يتطلب key مناسباً لـ-W بلا invented password API.
- Verify-Release.ps1: يحقق raw signature قبل JSON، ثم full inventory/hashes؛ يرفض unsafe/traversal/absolute/Windows aliases وsymlink/junction وduplicate/missing/unlisted/tampered files أو trust key من package. verifier يقفل هوية message بمقارنة نفس snapshot bytes العام في scratch خارجي خاص، لا يعيد قراءة download بين verify/parse. لا يعدل package أو keys؛ scratch metadata قصيرة العمر فقط. signature Ed25519 طول64 وminisign bounded4KiB. لا يدعي anti-rollback/expiry approval تلقائياً؛ deployer يفرض policy مستقلة و يعيد verification على immutable files، ويفحص archive modes/links/extraction والسياسات قبل أي نشر.
- Sign-ApkRelease.ps1: unsigned release APK فقط، owner keystore خارج repo وpassword env NAME وConfirmOwnerSigning؛ يتحقق apksigner من output جديد بلا auto SDK/NDK licence/key generation أو debug substitution أو upload. debug generated signing ليست production trust. هذه signature لا تثبت native freshness/managed/RESTRICTED.

نجح20 test checks باستخدام Ed25519 test keys خارج repo: valid/encrypted-key-env، wrong-key/tamper/unlisted/signed unsafe paths/symlink/package-key negatives، exact DNS/IP/mkcert local TEST CA وconsent/trust negatives. لا production signature أو CA أو مفاتيح إنتاج. minisign/apksigner غير متوفرين فلا claim لمسارهما؛ Windows5.1/trust/ACL أيضاً غير مختبرة. تفاصيل evidence في OPERATOR-GUIDE-AR.

Setup-Https يولد CA TEST فقط بمجلد private خارج repo ولا default trust؛ Windows CurrentUser opt-in بموافقتين، system/Android trust عملية owner منفصلة. لا private CA في APK/Git. crypto authority/JWT/TLS/age/release/Android keys أغراض منفصلة. SourceKeys/server E2EE private authority ممنوعة. Browser JS self-verify لا يهزم compromised host/source؛ RESTRICTED blocked في browsers رغم signed release. APK/MLS/security/license approvals لا تسقط بسبب نجاح signature أو hash.
