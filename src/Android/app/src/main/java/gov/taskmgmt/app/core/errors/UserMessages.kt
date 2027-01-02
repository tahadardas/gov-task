package gov.taskmgmt.app.core.errors

import gov.taskmgmt.app.network.ApiException
import java.io.IOException
import javax.net.ssl.SSLException

/** Arabic, user-facing messages. HTTP codes, stack traces and developer text never reach the screen. */
fun apiMessage(status: Int): String = when (status) {
    400 -> "الطلب غير مقبول. راجع البيانات وأعد المحاولة."
    401 -> "انتهت الجلسة أو بيانات الدخول غير صحيحة. سجّل الدخول من جديد."
    403 -> "ليست لديك صلاحية لتنفيذ هذا الإجراء."
    404 -> "العنصر المطلوب غير موجود أو لم يعد متاحاً لك."
    409 -> "تغيّرت المهمة على الخادم. حدّث البيانات قبل المحاولة مجدداً."
    429 -> "عدد الطلبات كبير. انتظر قليلاً ثم أعد المحاولة."
    in 500..599 -> "الخادم غير متاح حالياً. أعد المحاولة لاحقاً."
    else -> "تعذر تنفيذ الطلب. أعد المحاولة."
}

fun userMessage(error: Throwable): String = when (error) {
    is ApiException -> apiMessage(error.status)
    is SSLException -> "تعذر تأمين الاتصال. تحقق من شهادة الخادم؛ لا يمكن تجاوز التحقق من الشهادة."
    is IOException -> "تعذر الوصول إلى الخادم. تحقق من العنوان والاتصال ثم أعد المحاولة."
    is IllegalArgumentException -> "البيانات المدخلة غير صالحة أو الاستجابة من الخادم غير متوقعة. راجع الحقول وأعد المحاولة."
    else -> "تعذرت العملية. أعد المحاولة، أو راجع المسؤول إذا تكرر الخطأ."
}
