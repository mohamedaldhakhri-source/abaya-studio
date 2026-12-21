# Abaya Studio · استوديو العباية

تطبيق ويب يعمل على الموبايل لعرض تصاميم العبايات وتجربتها على مجسم ثلاثي الأبعاد حسب الطول والوزن، مع الكعب والشيلة.

- **الموقع:** https://mohamedaldhakhri-source.github.io/abaya-studio/
- **لوحة المصمم:** أيقونة ⚙ أعلى الصفحة (`#/admin`)، اسم المستخدم `admin`.

## كيف يعمل
- واجهة ثابتة (HTML/CSS/JS) مبنية بـ three.js للمجسم، ومنشورة على GitHub Pages من فرع `gh-pages`.
- البيانات والصور وتسجيل الدخول على Supabase (مشروع "Abaya App"):
  - جدول `designs` (عبايات وكعوب)، والصور في bucket باسم `designs`.
  - القراءة متاحة للجميع، والإضافة والتعديل والحذف لحساب الأدمن فقط (Row Level Security).

## التطوير
```bash
npm install
npm run dev     # http://localhost:5173
npm run build   # يبني إلى docs/
```
أي push على `main` يبني الموقع وينشره تلقائياً على فرع `gh-pages` (GitHub Actions).
