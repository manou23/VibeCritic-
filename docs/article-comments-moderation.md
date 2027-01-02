# إدارة تعليقات المقالات

تُحفظ التعليقات الجديدة في جدول `article_comments` بالحالة `pending`. لا يعيد المسار العام `/api/comments` إلا التعليقات التي حالتها `approved`.

## مراجعة التعليقات

من Cloudflare Dashboard افتح **Workers & Pages → D1 → entertainment-db → Console**.

عرض أحدث التعليقات التي تنتظر المراجعة:

```sql
SELECT id, article_slug, parent_id, display_name, body, created_at
FROM article_comments
WHERE status = 'pending'
ORDER BY created_at ASC;
```

اعتماد تعليق بعد قراءته:

```sql
UPDATE article_comments
SET status = 'approved', updated_at = datetime('now')
WHERE id = 123 AND status = 'pending';
```

رفض تعليق:

```sql
UPDATE article_comments
SET status = 'rejected', updated_at = datetime('now')
WHERE id = 123 AND status = 'pending';
```

استبدل `123` بمعرّف التعليق الحقيقي. لا تعتمد التعليقات آلياً؛ الردود لا تظهر إلا إذا كان التعليق الأصلي معتمداً.

## حدود الحماية الحالية

- طلبات الكتابة تقبل من نفس أصل الموقع فقط.
- الاسم من 2 إلى 40 حرفاً، ونص التعليق من 3 إلى 1200 حرف.
- حد أقصى خمسة طلبات لكل عنوان IP خلال ساعة؛ لا نخزن عنوان IP الخام، بل بصمة SHA-256.
- التعليقات تُحفظ كنص عادي وتُعرض باستخدام `textContent` لمنع تنفيذ HTML أو JavaScript.
- لا تُعرض التعليقات المعلقة أو المرفوضة للزوار.

قبل تفعيل الميزة على الإنتاج، طبّق ترحيل `0008_article_comments.sql` على قاعدة D1 الإنتاجية. لا يكفي وجود ملف الترحيل في GitHub وحده.
