# قوالب Linux للمراجعة فقط

لم تُنشر هذه الملفات ولم تُنشأ خدمات أو مستخدمون أو قواعد جدار ناري على خادم خارجي. استبدل `govtask.example.invalid` والمسارات قبل الاختبار. وحدتا التشغيل هما API وNginx فقط؛ الهوية والجدولة داخل الـModular Monolith، ولا تُشحن وحداتSystemd بأسماء ملفات تنفيذ وهمية.

## فصل الحسابات والأسرار

- أنشئ خارج هذا المستودع مستخدمي نظام بلا shell ولا صلاحيةsudo: `govtask-api` و`govtask-proxy` وحساباً منفصلاً للنسخ. حسابات DB للهوية والجدولة والتدقيق منفصلة حتى مع استضافتها داخل عمليةAPI. ملفات `/opt/govtask` مملوكة لمسؤول النشر وقابلة للقراءة فقط للخدمة، وليس قابلة للكتابة من التطبيق.
- جهّز أدوار DB مستقلة rt_api/rt_identity/rt_scheduler/rt_backup بلا super/CREATE ROLE/CREATE DB/BYPASS للـruntime/backup وبلا ownership للـbackup. دور الترحيل/الاستعادة مختلف ومؤقت وتُراجع امتيازاته/definer. يجب وجود rt_api قبل001 ثم جميع migrations المكتشفة؛ نجح Fresh Setup حتى012. migration010 يمنح backup SELECT/policies دون BYPASS ويجبر RLS على auth؛ نجح LOGIN عضويته الوحيدة rt_backup على الجداول22 حتى012. pg_dump --enable-row-security وpreflight إلزاميان بلا override. restore يصفر actor ويضيف audit metadata-only منذ012؛ review الإنتاج مستقل وما زال مطلوباً.
- الملف الخارجي `/etc/govtask/api.env` ليس ضمن الحزمة: اجعله root-only ‏`0600`. يقرأsystemd الملف قبل تغيير المستخدم. لا تستخدم حسابDB واحداً للخادم والهوية والجدولة والتدقيق، ولا تدّع عزل عمليات من مجرد اختلاف حساباتDB.
- الحد الأدنى لإعدادAPI: `ConnectionStrings__TaskDb` باتصال خارجي إلىrt_api و`ConnectionStrings__IdentityDb` إلىrt_identity بحساب مختلف، و`Jwt__Key` ‏Base64 يفك إلى32 بايت عشوائية على الأقل، و`Security__KeyRingPath` مطلق موجود خارجي معACL للخدمة، و`Security__PublicOrigin=https://govtask.example.invalid` و`AllowedHosts=govtask.example.invalid`. حافظ علىTrustedProxies فارغة إلا لعناوينproxy مراجَعة. اتصالNginx→API عبرHTTPS وليس بديلاً عنهForwardedHeaders. لا توجد قيمة سرية نموذجية.
- `ConnectionStrings__SchedulerDb` مطلوب في Production ويمكّن worker داخل عملية API الحالية بحساب rt_scheduler مختلف؛ backend يرفض غيابه ويطبّق RuntimeGuard على الاتصالات الثلاثة: PostgreSQL18+، بلا superuser/BYPASSRLS/CREATE ROLE/CREATE DB أو ملكية schema/table. لا تُفعّل أيضاً خدمة scheduler مستقلة فتكرر العامل. فصل الخدمة المستقبلية يحتاج تغييراً معمارياً مراجَعاً قبل حذف سر scheduler من API؛ الفصل الحالي DB accounts وليس عزل عملية.
- `ConnectionStrings__AuditDb` اختياري read-only rt_audit، distinct fourth user بلا runtime/identity/scheduler grants أو ownership/BYPASS؛ عدم ضبطه audit503 لا fallback. لا SourceKeys/server private MLS authority. خدمات systemd تظل non-root؛ الهوية/worker/audit الحالية co-hosted فلا تدّع process isolation من اختلاف DB users.
- جهّز `ASPNETCORE_Kestrel__Certificates__Default__Path` إلى PFX خارجي محمي وpassword خارجي عند الحاجة. شهادة API الداخلية تحمل SAN ‏`localhost` وتطابق CA التي يتحقق منها nginx؛ شهادة frontend تحمل SAN النطاق العام. مفاتيح DataProtection ليست مفاتيح JWT وتحتاج استرداداً مستقلاً.
- `StateDirectory=govtask-api` يسمح كتابة حالة الخدمة تحت `/var/lib/govtask-api` رغم ProtectSystem=strict؛ جهّز مجلد keys محمياً موجوداً هناك واضبط Security__KeyRingPath إليه خارج الحزمة. لا تجعل `/opt/govtask` أو مجلد web قابلاً للكتابة، ولا تضع key ring في /etc للقراءة فقط ثم تتوقع تدوير مفاتيح DataProtection. راجع الحماية عند الراحة/محمّل الأسرار الفعلي؛ وجود مجلد لا يثبت تشفير ملفات المفاتيح.
- أسرار البيئة ليست خزنة: يستطيع root/العملية قراءتها وقد تظهر في dump. منع core dumps مفعّل؛ الأفضل مدير أسرار أو systemd credentials مع محمّل مدعوم فعلياً من التطبيق، لا مجرد `LoadCredential` دون محمّل. لا تطبع `systemctl show` أو البيئة في تقرير عام.
- مفاتيح TLS منفصلة عن age وعن JWT؛ صلاحية ملف TLS للمسؤول/خدمة nginx فقط، ومفتاح age الخاص للاسترداد خارج الخادم أو في مخزن استرداد مستقل.
- قالب `govtask-nginx.service` يشغّل master وworkers دون root، بصلاحية وحيدة CAP_NET_BIND_SERVICE لربط 443. راجع قبول هذه capability صراحةً، أو اختر منفذاً عالياً مع proxy خارجي معتمد. قالب nginx-main يُثبت يدوياً بعد المراجعة كـ`/etc/govtask/nginx.conf` والقالب site كـ`/etc/govtask/nginx-site.conf`، بلا directive user. systemd يجهز مجلدات runtime/state/log للحساب، ويحتاج nginx قراءة TLS/CA فقط دون أسرار API/age. لا تنسخ ملفات أو تُفعّل الخدمة ضمن هذه المهمة.

## الشبكة وHTTPS

واجهة الويب و`/api/` و`/health/` على أصل HTTPS واحد. nginx لا يفتح HTTP/80 ولا يقبل Host آخر أو Origin آخر. اتصال nginx→API HTTPS حصراً على loopback مع `proxy_ssl_verify on` وCA خارجية وSAN ‏localhost؛ ليس أصلاً ثانياً للمستخدم. اسم النطاق العام يجب أن يطابق SAN وشهادة موثوقة على الأجهزة. لا تثق في forwarded headers من أي proxy غير معروف ولا تُمرّر قيمة يرسلها العميل كما هي.

WebSocket upgrade المسموح هو websocket فقط لدعم SignalR عبر نفس الأصل؛ لا يفتح منفذاً جديداً ولا يتجاوز Origin أو authentication. اختبر الاتصال/إعادة الاتصال في البيئة الفعلية، ولا تمرر tokens في query string.

PostgreSQL يستمع على loopback ويستخدم TLS وشهادة SAN مطابقة؛ العملاء يستخدمون `sslmode=verify-full` وCA خارجية، لا trust ولا تعطيل تحقق TLS. مثال pg_hba للمراجعة لا يحوي كلمة مرور ولا يفتح DB على LAN. قيود systemd تسمح loopback فقط؛ نقل DB/الهوية لخادم آخر يتطلب مراجعة allowlist وليس إزالة العزل.

قواعد الجدار الناري يطبقها مسؤول مخوّل بعد موافقة صريحة: 443 من شبكة الأجهزة المعتمدة فقط، منفذ الإدارة من شبكة إدارة فقط، بلا وصول خارجي لـ5080 أو PostgreSQL. لا يوجد سكربت نشر أو فتح منافذ تلقائي.

## تحقق قبل التفعيل

1. افحص إصداراتdotnet/nginx/PostgreSQL وage وتواقيع ومصادر الحزم. شغّل فقط وحدتيAPI/Nginx الموجودتين فعلياً، ولا تنشئ خدمات مستقلة للهوية/الجدولة دون تنفيذ ومراجعة معمارية.
2. نفّذ `nginx -t` و`systemd-analyze verify` على القوالب المعدلة في بيئة اختبار، ثم راجع `systemd-analyze security`؛ بعض الخصائص تحتاج systemd حديثاً. لا تُفعّل وحدات غير مكتملة.
3. افحص trusted HTTPS وHost/Origin المرفوضين وCSP/WASM وطلبات الويب العربية؛ لا توسّع CSP بـunsafe-inline أو unsafe-eval كحل سريع. توجيه wasm-unsafe-eval للـWASM الموثوق فقط، وrequire-trusted-types-for script مع trusted-types gov-task-worker يطابق policy العميل. root للويب هو /opt/govtask/api/wwwroot المضمّن في الحزمة، بلا أصل/منفذ web منفصل. readiness يعتمد HTTP200 من backend، لا رقم migration ثابت في سكربت المشغّل.
4. تأكد من أن النظام لا يصدر local-token في Production، لا يوجد حساب إدارة تلقائي، وDB يتوقف fail-closed عند غياب الاتصال. اختبر تفويض العضوية/القنوات على التنفيذ الفعلي.
5. أكمل اختبار نسخة age واستعادتها وعزل الجلسات، سجلات محمية مع تدوير واحتفاظ معتمد، مراقبة 401/403/429 وأخطاء DB والمساحة وتجديد TLS. سجلات nginx الأخطاء قد تحتوي مسارات/metadata، فتحتاج تنقيحاً وضبط وصول واحتفاظ.

راجع `docs/OPERATOR-GUIDE-AR.md` و`docs/DISASTER-RECOVERY-AR.md` و`deploy/linux/RELEASE-SIGNING-AR.md` لخطة توقيع/تحقق Ed25519 الخارجية بلا مفاتيح إنتاج أو نشر منفذ. هذه القوالب ليست شهادة جاهزية إنتاج.

## مرحلة source13–17

API-CONTRACT الحالي يضيف permissions/refresh families وpersistent scheduling وMFA/recovery. SQL restore المرفق يلغيها بأسماء مراجَعة وto_regclass guards، مع actor reset وFORCE RLS داخل transaction. Whole backup/restore القديم012 وSQL quarantine017 مختلفان؛ لا تفترض full acceptance للمصدر الجديد. لا تبدل HTTPS/Trusted Types gov-task-worker أو self/WASM/font headers بحلول unsafe-inline/eval؛ القالب الحالي يشمل خطوطاً ذاتية الأصل وWASM. Private test CA من Setup-Https لا يُنشر إلى system/Android release، ولا يُضمّن في artifact؛ system PKI/trust owner-approved خارج هذه المهمة.

Sign/Verify/APK tools الجديدة في scripts تستخدم keys خارج repo/package وpassword env/stdin ولا upload/deploy. Final package/SBOM يؤجل إلى انتهاء agents وإعلان owner؛ لا polling أو build فوق مصدر متغير، ولا قبول SDK/NDK licences تلقائياً. Windows5.1/minisign/apksigner/nginx/systemd validation غير متاحة هنا.
