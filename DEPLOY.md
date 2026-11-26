# تركيب إيواء نسخة حقيقية (بدون أي بيانات)

هذا الدليل يجهّز موقعًا **نظيفًا تمامًا**: لا مخيمات ولا أسر ولا حسابات تجريبية. يوجد فقط حساب مدير المنصة الذي تنشئه أنت.

## 1) الخادم (Ubuntu 22.04+)

```bash
sudo apt update && sudo apt install -y git nginx mariadb-server mariadb-client
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
sudo npm i -g pm2
sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable   # 3306 يبقى مغلقًا
```

## 2) قاعدة البيانات (مستخدم خاص وليس root)

```bash
sudo mariadb -e "CREATE DATABASE iwaa CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'iwaa_app'@'localhost' IDENTIFIED BY 'كلمة-مرور-قوية';
GRANT ALL PRIVILEGES ON iwaa.* TO 'iwaa_app'@'localhost'; FLUSH PRIVILEGES;"
```

## 3) الشيفرة والإعداد

```bash
git clone <رابط المستودع> /opt/iwaa && cd /opt/iwaa
npm ci
cp apps/api/.env.production.example apps/api/.env
nano apps/api/.env        # DATABASE_URL, WEB_ORIGIN, JWT_SECRET (ولّده), اتركوا LIVE_DEMO=false
npm run build
```

> الخادم يرفض الإقلاع في الإنتاج إذا بقي `JWT_SECRET` قيمة افتراضية أو كان `LIVE_DEMO=true`.

## 4) التركيب النظيف وإنشاء مدير المنصة

```bash
npm run fresh -- --name "اسم المدير" --email admin@yourdomain.org
```

- ينشئ الجداول ويضيف **حساب المدير فقط**. إن لم تمرّر `--password` تُولَّد كلمة قوية وتُطبع **مرة واحدة**: احفظها وغيّرها بعد أول دخول.
- يرفض العمل إذا وُجد أي مستخدم، فلا يمكن أن يمسح نظامًا قائمًا بالخطأ.
- **لا تشغّل** `npm run db:seed` أبدًا: هذا يمسح القاعدة ويملؤها ببيانات العرض.

## 5) التشغيل كخدمة

```bash
pm2 start ecosystem.config.cjs && pm2 save && pm2 startup   # نفّذ الأمر الذي يطبعه
curl localhost:4100/api/v1/health                            # {"status":"ok"}
```

## 6) النطاق وHTTPS (Nginx)

```nginx
server {
  server_name iwaa.yourdomain.org;
  client_max_body_size 40m;
  location / {
    proxy_pass http://127.0.0.1:4100;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;          # للإشعارات المباشرة (SSE)
    proxy_read_timeout 1h;
  }
}
```
ثم `sudo certbot --nginx -d iwaa.yourdomain.org`. **يلزم HTTPS** لأن ملف الدخول يُرسل بوسم `secure` في الإنتاج.

## 7) تجهيز النظام من داخل الموقع (بالترتيب)

1. ادخل بحساب المدير.
2. **المخيمات ← إضافة مخيم**: الاسم والنوع والسعة والمنطقة، واضغط موقعه على الخريطة.
3. بعد الإضافة تنتقل مباشرة إلى **خريطة المخيم**: ارسم حدوده (بالنقر على القمر الصناعي أو بالمشي بالجوال) ثم القواطع.
4. **المستخدمون ← إضافة مستخدم**: مدير مخيم، مدخل بيانات، مندوب ميداني، مشرف، مراقب. كلمات مرور 8 أحرف فأكثر.
5. **مركز البيانات ← استيراد**: نزّل «قالب الأسر والأفراد» (أسماء المخيمات والقواطع مضمّنة فيه)، املأه، ارفعه، راجع المعاينة ثم أكّد. جرّب بخمس أسر أولًا.
6. راجع **التنبيهات** لكشف التكرار وأخطاء الهويات بعد الرفع.
7. **المشاريع**: أنشئ الجهات المانحة والمشاريع والحصص.

## 8) قبل الإطلاق

- [ ] `curl https://<موقعك>/api/v1/public/login-hints` يعطي `{"demo":false}` (لا حسابات تجريبية).
- [ ] صفحة الدخول لا تعرض حسابات تجربة ولا كلمة سر.
- [ ] نسخة احتياطية يومية تعمل (صفحة النسخ الاحتياطي) ونُسخ مجلد `apps/api/backups` إلى مكان خارج الخادم، وجُرّبت **الاستعادة** مرة (`npm run restore -w @iwaa/api`).
- [ ] مراقبة `/api/v1/health` (UptimeRobot أو غيره).
- [ ] كل مستخدم بكلمة مرور خاصة؛ عطّل حساب أي موظف يغادر.
- [ ] تجربة مخيم واحد وعدد قليل من المستخدمين أسبوعين قبل التوسع.
