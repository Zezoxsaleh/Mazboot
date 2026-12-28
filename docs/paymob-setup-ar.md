# إعداد Paymob في Mazboot

الدفع المصري شغال بكود كامل (كارت/ميزة، محافظ موبايل زي فودافون كاش، وفوري)،
لكن محتاج حساب تاجر Paymob ومفاتيحه. **المفاتيح ما تتبعتش في الشات أبدًا** —
بتتحط في ملف `backend/.env` على جهازك بس.

## الخطوات

1. اعمل حساب تاجر على Paymob (accept.paymob.com) وفعّل طرق الدفع:
   - **Cards** (فيزا/ماستركارد/ميزة)
   - **Mobile Wallets** (فودافون كاش، أورانج كاش، e& money)
   - **Cash / Fawry** (أكواد دفع كاش)
2. من لوحة Paymob → Settings → Developers → API Keys خد:
   - `PAYMOB_API_KEY`
   - `PAYMOB_HMAC_SECRET`
3. من Developers → Payment Integrations خد رقم كل تكامل (Integration ID):
   - `PAYMOB_INTEGRATION_CARD`
   - `PAYMOB_INTEGRATION_WALLET`
   - `PAYMOB_INTEGRATION_FAWRY`
4. من Developers → iFrames اعمل iframe للكارت وخد رقمه: `PAYMOB_IFRAME_ID`
5. في كل تكامل، حط رابط الـ callback (Transaction Processed Callback):
   `https://YOUR-DOMAIN/payments/paymob/webhook`
   (لازم الدومين يكون عام وHTTPS عشان Paymob يوصله؛ محليًا استخدم نفق زي ngrok للتجربة.)
6. حط القيم في `backend/.env` (الأسماء موجودة في `backend/.env.example`) وشغّل الباك إند.

## إزاي بيشتغل

- العميل يختار الطريقة في الـ checkout؛ الطلب بيتنشأ `PENDING`.
- كارت → تحويل لصفحة Paymob الآمنة (iframe). محفظة → تحويل لتأكيد المحفظة.
  فوري → كود مرجعي يدفع بيه كاش في أي منفذ فوري.
- الطلب ما بيبقاش `PAID` غير لما يوصل callback من Paymob ونتحقق من توقيعه
  (HMAC-SHA512) ومن المبلغ والعملة. المتصفح ما بيقررش الدفع أبدًا.
- لو طلب مدفوع اتلغى، الاسترجاع بيحصل تلقائيًا عبر Paymob refund.
- Stripe لسه موجود كخيار بديل لو مفاتيحه متظبطة، والكاش عند الاستلام شغال دايمًا.
- صفحة الـ checkout بتسأل `GET /payments/methods` وبتعرض بس اللي متظبط فعلًا.
