# حالة GOV-TASK — نقطة مستقرة محفوظة ومرفوعة

## المرحلة الحالية — الإصدار النهائي (2027-01-01)
- الفرع المحلي `implementation/final-product-release` من `ae56785`، بلا upstream؛ لا رفع دون موافقة.
- الخطة والحالة التفصيلية في `FINAL-EXECUTION-PLAN-AR.md`. العمل يجري مباشرة دون وكلاء فرعيين وبالتسلسل.
- لا حزمة تصاميم مرجعية ولا هاتف حقيقي متصل.
- الوحدة 1 (تصميم Web، الهيكل، الطوابير، إصلاح 429، إيصالات Android) مكتملة ومختبرة حياً؛ التفاصيل في سجل التقدم بالخطة.
- الخطوة التالية: إعادة تصميم الموظفين/التقارير/هوية التشفير/التدقيق ولوحة الموظف، ثم بروتوكول أحداث المحادثة (تعديل/حذف/تثبيت/قراءة) بالتزامن مع Android.

## إصلاح تشغيل العرض المحلي — 2027-01-02

- اعتمدت هوية متصفح Chrome الجديدة لحساب `taha` عبر صفحة الأجهزة. بقيت الجلسة الحالية في متصفح ChatGPT سليمة، وأصبح Chrome جاهزاً للدخول بعد إدخال كلمة المرور ورمز TOTP الصحيحين.
- أصلحت اختيار المحادثة في `src/Web/src/pages/ChatsPage.tsx` ليكون ثابتاً مع UUID المنسوخ وتحديث قائمة القنوات. اختُبرت المحادثة فعلياً وظهر حقل إرسال الرسالة المشفرة وعضوية MLS دون أخطاء JavaScript.
- أضفت اتصال `AuditDb` المحلي إلى مشغّل العرض باستخدام مستخدم قراءة منفصل `govtask_audit` موروث من الدور `rt_audit` بصلاحية القراءة فقط. بعد إعادة التشغيل يعرض سجل التدقيق 43 حدثاً مع تحقق سلسلة التجزئة.
- نجح `npm run build` ونجحت اختبارات الويب 117/118 ضمن المهلة الافتراضية، ثم نجح اختبار `e2ee.test.ts` كاملاً 15/15 بمهلة 15 ثانية. فشل الاختبار العام الوحيد كان انتهاء مهلة 5 ثوانٍ لا فشل assertion.

## متابعة محلية للعرض التجريبي — 2026-12-31

- اتصل متصفح المدير والهاتف بقاعدة العرض نفسها عبر خدمتين محليتين مؤقتتين. بقيت شهادة الشبكة الخاصة بالعرض خارج التعديلات المرفوعة.
- أضيف عرض SAS في حساب Android من المفتاحين العامين المحليين عبر cert.code. نجح assembleDebug و18 اختبار وحدة وثُبّت التحديث مع الاحتفاظ ببيانات التطبيق.
- أنشأ المدير من المتصفح مهمة تجريبية. تأكد حفظ الإسناد لموظف واحد بصفة قائد دون صلاحية مالية. لم يُؤكَّد الاستلام نيابة عنه.
- متابعة مطلوبة بعد فتح قفل التطبيق على الهاتف: مطابقة SAS من الهاتف، اعتماد الشهادة، تثبيت بصمة جذر المدير المستقلة، نشر الحزم، ثم استكمال عضوية المهمة نفسها وفحص مزامنة WORK. لا تُعد إنشاء المهمة أو إسنادها.

## نتيجة الحفظ والرفع
رُفع الفرع `implementation/security-hardening` إلى `origin` بإذن المالك الصريح، دونforce أوPR/دمجmain. تحققGitHub منcheckpoint `7fd70bfb11f10a92cc18e87edbb108cac3e78aed`، وmainبقي`2ac4fb409fd31c48554ad38413d6c90c0e828a3f`. هذه المتابعةوثائقية فقط؛حزمةSourceStableبُنيت،Gitleaks16commitsبعداستثناءاتprovenanceالدقيقة نظيف،ولاprivatekeys/fixturecredentials رُفعت. ليستمنظومةمكتملةأومعتمدةللإنتاج؛حدودالقبولبـRELEASE_NOTES وTEST_RESULTS.

**حالة التجميد:** جميع الوكلاءFROZEN. API/Web/debugAPK/unsignedRelease بُنيت بنجاح في `artifacts/Stable-Checkpoint-020/`؛ SDKautodiscovery أُصلح، وحزمةالمفاتيحغيرمضمّنة. Gitleaksstaged0leaks ونarrow0findings؛ SBOM560. آخرWeb107tests/currenttaskReview6 بعد429؛ Androidcombined18/12 وlive30/11/5/33/full25MiB،backup02032tables/494ACL/technicalRTO14.054s. بعدcommits يُرفعالفرع دونforce، معحدودالقبولالمعروفة. راجعRELEASE_NOTES قبلأي ادعاءاكتمال.

## طلب المالك الحالي
طلب المستخدم الوصول إلى مرحلة مستقرة، ثم **commit وpush**. هذا إذن صريح لرفع فرع العمل `implementation/security-hardening` إلى `origin`، وليس دمجه في `main` أو نشر خادم أو توقيع إنتاجي. كانت شجرة المستودع نظيفة عند البداية من `2ac4fb4`.

## الحالة المختصرة
- التقنية: ASP.NET Core10 / Npgsql / PostgreSQL18، React+TypeScript+Vite، Kotlin+Compose، Rust/OpenMLS/WASM.
- الهجرات001–020 موجودة؛001 لم تُعدّل. runtime/identity/scheduler/backup/audit حسابات منفصلة، RLS FORCE وسياق live user/device/session داخل المعاملة.
- لاlocal-token أو بيانات تشغيل وهمية. جلسات15دقيقة وrefresh8ساعات بدوران أحادي الاستخدام، TOTP/P256 واعتماد جهاز واسترداد موثوق.
- WORK/CHAT/FINANCE قنوات مستقلة؛ RESTRICTED محجوبة عن المتصفح والأجهزة الشخصية. لا مفاتيح محتوى أو سلطة خاصة على الخادم.
- المهمات والرسائل والمرفقات والمعوقات والمالية/أحداثها وOutbox تحفظ ذرياً معidempotency/epoch/revision. الأدوار/ملكية المهمة لا تمنح مفاتيح ضمنياً.
- الويب: آخر milestone مؤكد107tests/build/audit؛ رحلةUI حقيقية للإسناد/Welcome/chat/TMA2/معوق، و115USDapproved/40EURpending، واسترداد21رسالة وملف مطابقSHA256 إلىprofileمعتمد جديد دونcloning لهوية قديمة. إنهاءunit الحالي وتجميدSource مطلوبان قبلcommit.
- Android: Source مجمدة. combined runner نجح18unit/12ARM64component و30/11/5/33live manager/employee/account/content recovery، معTMA2 كامل25MiB ورفضالبايتالزائد. debug/release/lint وJNI hashes/CA release exclusion نجحت. اقرأ `src/Android/OPERATIONAL_CHECKPOINT.md`.
- Rust35 tests/WASM/Node/NDK29ABI builds نجحت. JNI الحالية:ARM64 `b80b5274650e4e69097203d12523334917a77cfbde5548328ae4751eea84465e`؛x86_64 `bc6807000986e2998e71bac8cdcaf2db6de9b209bbc399492e7dd8b2ae665dcf`.
- Scheduling70 فحصاً فعلياً؛ خادم019:310+89،020:119+89؛ MFA/recovery66عند018. لا تجمع الأرقام على أنها اختبارات مستقلة دون توضيح الوحدات/التكرار.
- الأداءschema020 قيس10k/20k/60k/100k. DBmedian/P95ms:principal0.043/0.057،employee0.405/0.472،packets0.184/0.194،scheduler5.178/5.963؛ لاUI/HTTP/production performance claim.
- backup/restore020 محدودrt_backup تحقق32جدولاً/28غيرفارغ/494ACL، audit47→67، old-token/old-sessionJWT401 وrestartدونduplicate. backup0.602s،restore/quarantine0.650s،technicalRTO14.054s؛RPO0s خاص بالfixture، لاSLAإنتاج.
- LinuxNginxغيرRoot/systemd syntax نجحا محلياً؛15PowerShellscripts parsed. لاWindows5.1 أوphysical-phone/Wi-Fi/production acceptance.

## ملفات الاستئناف
`EXECUTION_PLAN.md`, `IMPLEMENTATION_PROGRESS.md`, `TEST_RESULTS.md`, `SECURITY_FINDINGS.md`, `RELEASE_NOTES.md`, `docs/ACCEPTANCE-RESULTS-AR.md`.
حُفظ السجل المتكرر السابق في `docs/PROJECT-STATE-HISTORY-AR.md`؛ لا تعِد التحليل من الصفر.

## المطلوب لإغلاق هذا checkpoint
1. انتظر FROZEN report للويب؛ لا تعدّل ملفاته بينما يُنهي الاختبار.
2. افحص secrets/staged diff، وضمّن **فقط** public debug CA المحددة وAndroid provenanceJSON المختارة؛ لاforce-addلمجلداتartifacts أوPEM عامة أوfixtures.
3. ابنِAPI/Web/APKs منSource مجمدة؛ اختبرالمتأثر فقط، ثمحديثSBOM/release notes/نتائجالقبول دونادعاءاكتمال.
4. commits محلية واضحة ثم `git push -u origin implementation/security-hardening` دونforce أودمجmain.
5. وثّقSHA/الفرعالمرفوع ومشكلاتالقبولالمتبقية.

## حدود باقية
physical phone/hardware-backed/Windows5.1/LAN acceptance، full visual CRUD/roles/MFA journeys، browser↔Androidreceipt interoperability، private-save/print/native chooser policy، cross-platform client-recovery format، primary-authority custody/rotation policy، مستقلsecurity review/ASVS/MASVS/SAST/secret scan كامل. SBOM آخره560component؛ تراخيصبعضالحزم/provenanceغيركاملة. CargoAudit لاknownvulnerability لكنهunmaintained proc-macro-error2@2.0.1 بلاfix؛ لا تُخفِالتحذير. فقدان جميع الأجهزة/Recoverykeys قد يجعل التاريخ غيرقابلللاسترداد.

## ملكية الأعمال عند التجميد
- Web: `ses_d34af0029ffeXosrDF26uooFAZ`، تلقى freeze request.
- Android: `ses_d34aee5bbffeGzBYSq0MNkxlt1`، FROZEN؛fixtures محفوظة خارجGit وemulator/APIالخاصةمتوقفة.
- Scripts/recovery: `ses_d34aec719ffeu7yKgMNON1CbCI`، FROZEN.
- Server/Scheduling/Crypto/Performance: الوحدات المكتملة محفوظة فيcommits.

SharedPostgreSQL الاختباري على55439 بقيللعمل؛VMColima الخاصةبالتحقق متوقفة. لا تحذف profiles/keys أوdata لكي تخفي فشل اختبار.

## تحديث تلقائية تهيئة هوية التشفير — 2027-01-02
- عُدّل `src/Web/src/e2ee/engine.ts` لإضافة `bootstrap()` آمن يعيد فحص الحالة، وينشئ جذر الثقة محلياً مرة واحدة على جهاز صاحب الصلاحية عند عدم وجود جذر، ثم ينشر هوية MLS وحزم المفاتيح تلقائياً بعد توفر شهادة معتمدة.
- عُدّل `src/Web/src/e2ee/Context.tsx` لتشغيل التهيئة عند فتح الجلسة، وعند عودة التبويب للواجهة، وكل 30 ثانية أثناء العرض. لا تتم الموافقة على جهاز آخر تلقائياً؛ بعد نشر الجذر الثابت يثبّته الموظف/المدير تلقائياً داخل عامل جهازه.
- عُدّل `src/Web/src/components/CreateTaskDialog.tsx` لانتظار التهيئة تلقائياً وإظهار حالتها بدلاً من مطالبة المستخدم بإعداد كل جهاز يدوياً.
- جرى تثبيت الجذر المنشأ محلياً بعد نشره فقط، مع رفض الاستمرار عند اختلاف الجذر المنشور عن الجذر المثبت. يبقى إنشاء/تغيير الجذر محصوراً بالجهاز الرئيسي، وتظل مقارنة SAS المستقلة خياراً للسياسات المشددة بينما يعتمد المسؤول الشهادة بنقرة واحدة.
- لا توجد هجرة قاعدة بيانات لهذه الخطوة. `npm run build` نجح، و`npx vitest run tests/e2ee.test.ts --testTimeout 15000` نجح (15/15). نُسخت حزمة الويب المبنية إلى `artifacts/LocalLan/api/wwwroot`.

## تحديث صيانة وتجربة الويب — 2027-01-02
- صُقلت واجهة صفحة الأجهزة والأجهزة المعتمدة: أسماء مفهومة، إجراءات واضحة، ونقلت المعرّفات والمفاتيح التقنية إلى تفاصيل متقدمة لا تظهر في الاستخدام العادي.
- استُبدل إدخال حل المعوق من نافذة المتصفح البدائية بحوار آمن داخل التطبيق، وأصبحت أسماء مسؤولي المعوقات تُعرض من دليل الموظفين بدلاً من UUID.
- حُسّنت ألوان الوضع الداكن، المسافات، عنوان كل صفحة، حالات التركيز، ومساحات المحتوى المتجاوبة مع الشاشات الصغيرة.
- أصبحت صفحة هوية التشفير تشغّل التهيئة التلقائية عند الدخول وتعرض البصمات والمفاتيح التقنية عند الطلب فقط.
- التحقق النهائي: `npm run build` ناجح، و`npm test -- --run --testTimeout 15000` ناجح (14 ملفاً، 118 اختباراً). لا توجد هجرة قاعدة بيانات لهذا التحديث.
- عولج خلل تنقل أساسي في `src/Web/src/routing.ts`: تغييرات معاملات الرابط داخل التطبيق كانت تغيّر العنوان دون تحديث الصفحات المستهلكة لـ `useRoute`، لذلك كانت أزرار مثل «مهمة جديدة» والمرشحات تبدو غير فعالة. أصبح التنقل يرسل تحديث `popstate` داخلياً وتحافظ جميع الصفحات على الحالة المتزامنة.
- تحقق UI فعلياً من فتح حوار «مهمة جديدة» ومن عمل مرشح «غير مغلقة» على `https://127.0.0.1:5443/tasks`، مع عدم ظهور أخطاء JavaScript في سجل المتصفح.
- أضيف `src/Web/src/components/AppErrorBoundary.tsx` لعرض حالة عربية آمنة وإعادة تحميل واضحة عند أي خطأ عرض غير متوقع، من دون إظهار stack trace أو بيانات تقنية للمستخدم.
- بعد آخر تعديل: البناء والاختبارات الكاملة ما زالا ناجحين (14 ملفاً، 118 اختباراً)، وتم تحديث ملفات `artifacts/LocalLan/api/wwwroot`.

## تحديث واجهة Android — 2027-01-02
- طُوّرت `src/Android/app/src/main/java/gov/taskmgmt/app/ui/TaskApp.kt` بالكامل بصرياً: Material 3 بألوان المؤسسة للوضعين الفاتح والداكن، شريط علوي وهوية واضحة، بطاقات مهام محسنة، شرائح للقنوات والأولويات، ومساحات لمس مناسبة للعربية وRTL.
- أُخفيت UUIDs والمفاتيح والحالات الداخلية من الاستخدام العادي، ونُقلت التفاصيل التقنية إلى أقسام اختيارية. استُبدلت أسماء القنوات والحالات والأفعال التقنية بتسميات عربية مفهومة.
- حُسّنت شاشات الدخول، الحساب، إنشاء المهمة، المحادثة، التقارير، المالية والمعوقات دون تغيير حدود E2EE أو الصلاحيات أو مسارات API.
- التحقق: `./gradlew :app:assembleDebug` و`./gradlew :app:assembleRelease` و`./gradlew test` نجحت. الحزمة التجريبية: `src/Android/app/build/outputs/apk/debug/app-debug.apk`، والإصدار غير الموقّع: `src/Android/app/build/outputs/apk/release/app-release-unsigned.apk`.
- توجد تحذيرات Kotlin غير مانعة مرتبطة بأيقونات `Icons.Outlined` deprecated وتحسينات Json موجودة سابقاً؛ لا يوجد فشل بناء أو اختبار.

## تحديث اعتماد الأجهزة التلقائي — 2027-01-02
- أضيف `EncryptedEngine.approveAutomatically()` في `src/Web/src/e2ee/engine.ts`: يجلب طلب هوية الجهاز، يجهز جذر الثقة عند الحاجة، ويوقّع شهادة MLS داخل عامل جهاز المسؤول فقط. لا يغادر المفتاح الخاص الجهاز ولا ينشئ الخادم شهادة من تلقاء نفسه.
- طُوّر `src/Web/src/components/EnrollmentApproval.tsx` ليعرض زر «اعتماد وتجهيز التشفير تلقائياً» مع إبقاء المقارنة اليدوية المتقدمة اختيارية للسياسات التي تتطلبها.
- أضيف إجراء تشفير بجانب كل جهاز في `src/Web/src/pages/DevicesPage.tsx`: يعرض حالة الطلب، يجلب معلومات التشفير عند الضغط، ويطلق الاعتماد المحلي ثم يترك جهاز الموظف يكمل التسجيل ونشر حزم المفاتيح تلقائياً.
- أصبح الموظف يحتاج فقط إلى فتح التطبيق وتسجيل الدخول؛ لا ينسخ UUID أو مفتاحاً أو رمزاً. يبقى اعتماد المسؤول صريحاً بنقرة واحدة وتظل الشهادة مربوطة بهوية المستخدم والجهاز والمفتاح العام.
- التحقق: `npm run build` ناجح، و`npm test -- --run --testTimeout 15000` ناجح (14 ملفاً، 118 اختباراً). نُسخت حزمة الويب المبنية إلى `artifacts/LocalLan/api/wwwroot`.
- عُدّل Android في `OperationalCrypto.kt` و`TaskViewModel.kt`: يثبت الموظف/المدير جذر الجهة المنشور تلقائياً، يبدأ طلب الهوية بعد تسجيل الدخول، ويفحص اعتماد الشهادة وحزم المفاتيح دورياً لمدة محدودة دون إدخال يدوي. يبقى إنشاء الجذر والتحقق المستقل محصوراً بالجهاز الرئيسي.
- تحقق Android الإضافي: `./gradlew :app:assembleDebug :app:assembleRelease test` ناجح. الحزم محدثة في `src/Android/app/build/outputs/apk/`.

## تحديث جرد معلومات الأجهزة — 2027-01-02
- أضيفت الهجرة `src/Server/TaskManagement.Api/Database/Migrations/022_device_metadata.sql` لتخزين جرد تشغيلي محدود لكل جهاز: المنصة، نوع الجهاز، الشركة، الموديل، نظام التشغيل، إصدار التطبيق/المتصفح، وآخر ظهور. لا تُخزّن أرقام الهاتف أو IMEI أو SIM/Advertising IDs أو user-agent الخام.
- أضيف `POST /api/v1/auth/devices/metadata` لتحديث الجهاز لبياناته بنفسه فقط، ووسّع `GET /api/v1/auth/devices` لإرجاع المعلومات المقيدة للمستخدم أو المسؤول المخوّل. حدثت فحوص readiness إلى schema version 22.
- الويب يرسل بيانات المتصفح المشتقة دون user-agent الخام، وAndroid يرسل `Build.MANUFACTURER` و`Build.MODEL` ونسخة Android والتطبيق. رقم الهاتف وIMEI يعرضان «غير متاحين للتطبيق العادي» لأن Android والمتصفح يمنعان قراءتهما دون امتيازات نظامية خاصة.
- حسّنت صفحة الأجهزة عرض النوع والموديل والنظام وآخر ظهور داخل تفاصيل واضحة. اختبارات الويب 118/118 والبناء ناجحان. Android `assembleDebug` و`assembleRelease` و`test` ناجحة.
- تعذر بناء خادم .NET في هذه البيئة فقط لأن `global.json` يطلب SDK `10.0.402` غير المثبت؛ المثبتان هما 8.0.416 و9.0.308. لم أغيّر إصدار SDK أو أتجاوز القيد، ويجب تطبيق الهجرة قبل تشغيل الخادم المحدث.

## تحديث تشخيص اعتماد الجهاز الرئيسي — 2027-01-02
- عولج مسار زر «تحديث التسجيل الآن» في `src/Web/src/pages/CryptoSetupPage.tsx` ليشغّل `engine.bootstrap()` بدلاً من محاولة التسجيل المباشر التي كانت تفشل قبل جلب الشهادة.
- أضيف اعتماد تلقائي آمن للجهاز الرئيسي الأول في `src/Web/src/e2ee/engine.ts`: إذا كان الجهاز هو منشئ الجذر ويمتلك مفتاح الجذر المحلي، يوقّع شهادته الأولى محلياً ثم ينشر حزم المفاتيح. لا يُستخدم مفتاح الخادم ولا تُنسخ شهادة جهاز آخر.
- أضيفت رسائل عربية صريحة لحالة الجهاز الرئيسي الإضافي الذي لا يملك مفتاح الجذر، مع توجيه المستخدم لفتح جهاز الجذر أو استعادة النسخة الاحتياطية المشفرة.
- التحقق الفعلي من المتصفح أظهر أن الخادم يعيد `credential: null` للجهاز الحالي، بينما جهاز الجذر الأول لديه شهادة؛ لذلك كانت رسالة «تعذر الاتصال» مضللة وليست مشكلة شبكة. بعد الإصلاح تظهر الرسالة الأمنية الصحيحة.
- `npm run build` و`npm test -- --run --testTimeout 15000` ناجحان (118/118)، وتم تحديث `artifacts/LocalLan/api/wwwroot`.
