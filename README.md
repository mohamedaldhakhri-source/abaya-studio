# Abaya Studio · استوديو العباية

تطبيق ويب يعمل على الموبايل لعرض تصاميم العبايات وتجربتها على مجسم ثلاثي الأبعاد حسب الطول والوزن، مع الكعب والشيلة.

- **الموقع:** https://mohamedaldhakhri-source.github.io/abaya-studio/
- **لوحة المصمم:** أيقونة ⚙ أعلى الصفحة (`#/admin`)، اسم المستخدم `admin`.

## كيف يعمل
- واجهة ثابتة (HTML/CSS/JS) مبنية بـ three.js للمجسم، ومنشورة على GitHub Pages من مجلد `docs/`.
- البيانات والصور وتسجيل الدخول على Supabase (مشروع "Abaya App"):
  - جدول `designs` (عبايات وكعوب)، والصور في bucket باسم `designs`.
  - القراءة متاحة للجميع، والإضافة والتعديل والحذف لحساب الأدمن فقط (Row Level Security).

## التطوير
```bash
npm install
npm run dev     # http://localhost:5173
npm run build   # يبني إلى docs/
```
بعد أي تعديل في `src/` أو `public/` شغّل `npm run build` وارفع مجلد `docs/`.
