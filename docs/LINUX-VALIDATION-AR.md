# تحقق Linux محلي — ليس نشراً

تمت تهيئة ملفColima مستقل باسم `govtask-validation-20261231` علىmacOS، دون تفعيلcontext افتراضي أو تمريرSSH agent أو تركيب مجلدات المستخدم. Docker يستخدمUnix socket الخاصة به؛ لم يُفتح منفذ خدمة ولم يُنشر خادم خارجي.

## البيئة والنتائج
- صورةMicrosoft الرسمية `.NET10 / Ubuntu24.04 Noble ARM64`، مثبتة بالدليل:
  `sha256:482bca7e7729e4a3231f67968b91a9ae167943e8d9f1c9b3e8f4ec0216c3afeb`.
- Runtime فعلي: `Microsoft.AspNetCore.App10.0.16` و`.NETCore.App10.0.16`.
- حزمUbuntu الموقعة: Nginx1.24.0-2ubuntu7.23 وsystemd255.4-1ubuntu8.19.
- `systemd-analyze verify` لوحدتيAPI/Nginx: نجح داخل الحاوية. لم يتم تشغيلsystemd كـPID1 أو إثباتhardening وقت التشغيل.
- `nginx -t` تحت المستخدمغيرRoot `govtask-proxy`، معnetwork=none وcap-drop=ALL وno-new-privileges: نجح.

كشفت الجولة الأولى خطأفعلياً: تهيئةNginx فتحت افتراضياً `/var/log/nginx/access.log` المملوك لـRoot رغم تعطيلسجل الوصول فيvirtual host. أُصلح بإضافة `access_log off` إلىhttp context، وأُعيد الاختبارالمتأثر وحده ونجح. لم تُوسّع صلاحياتالمستخدم ولم تُلغَقيودالعزل.

أزيلت وحدتاidentity/scheduler الوهميتان اللتان كانتا تشير إلىDLL غيرموجودة؛ التنفيذ ModularMonolith داخلAPI معحساباتDB منفصلة، ولا يُشحن كأنهMicroservices مكتملة. أضيفProductionConfigurationTemplate خالٍ منالأسرار، وتطابق حدالطلب العام36MiB معKestrel؛ حدالمرفق المشفر25MiB يبقى مستقلاً.

الأدلةفي `$TMPDIR/opencode/govtask-linux-VtOOea/` وصورةالاختبار `govtask-linux-validation:20261231122743`. الجولةالأصليةتتضمنفشلNginx؛ أمرالتحققالمركّز بعدالإصلاح نجح. شهاداتالحاوية ومفاتيحها اصطناعيةللاختبار فقط، ولا تدخلحزمةالإنتاج أوAPK.

إعادةالتحقق: `tests/Deployment/validate-linux.sh` معDOCKER_BIN وDOCKER_HOST محليينصريحين. لايمسح صوراًأوقواعدبياناتالمستخدم. لا تعتبرنتائجالصياغة دليلاً علىنشرAPI أوتواصله معPostgreSQL داخلLinux.
