# GOV-TASK — stable integration checkpoint (schema020)

الفرع: `implementation/security-hardening`. طلب المالك حفظ ورفع هذه النقطة؛ لا دمج فيmain أو نشر خادم أو توقيع إنتاجي. هذه **نقطة مستقرة مختبرة وليست إعلان اكتمال المشروع أو اعتماده للإنتاج**.

## المخرجات
- BackendASP.NET10/Npgsql/PostgreSQL18، هجرات001–020، RLS/sessions/devices/MFA/refresh/recovery/RBAC وأحداث تدقيق.
- ReactRTL معWASM/WebWorker وMLS وFINANCE مستقلة وTMA2 ومحتوى/استردادعميل مشفر، وKotlinCompose/Keystore بنفس النواة الحالية.
- مهام وحزم ومعوقات/أحداثمالية وOutbox بحفظذري/idempotency/revision/epoch.
- جدولةدائمة/recurrence/leases/conditions وSignalRgeneric notifications.
- أدواتTLS/agebackup/restore/sign/verify، templatesLinuxnon-root، أدلة عربية وSBOM/provenance.
- DebugAPK قابل للتثبيت للتجربة، وReleaseAPK غيرموقّع؛ مفاتيحالإنتاج يوفرهاالمالك خارجGit.

## التحقق
- Web107tests/build/audit نجحت؛ liveassignment/Welcome/chat/TMA2/obstacle والمالية115USDapproved/40EURpending واسترداد21رسالة+ملفمطابقSHA256.
- Androidcombinedacceptance:18unit/12ARM64component، live30/11/5/33manager/employee/account/content recovery، TMA2 كامل25MiB وoversize rejection، debug/release/lint/CAexclusion.
- Rust35، Server019:310+89،020:119+89، MFA66عند018، Scheduling70؛ الأرقام تخصوحدات/جولاتمتداخلة وليستتجميعاًلعددunique tests.
- Schema020performance10k/20k/60k/100k، وbackup/restore32جدولاً/494ACL/oldsession401/restartnoduplicate. LinuxNginxnon-root/Systemd syntax نجحا محلياً.
- الحزمة الموحدة `artifacts/Stable-Checkpoint-020/` بُنيت منSource مجمدة. كشفت محاولةالأولىعدم اكتشافSDK؛ أُصلح الكشف وإعادةبيئةالمشغّل، ثمنجحالبناء. SBOM560components داخلالحزمة.
- فحصGitleaks staged: noleaks، وفحصأنماطضيقة:0findings. NuGet/npm audits نظيفةوفقالمصادر. CargoAudit تحذيرunmaintainedproc-macro-error2 بلاfixedupgrade؛ بعضتراخيص/provenance تحتاجمراجعة.
- فحصGitHistory أظهر4false positives:بصماتprovenanceSHA256 واسمdependencylibcrux؛ الاستثناءات.bounded byexactfingerprintsفي.gitleaksignore، وليستتعطيلاًللفحصأوقواعده.

## حدود معروفة
- TaskWebtest انتهى بأمان فيReview/revision6؛ HTTP429 أوقفconfirmation. Closure/liveReports/privateSave/MFAوcomprehensiveUInegatives ليستaccepted.
- Web/Android receipts وclientrecoveryformats ليستinteropaccepted بالكامل؛ لا x86runtime أوphysicalphone/hardware-backed/Wi-Fi/Windows5.1 acceptance.
- Approvedexport/print/chooser/custody/rootrotation/مدىالـSAST والمراجعةالأمنيةالمستقلة وسياساتالجهة باقية. RESTRICTED محجوبة عنالمتصفحوالهواتفالشخصية.
- PublicdebugCA فقط مضمّنة ضمنdebug، مستثناة منRelease؛ **لاCAprivatekey أوprodsigningkey أوfixturecredentials فيGit**. الشهادةالاصطناعيةلا تستخدم للإنتاج.
- بياناتالاختبار/profiles ومفاتيحالاسترداد محفوظةخارجGit. فقدكلالأجهزةومفاتيحالاسترداد قد يجعلالمحتوىغيرقابلللاستعادة. لا servermasterE2EEkey.

## بصمات الحزمة المحلية
- `GovTask-debug.apk`: `16474b9a1037b2d27a0f534b1fc69c467b3cb0a1e88ee735b68a9547a4615f02`.
- `GovTask-release-unsigned.apk`: `84f6614625b7c69d95bc7212f64176f8186c8947d69cbda7e46a27c900060a3e`.

APKs/SBOM/build outputs تبقىlocalartifacts غيرمرفوعة معGit؛ يمكن إنتاجها بالسكربتات مننسخةالمصدر. اقرأPROJECT_STATE وTEST_RESULTS وcheckpointfiles للحدود وإعادةالاختبار.
