# نتائج الأمن

| ID | الخطورة | النتيجة | الحالة |
|---|---|---|---|
| S01 | حرجة | GET tasks بلا مصادقة أو عضوية | أُصلحت؛ API/SQL negative tests |
| S02 | حرجة | إنشاء/قراءة/استلام يعود لبيانات وهمية عند فشل DB | أُزيل fallback؛ فشل مغلق |
| S03 | حرجة | local-token يمنح دور مدير دون هوية | أُزيل من التشغيل |
| S04 | عالية | packets تعيد Accepted دون حفظ | أُصلحت؛ durable/idempotency tests |
| S05 | حرجة | لا هوية/جهاز/جلسة ولا RLS فعلي | MVP أمني حقيقي اختُبر؛ recovery/passkeys/refresh باقية |
| S06 | عالية | لا حد موحد للمحتوى ولا state machine سليمة | API/Rust أُصلحا واختُبرا؛ تطبيق MLS/المرفقات داخل Android الحالي باقٍ |
| S07 | حرجة | Web لا يملك MLS/WASM متوافقاً مثبتاً | مفتوحة؛ يمنع إرسال المحتوى |
| S08 | عالية | UI ثابتة وأزرار غير متصلة | جارٍ الإصلاح |
| S09 | عالية | تشغيل LAN بلا HTTPS والنسخ DPAPI غير محمولة | جارٍ الإصلاح |

لا اعتماد أمني إنتاجي دون مراجعة مستقلة. الخادم لا يحصل على مفاتيح E2EE.

ملاحظات جديدة: تم منع trusted-proxy-empty من الوثوق بكل الوكلاء. سلسلة التدقيق تحتاج anchoring خارجياً؛ سيطرة كاملة على الخادم تبقى خارج ضمان السجل المحلي. Identity وruntime حسابان منفصلان لكن داخل عملية API واحدة حالياً. الجهاز المعتمد لتوقيع الدخول لا يصبح تلقائياً عضواً في MLS. Rust snapshots معرضة للrollback إذا أعاد المهاجم الحالة القديمة؛ اختبار يثبت هذا الحد.

| ID | الخطورة | نتيجة المتابعة | الحالة |
|---|---|---|---|
| S10 | عالية | CVE-2026-49451 في اعتماد OpenAPI المتعدي | أُصلحت2.7.5؛ build/audit/OpenAPI endpoint اختُبرت |
| S11 | عالية | Android native binaries قديمة دون provenance محدثة | مفتوحة؛ نجاح TMA1 ليس اعتماد TMA2/تقوية Rust |
| S12 | عالية | لا نشر/إصدار متصفح موثوق موقع مثبت | خطة فقط؛ RESTRICTED محجوبة |
| S13 | عالية | Replay protection لا تقاوم rollback كامل لحالة العميل | اختبار يثبت الحد؛ يلزم آلية monotonic مستقلة |
| S14 | متوسطة | assets login حُجبت بسبب fallback authorization | أُصلحت باستثناء ملفات build المحدود؛ اختبار Production فعلي |
| S15 | عالية | rls backup grants غير كافية |010 تعالج القراءة دون BYPASSRLS؛ اختبار portable read-only جارٍ |
| S16 | عالية | مدير مشارك بكتابة مالية كان يستطيع الاعتماد دون تفويض approve مستقل | أُصلحت API وDB writer guard في011؛ negative/positive Production tests نجحت |
| S17 | عالية | تغييرepoch منجهازمالكmetadata غيرعضوCrypto وGUCانتحالهويةDB |018تحققlivesessiontuple/cryptoScope وSQLguards؛ اختباراتسلبيةنجحت |
| S18 | عالية | WORKreasons/obstacles لم تكنموحدةمعsequence/epoch/Outbox |019أصلحالحفظالذري/idempotency،310اختباراتخادمنجحت |
| S19 | عالية | انتهاءDeviceCert بلاتحديثLeafقديوقفالمجموعات | group.renew_credential مدعوم؛35tests/WASM نجحت، UI/native runtime قيدالتحقق |
| S20 | متوسطة | NginxغيرRoot يحاولفتحسجلوصولRoot افتراضياً | أُصلحhttp access_log off؛ اختبارLinuxnon-root ناجح |
