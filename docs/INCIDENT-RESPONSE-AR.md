# الاستجابة للحوادث

## مبادئ وصلاحيات

عيّن قائد حادث ومالك الخدمة ومسؤول DB/الهوية وممثل الأمن، ووسيلة اتصال خارج النظام المشتبه فيه. فعّل سجل حادث UTC بهوية من نفذ الإجراء وأثره وموافقته. لا تجمع مفاتيح أو tokens أو محتوى plaintext في التذاكر، ولا تنشر logs غير منقحة. الاحتواء/حذف موارد/فتح منافذ يحتاج تفويضاً محدداً؛ هذه الوثيقة لا تنفذ أي إجراء.

## الاكتشاف والفرز

- إنذارات: تصاعد login/401/403/429، أجهزة/عضويات غير متوقعة، محاولة DB role escalation، تغير web bundle/TLS، فشل hash نسخة، فشل backup، اتصالات خارج allowlist، توقف DB أو امتلاء القرص.
- صنّف أثره على السرية/السلامة/التوافر، وما إذا كان المحتوى أو metadata أو مفاتيح/هوية متأثراً. E2EE لا يلغي أثر تسرب metadata أو اختراق JavaScript/العميل.
- احفظ timestamps ونسخ configs/binary hashes/supply-chain inventory وسجلات audit والشبكة في مخزن دليل مشفر محدود الوصول، مع SHA256 وسلسلة حيازة. تجنب memory dumps التي تتضمن مفاتيح ما لم يقرها فريق الأدلة بخطة حماية محددة.

## الاحتواء

| الحالة | احتواء مخوّل |
|---|---|
| جهاز أو token مسروق | إلغاء sessions والجهاز في الهوية الفعلية، إبطال refresh tokens، تجميد القنوات المتأثرة إلى إزالة العضو وتحديث الحقبة؛ تحقق رفض token فوراً |
| API مخترق | عزل شبكة/إيقاف الخدمة المسجلة، إلغاء اتصال DB وتدوير secret API، لا مشاركة سر الهوية/الجدولة أو منح bypass لإصلاح عاجل |
| هوية/مفتاح توقيع مخترق | وقف إصدار جلسات، إلغاء الجلسات وتدوير signing keys، مراجعة المستخدمين والأجهزة والـMFA وسلسلة الثقة؛ فرّق عن مفاتيح تغليف MFA |
| web bundle/عميل مخترق | وقف توزيع النسخة، حفظ hashes والدليل، تحديث من build موثوق؛ افترض احتمال تسرب مفاتيح العميل وأعد تقييم MLS epochs/المحتوى التاريخي |
| backup/recovery key متأثر | اعزل المخزن وأوقف الاعتماد على manifest المجاور، احفظ evidence؛ دوّر recipients للنسخ الجديدة واستعد من نسخة مستقلة موثوقة |
| ransomware/فساد DB | أوقف writers/jobs بلا حذف الأدلة أو النسخ السابقة؛ استعادة معزولة وفق خطة التعافي، لا restore فوق الإنتاج |

تدوير age recipient لا يعيد سرية نسخة تاريخية سُرقت مع المفتاح القديم. حذف مفتاح دون نسخة recovery سليمة قد يدمر قابلية الاسترداد؛ القرار بإشراف مزدوج. إعادة تشغيل الخدمة وحدها لا تبطل جلسة أو تصلح جهازاً/مصدر ويب مخترقاً.

## الاستئصال والتعافي

أعد بناء الخدمة من مصدر موثوق/lockfiles وراجع سبب الحادث وإصدارات الحزم وACL وRLS ووظائف SECURITY DEFINER والـforwarded headers. لا تستعد binaries/configs من مضيف مخترق بلا تحقق. دوّر كل سر متأثر في مخزن خارجي، لا repo، مع مراجعة فصل حسابات API/identity/scheduler. في التنفيذ الحالي الهوية داخل عملية API؛ اختراق العملية يشمل TaskDb وIdentityDb وDataProtection رغم اختلاف مستخدمي DB، فلا تفترض عزلها كخدمة مستقلة.

نفّذ استرداد DB/مرفقات إلى هدف جديد مع hashes مستقلة وإلغاء جلسات/أجهزة وتجميد قنوات وتعطيل jobs؛ التفاصيل في `DISASTER-RECOVERY-AR.md`. اختبر صلاحيات المستخدمين والقنوات وحالة الأجهزة ورفض الجلسات القديمة وTLS/CSP وعدم مشاركة أسرار الخدمات. لا تفك تجميد قناة حتى توافق حالة MLS والعملاء مع سياسة الإزالة؛ لا تدّع أن server backup يستعيد client keys.

عودة الخدمة تدريجية بعد موافقة قائد الحادث والأمن ومالك العمل، مع مراقبة وتعريف rollback ونقطة توقف واضحة. يسجل RPO/RTO الفعليان ومقدار البيانات/metadata المتأثر؛ الإخطار القانوني والمؤسسي يتم حسب السياسة المحلية وبواسطة المخولين، لا بوعود زمنية مفترضة.

## ما بعد الحادث

احفظ postmortem بلا أسرار: سبب جذري، نطاق، خط زمني، الإجراءات ومالك كل متابعة وموعدها. راجع الاحتفاظ/legal hold، وأعد اختبار الاسترداد وإلغاء الأجهزة/الجلسات وعزل RLS والـsupply chain. امسح نسخ الأدلة المؤقتة أو أهداف الاسترداد فقط بعد انتهاء الحفظ وبإذن محدد؛ لا تستخدم حذفاً واسعاً كجزء تلقائي من الاستجابة.

هذه إجراءات مراجعة لا تمرين حادث منفذ ولا شهادة جاهزية تشغيلية.

## إضافة refresh/MFA/recovery وتوقيع الإصدارات

سرقة refresh token أو reuse تتطلب إلغاء family وجميع access sessions، لا retry لآخر token. أثناء recovery ألغِ auth.refresh_family/token وmfa_pending/backup_code/recovery_ticket وفق SQL migrations15/17 المراجع؛ استهلك codes/tickets وامسح pending seed. تحقق من metadata-only audit وactor reset، ولا تضع hashes/seeds/credentials في ticket أو logs. issuer خارجي يحتاج إلغاءً منفصلاً؛ لا يكفي تدوير JWT وحده.

عند اختراق local TEST CA أزل public trust على كل debug client بموافقة وسجل أثر؛ لا تحول test CA إلى release/system root أو تنسخ private CA إلى APK. Setup-Https لا يرفع الصلاحيات ولا يغير system/Android trust تلقائياً. Windows CurrentUser opt-in لا يثبت الثقة لحساب خدمة آخر.

عند اختراق release signing key أوقف الموافقات/publishing، دوّر public trust عبر قناة مؤسسية مستقلة وراجع rollback/expiry. Verify-Release يعزل signature/manifest عن package-supplied keys ويكشف tamper/unlisted paths، لكنه لا يهزم compromised host/browser JS ولا يعيد سرية محتوى سُرق. signer/deployer مستقلان، لا production key generation في الأدوات. APK owner keystore مختلف عن Ed25519/JWT/CA/age، ولا تجعل debug key بديلاً إنتاجياً.

هذه إضافات تشغيلية؛ الاختبارات الأخيرة كانت synthetic signature/HTTPS وquarantine017 فقط، لا حادث فعلي أو إعادة full acceptance أو deployment.

عند استعادة persistent scheduling16 أوقف unpublished Outbox بـinfinity/cleared leases كما في SQL المراجع، لا بتعيين published_at كاذب. لا تستأنف notifications القديمة بعد إعادة enrollment دون مراجعة منع التكرار والعضوية؛ احتفظ بـoccurrence/audit history للأدلة.

آخر تمرين020 استعمل DB جديدة وreal certified devices/MLS/TMA2 وexpense history مع age backup وrestore مستقل، و32 جدولاً/494 ACL entries وأصل audit47 ثم20 recovery metadata additions. Production restored API رفض old token وvalid new-key JWT مع old session بـ401؛ worker restartين لم يضاعفا Outbox/history، والمصدر لم يتغير. هذا ليس حادثاً فعلياً أو دليلاً على client/root-custody recovery أو production RTO: آخر technical RTO14.054s يتضمن11s انتظار اختبارات، وRPO0 للfixture quiesced فقط. راجع دليل التعافي والتزم independent approvals؛ لا تستعمل حذف/overwrite acceptance DB أو fake principal repair.
