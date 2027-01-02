# نموذج التهديد — حدود الثقة والمخاطر المتبقية

## الأصول وحدود الثقة

الأصول: محتوى المهام/CHAT/FINANCE/RESTRICTED ومفاتيح العميل، metadata والعضوية والإصدارات، الحسابات وMFA والأجهزة والجلسات، سجل التدقيق، مفاتيح التوقيع/TLS وDataProtection والاسترداد، النسخ المشفرة. يمر العميل عبر أصل HTTPS واحد إلى API ثم PostgreSQL؛ حسابات DB للهوية والجدولة منفصلة عن API. Production يتطلب SchedulerDb مستقلة وثلاثة مستخدمين non-super/non-owner؛ الهوية وworker داخل عملية API الحالية، وعزل عملياتها في Linux خطة وليس ضماناً قائماً. إدارة النشر والاسترداد حد ثقة أعلى، لا وظيفة لمستخدم API.

E2EE عقد يجب إثباته باختبارات العميل، لا استنتاجه من تسمية حقل `encrypted_payload`. الخادم يرى metadata وأحجاماً وتوقيتاً؛ وقد يرى سجلات مصادقة محمية. نسخ قاعدة البيانات تشمل auth لأن مفاتيح العلاقات تحتاجه، لذلك هي حساسة حتى إذا كانت محتويات المهام مشفرة مسبقاً.

## خصوم وسيناريوهات

| تهديد | ضابط مطلوب | حد/اختبار لازم |
|---|---|---|
| مهاجم LAN واعتراض TLS أو Origin/Host خبيث | شهادة موثوقة SAN صحيحة، HTTPS واحد، رفض Host/Origin، لا DB/API داخلي مكشوف | HTTPS لا يحمي جهازاً أو CA مخترقاً؛ اختبر عدم قبول origin آخر |
| عضو شرعي يحاول قراءة مهمة أو FINANCE غير مخوّل | عضوية دقيقة وRLS وسياق جلسة transaction-local وتفويض قنوات | اختبارات تقاطع مستخدمين/أجهزة وفشل السياق؛ مجرد UUID ليس تفويضاً |
| token مسروق أو جهاز مفقود | تحقق جلسة حية وجهاز معتمد وMFA، إلغاء الجلسة والجهاز وتحديث حقبة القناة | Token signing وحده لا يلغي نسخة مسروقة؛ اختبر الإلغاء فوراً |
| اختراق API | دور TaskDb بلا DDL/role creation/BYPASSRLS، حسابات DB مستقلة ونظام non-root مقيد | العملية الحالية تحمل أسرار TaskDb/IdentityDb/SchedulerDb معاً؛ فصل DB users لا يعزل اختراق العملية. راجع وظائف SECURITY DEFINER ومسارات البحث |
| اختراق الهوية/الجدولة | حسابات وأسرار وصلاحيات مستقلة، حد أدنى لكل دور | اختراق الهوية أخطر من API؛ لا تدّع فصل العملية إن كانت الخدمة لم تُنفّذ فعلياً |
| XSS/سلسلة توريد الويب | CSP مقيدة، build من lockfile ومراجعة المصدر والتحديثات | JavaScript موثوق خبيث يستطيع الوصول لمفاتيح العميل؛ E2EE لا يحمي من مصدر عميل مخترق |
| حذف/تغيير نسخة أو ransomware | age الرسمي، نسخة خارجية/offline واحتفاظ، SHA256 لكل archive وhash manifest في مخزن ثقة منفصل | hash محلي بجانب النسخة ليس توقيعاً؛ age يكشف تغيير ciphertext لا هوية منشئه |
| تسرب backup أو مفتاح recovery | لا raw dump على القرص، key خاص منفصل خارج repo والخادم، صلاحيات وdual control | age key يفك نسخة auth الحساسة؛ لا تفترض أن MLS يجعل DB غير حساسة |
| استعادة حالة قديمة تعيد جلسة/عضوية أو ترسل إشعاراً مكرراً | تدوير مفاتيح التوقيع، إلغاء sessions/challenges/devices، تجميد القنوات وإيقاف jobs | يجب إعادة التسجيل/مراجعة MLS epoch قبل promotion؛ استعادة DB ليست استعادة مفاتيح عميل |
| مستخدم محلي يبدّل symlink أو يقرأ البيئة/logs | مجلدات خارجية محمية، رفض reparse points، لا secrets في command line، لا core dumps | فحص المسار ليس منع TOCTOU؛ root/حساب الخدمة جزء من حد الثقة |
| إرهاق أو ملفات ضخمة | حدود payload/rate/timeouts وحجم request، مراقبة مساحة ونسخ | حدود nginx لا تعوّض حدود التطبيق/تدفق المرفقات؛ اختبر الضغط |

## افتراضات ممنوعة وبوابات إطلاق

لا كلمات مرور افتراضية، لا إنشاء مسؤول تلقائي، لا trust-auth، لا تعطيل التحقق من TLS، لا أسرار إنتاج في repo/artifacts، ولا crypto مخصص لتشفير النسخ. بناء DLL/APK أو نجاح صفحة health لا يثبت قبول الأمان.

دور backup يحتاج قراءة كاملة دون تجاوز FORCE RLS. migration010 يضيف SELECT/grants وسياسات rt_backup FOR SELECT USING(true) على core/auth/jobs، مع FORCE RLS لـauth وسياسات identity/backup فقط. نجح LOGIN حقيقي عضويته الوحيدة rt_backup في قراءة ونسخ الجداول22 حتى012 بلا super/BYPASS/ownership؛ administrator/BYPASS/owner رُفضوا. pg_dump --enable-row-security وpreflight يمنعان policy مفقودة/restrictive أو grant ناقص/كتابة حتى لا تنجح نسخة ناقصة. لا استثناء إداري ولا bypass. restore يصفر actor context قبل إلغاء الحالات؛ تحققت ستة أحداث audit metadata-only بلا plaintext JSON وبـactor NULL، مع حفظ السلسلة الأصلية. 011/012 لا يضيفان جداول بيانات جديدة بعد010 لكن يضيفان triggers/permission؛ يلزم review مستقل للإنتاج وdefiner ownership، لا استنتاج الجاهزية من fixture صغيرة.

بوابات الإطلاق: اختبار صلاحيات/جلسات/إلغاء أجهزة، مراجعة مستقلة لـMLS/WASM ومصدر الويب، مواءمة الهوية/الجدولة الفعلية مع القوالب، تجربة استرداد كاملة، اختبار trusted HTTPS وHost/Origin/CSP، وسياسات احتفاظ/حوادث معتمدة. ما لم تُنفّذ هذه الاختبارات يبقى النظام بيئة اختبار لا نظاماً إنتاجياً معتمداً.

## حدود الأدوات الجديدة والهوية

- AuditDb اختياري read-only rt_audit بحساب رابع مستقل؛ غيابه503 بلا anchor اختراعي. hash chain بلا anchor مستقل لا تكشف إعادة كتابة كاملة/truncation، ولا تمنح audit.read صلاحية finance أو crypto. العملية الحالية قد ترى أسرار الاتصالات الأربعة معاً؛ DB separation لا يساوي process isolation.
- Refresh token replay يلغي family؛ restore يلغي families/tokens وكل MFA pending/backup codes/recovery tickets المعروفة، ويمسح pending seeds. لا تستعد جلسة عبر token قديم أو تعِد trial recovery ticket؛ user approval وMFA والجهاز تبقى حدود ثقة مستقلة. SQL guard يراجع أسماء migrations15/17 ويتخطى الغائبة فقط، لا يفترض schema مجهولاً.
- Setup-Https يولّد local TEST CA/leaf فقط، بمجلد private خارج repo وSAN origin واحد وبلا trust افتراضي. TrustCA يحتاج owner consent ويقتصر على Windows CurrentUser؛ system/device trust مهمة منفصلة. private CA لا يدخل APK/Git، وAndroid release لا يثق user CA تجريبية. CA/JWT/MLS/release/age keys أغراض منفصلة.
- Sign/Verify يعتمد Ed25519 من OpenSSL/minisign موثوق، key owner خارج package وpublic pin مستقل. يرفض signed traversal/symlinks/unlisted files؛ snapshot signed metadata يحمي من تبديل download بين verify/parse، لا من root/same-user compromise أو تبديل package بعد verify. publisher يعيد التحقق ويطبق rollback/expiry/approvals على immutable files. لا custom crypto أو production key generation.
- APK signing وحده لا يثبت native freshness أو managed-device/RESTRICTED trust؛ owner keystore خارجي وpassword env فقط، بلا SDK licence acceptance آلية. Browser JS self-verify لا يهزم compromised source/host؛ RESTRICTED يظل blocked في browsers، ولا تعالج signature ذلك.

نجحت20 checks بأدوات اختبار خارج repo، وSQL quarantine017/old-absent-table. Windows5.1/trust/ACL وminisign/apksigner/nginx/systemd غير مجرّبة هنا؛ no final package build أثناء عمل agents. مراجعة licenses/SBOM/security المستقلة لا تسقط بنجاح الأدوات.

متابعة020: Full encrypted backup/restore على32 جدولاً بLogin ONLYrt_backup، real current certified devices/MLS/finance/TMA2، وسلسلة audit الأصلية مع metadata-only recovery additions. Runtime Production restored اجتاز guard، وJWT موقعة بالمفتاح الجديد مع session القديم401؛ channels/refresh/MFA/recovery/leases لا تعود حية، ولا duplicate deliveries عبرrestartين. لا يثبت ذلك client/root-custody recovery: كل أجهزة snapshot ملغاة و020 governance لا يسمح auto principal repair. يبقى إعادة تسجيل/MLS state وWeb/Android recovery مستقلاً وغير مقاس، ولا تتحول ready200 إلى user availability. parent non-root/logging-off baseline محفوظ؛ apksigner0.9 متاح لكن immutable APK signing test لم ينفذ لغياب نسخة/checksum خارج active outputs.

## مراجعة التغييرات الأمنية لـ 2027-01-02

هذه مراجعة داخلية أجراها المطوّر، وليست مراجعة مستقلة. لم تُوقَّع من طرف ثالث.

- **نقطة جديدة `GET /api/v1/crypto/key-packages/available`:** تتطلب مصادقة فقط، كما في نقطة الرفع `POST /api/v1/crypto/key-packages`، وتعدّ حزم الجهاز الحالي فقط (`device_id = auth.device_id()`) مع سياسة RLS `key_package_self`. لا تكشف أعداد أجهزة أخرى ولا محتوى الحزم. اختُبرت: موظف يحصل على 200 بعد التصحيح، والعدّ يتطابق مع قاعدة البيانات.
- **تجديد حزم المفاتيح على الهاتف:** الحزم مفاتيح عامة مُوقَّعة ذات استخدام واحد؛ الخادم يفرض الاستهلاك عبر `consumed_at` ومعرّف تكرار (`idempotencyKey`). التجديد لا يمنح صلاحية إضافية؛ يضيف حزماً جديدة من الجهاز نفسه وبنفس الهوية المعتمدة.
- **إصلاح الكتلة الفارغة في `e2ee/runtime.ts`:** الآن يعيّن `verifiedMembers = null` عند فشل التحقق، فيبقى الأعضاء «غير متحققين» ولا يُعدّ أي عضو موثوقاً.
- **تحديث القوائم عند فتح الرئيسية/المهمات:** لا يُرسل أي طلب إضافي غير الطلبات الموجودة (`/tasks`، `/dashboard`)، ولا يُكشف شيء جديد.
- **الإجماليات المنفصلة على Android:** تحسب بالحالة فقط (`approved` مقابل `draft/submitted`) ولا تُرسل أي بيانات للخادم.

**ما لم يُراجع:** تهديدات الجهاز المسروق، والتحقق من سلسلة الشهادات في بيئة إنتاج، والمراجعة المستقلة للكود. كل ذلك مفتوح.
