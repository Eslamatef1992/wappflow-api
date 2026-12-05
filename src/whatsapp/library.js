// Ready-made templates in the style of Meta's Template Library, in English and Arabic.
// Used when the workspace has no live WhatsApp number yet, or as a fallback if Meta's library can't be reached.
// They are submitted like any new template (Meta still reviews them).

export const TOPICS = [
  { id: 'ORDER_MANAGEMENT', en: 'Orders', ar: 'الطلبات' },
  { id: 'SHIPPING', en: 'Shipping & delivery', ar: 'الشحن والتوصيل' },
  { id: 'PAYMENTS', en: 'Payments', ar: 'المدفوعات' },
  { id: 'APPOINTMENTS', en: 'Appointments', ar: 'المواعيد' },
  { id: 'ACCOUNT_UPDATE', en: 'Account', ar: 'الحساب' },
  { id: 'CUSTOMER_FEEDBACK', en: 'Feedback', ar: 'التقييم' },
  { id: 'PROMOTIONS', en: 'Offers', ar: 'العروض' },
];

const T = (name, topic, category, en, ar) => [
  { name, language: 'en', category, topic, ...en },
  { name: `${name}_ar`, language: 'ar', category, topic, ...ar },
];

export const BUILTIN_LIBRARY = [
  ...T('order_confirmation', 'ORDER_MANAGEMENT', 'UTILITY',
    { header: 'Order confirmed', body: 'Hi {{1}}, thank you for your order {{2}}. We are preparing it now and will let you know when it is on the way.', body_params: ['Sara', '#1042'], buttons: [{ type: 'URL', text: 'View order', url: 'https://example.com/orders/{{1}}' }] },
    { header: 'تم تأكيد طلبك', body: 'مرحباً {{1}}، شكراً لطلبك رقم {{2}}. نقوم بتجهيزه الآن وسنبلغك عند خروجه للتوصيل.', body_params: ['سارة', '#1042'], buttons: [{ type: 'URL', text: 'عرض الطلب', url: 'https://example.com/orders/{{1}}' }] }),
  ...T('order_ready_pickup', 'ORDER_MANAGEMENT', 'UTILITY',
    { body: 'Hi {{1}}, your order {{2}} is ready for pickup at {{3}}. Please bring this message with you.', body_params: ['Sara', '#1042', 'Salmiya branch'], buttons: [{ type: 'QUICK_REPLY', text: 'On my way' }] },
    { body: 'مرحباً {{1}}، طلبك رقم {{2}} جاهز للاستلام من {{3}}. يرجى إبراز هذه الرسالة عند الاستلام.', body_params: ['سارة', '#1042', 'فرع السالمية'], buttons: [{ type: 'QUICK_REPLY', text: 'في الطريق' }] }),
  ...T('order_cancelled', 'ORDER_MANAGEMENT', 'UTILITY',
    { body: 'Hi {{1}}, your order {{2}} has been cancelled. If you paid online, the refund will reach your account within {{3}} working days.', body_params: ['Sara', '#1042', '5'] },
    { body: 'مرحباً {{1}}، تم إلغاء طلبك رقم {{2}}. إذا دفعت إلكترونياً فسيصل المبلغ المسترد إلى حسابك خلال {{3}} أيام عمل.', body_params: ['سارة', '#1042', '5'] }),
  ...T('delivery_on_the_way', 'SHIPPING', 'UTILITY',
    { header: 'Your order is on the way', body: 'Hi {{1}}, your order {{2}} is out for delivery and should arrive {{3}}.', body_params: ['Sara', '#1042', 'within 45 minutes'], buttons: [{ type: 'URL', text: 'Track delivery', url: 'https://example.com/track/{{1}}' }] },
    { header: 'طلبك في الطريق', body: 'مرحباً {{1}}، طلبك رقم {{2}} خرج للتوصيل ومن المتوقع وصوله {{3}}.', body_params: ['سارة', '#1042', 'خلال 45 دقيقة'], buttons: [{ type: 'URL', text: 'تتبع التوصيل', url: 'https://example.com/track/{{1}}' }] }),
  ...T('delivery_completed', 'SHIPPING', 'UTILITY',
    { body: 'Hi {{1}}, your order {{2}} has been delivered. We hope you enjoy it!', body_params: ['Sara', '#1042'], buttons: [{ type: 'QUICK_REPLY', text: 'All good' }, { type: 'QUICK_REPLY', text: 'I have a problem' }] },
    { body: 'مرحباً {{1}}، تم توصيل طلبك رقم {{2}}. نتمنى أن ينال إعجابك!', body_params: ['سارة', '#1042'], buttons: [{ type: 'QUICK_REPLY', text: 'كل شيء تمام' }, { type: 'QUICK_REPLY', text: 'لدي مشكلة' }] }),
  ...T('delivery_failed', 'SHIPPING', 'UTILITY',
    { body: 'Hi {{1}}, we could not deliver your order {{2}} today. Please reply with a good time and address for a new delivery.', body_params: ['Sara', '#1042'], buttons: [{ type: 'PHONE_NUMBER', text: 'Call us', phone_number: '+96500000000' }] },
    { body: 'مرحباً {{1}}، لم نتمكن من توصيل طلبك رقم {{2}} اليوم. يرجى الرد بالوقت والعنوان المناسبين لإعادة التوصيل.', body_params: ['سارة', '#1042'], buttons: [{ type: 'PHONE_NUMBER', text: 'اتصل بنا', phone_number: '+96500000000' }] }),
  ...T('payment_received', 'PAYMENTS', 'UTILITY',
    { header: 'Payment received', body: 'Hi {{1}}, we received your payment of {{2}} for {{3}}. Thank you!', body_params: ['Sara', '25.000 KWD', 'invoice INV-1042'] },
    { header: 'تم استلام الدفعة', body: 'مرحباً {{1}}، استلمنا دفعتك بمبلغ {{2}} مقابل {{3}}. شكراً لك!', body_params: ['سارة', '25.000 د.ك', 'الفاتورة INV-1042'] }),
  ...T('payment_reminder', 'PAYMENTS', 'UTILITY',
    { body: 'Hi {{1}}, this is a reminder that {{2}} for {{3}} is due on {{4}}.', body_params: ['Sara', '25.000 KWD', 'invoice INV-1042', '15 Dec'], buttons: [{ type: 'URL', text: 'Pay now', url: 'https://example.com/pay/{{1}}' }] },
    { body: 'مرحباً {{1}}، نذكّرك بأن مبلغ {{2}} مقابل {{3}} مستحق بتاريخ {{4}}.', body_params: ['سارة', '25.000 د.ك', 'الفاتورة INV-1042', '15 ديسمبر'], buttons: [{ type: 'URL', text: 'ادفع الآن', url: 'https://example.com/pay/{{1}}' }] }),
  ...T('invoice_issued', 'PAYMENTS', 'UTILITY',
    { body: 'Hi {{1}}, your invoice {{2}} for {{3}} is ready.', body_params: ['Sara', 'INV-1042', '25.000 KWD'], buttons: [{ type: 'URL', text: 'View invoice', url: 'https://example.com/i/{{1}}' }] },
    { body: 'مرحباً {{1}}، فاتورتك رقم {{2}} بمبلغ {{3}} جاهزة.', body_params: ['سارة', 'INV-1042', '25.000 د.ك'], buttons: [{ type: 'URL', text: 'عرض الفاتورة', url: 'https://example.com/i/{{1}}' }] }),
  ...T('appointment_confirmation', 'APPOINTMENTS', 'UTILITY',
    { header: 'Appointment confirmed', body: 'Hi {{1}}, your appointment for {{2}} is confirmed on {{3}} at {{4}}.', body_params: ['Sara', 'a haircut', 'Sunday 14 Dec', '5:00 PM'], buttons: [{ type: 'QUICK_REPLY', text: 'Confirm' }, { type: 'QUICK_REPLY', text: 'Reschedule' }] },
    { header: 'تم تأكيد موعدك', body: 'مرحباً {{1}}، تم تأكيد موعدك لـ {{2}} يوم {{3}} الساعة {{4}}.', body_params: ['سارة', 'قص الشعر', 'الأحد 14 ديسمبر', '5:00 مساءً'], buttons: [{ type: 'QUICK_REPLY', text: 'تأكيد' }, { type: 'QUICK_REPLY', text: 'تغيير الموعد' }] }),
  ...T('appointment_reminder', 'APPOINTMENTS', 'UTILITY',
    { body: 'Hi {{1}}, a reminder that your appointment is tomorrow at {{2}}. Reply 1 to confirm or 2 to cancel.', body_params: ['Sara', '5:00 PM'], buttons: [{ type: 'QUICK_REPLY', text: 'Confirm' }, { type: 'QUICK_REPLY', text: 'Cancel' }] },
    { body: 'مرحباً {{1}}، نذكّرك بأن موعدك غداً الساعة {{2}}. رد بـ 1 للتأكيد أو 2 للإلغاء.', body_params: ['سارة', '5:00 مساءً'], buttons: [{ type: 'QUICK_REPLY', text: 'تأكيد' }, { type: 'QUICK_REPLY', text: 'إلغاء' }] }),
  ...T('account_welcome', 'ACCOUNT_UPDATE', 'UTILITY',
    { body: 'Welcome {{1}}! Your account with {{2}} is ready. Reply to this message any time if you need help.', body_params: ['Sara', 'our store'] },
    { body: 'أهلاً {{1}}! حسابك لدى {{2}} أصبح جاهزاً. رد على هذه الرسالة في أي وقت إذا احتجت مساعدة.', body_params: ['سارة', 'متجرنا'] }),
  ...T('account_points_update', 'ACCOUNT_UPDATE', 'UTILITY',
    { body: 'Hi {{1}}, you earned {{2}} points with your last purchase. Your balance is now {{3}} points.', body_params: ['Sara', '50', '320'] },
    { body: 'مرحباً {{1}}، حصلت على {{2}} نقطة من مشترياتك الأخيرة. رصيدك الآن {{3}} نقطة.', body_params: ['سارة', '50', '320'] }),
  ...T('feedback_request', 'CUSTOMER_FEEDBACK', 'UTILITY',
    { body: 'Hi {{1}}, how was your experience with your recent order {{2}}?', body_params: ['Sara', '#1042'], buttons: [{ type: 'QUICK_REPLY', text: 'Great' }, { type: 'QUICK_REPLY', text: 'Okay' }, { type: 'QUICK_REPLY', text: 'Not good' }] },
    { body: 'مرحباً {{1}}، كيف كانت تجربتك مع طلبك الأخير رقم {{2}}؟', body_params: ['سارة', '#1042'], buttons: [{ type: 'QUICK_REPLY', text: 'ممتازة' }, { type: 'QUICK_REPLY', text: 'جيدة' }, { type: 'QUICK_REPLY', text: 'غير جيدة' }] }),
  ...T('review_request', 'CUSTOMER_FEEDBACK', 'MARKETING',
    { body: 'Hi {{1}}, thank you for choosing us! Would you take a minute to leave us a review?', body_params: ['Sara'], buttons: [{ type: 'URL', text: 'Leave a review', url: 'https://example.com/review' }] },
    { body: 'مرحباً {{1}}، شكراً لاختيارك لنا! هل يمكنك تخصيص دقيقة لتقييمنا؟', body_params: ['سارة'], buttons: [{ type: 'URL', text: 'اترك تقييماً', url: 'https://example.com/review' }] }),
  ...T('special_offer', 'PROMOTIONS', 'MARKETING',
    { header: 'A special offer for you', body: 'Hi {{1}}, enjoy {{2}} off everything until {{3}}. Use code {{4}} at checkout.', body_params: ['Sara', '20%', '31 Dec', 'WINTER20'], footer: 'Reply STOP to unsubscribe', buttons: [{ type: 'URL', text: 'Shop now', url: 'https://example.com' }] },
    { header: 'عرض خاص لك', body: 'مرحباً {{1}}، استمتع بخصم {{2}} على كل المنتجات حتى {{3}}. استخدم الكود {{4}} عند الدفع.', body_params: ['سارة', '20%', '31 ديسمبر', 'WINTER20'], footer: 'أرسل STOP لإلغاء الاشتراك', buttons: [{ type: 'URL', text: 'تسوّق الآن', url: 'https://example.com' }] }),
  ...T('new_arrivals', 'PROMOTIONS', 'MARKETING',
    { body: 'Hi {{1}}, new arrivals just landed at {{2}}! Be the first to see them.', body_params: ['Sara', 'our store'], footer: 'Reply STOP to unsubscribe', buttons: [{ type: 'URL', text: 'See what is new', url: 'https://example.com/new' }] },
    { body: 'مرحباً {{1}}، وصلت تشكيلة جديدة إلى {{2}}! كن أول من يشاهدها.', body_params: ['سارة', 'متجرنا'], footer: 'أرسل STOP لإلغاء الاشتراك', buttons: [{ type: 'URL', text: 'شاهد الجديد', url: 'https://example.com/new' }] }),
  ...T('abandoned_cart', 'PROMOTIONS', 'MARKETING',
    { body: 'Hi {{1}}, you left some items in your cart. Complete your order now before they sell out.', body_params: ['Sara'], buttons: [{ type: 'URL', text: 'Complete order', url: 'https://example.com/cart' }] },
    { body: 'مرحباً {{1}}، تركت بعض المنتجات في سلتك. أكمل طلبك الآن قبل نفادها.', body_params: ['سارة'], buttons: [{ type: 'URL', text: 'أكمل الطلب', url: 'https://example.com/cart' }] }),
];

/** Library item → template components (HEADER/BODY/FOOTER/BUTTONS), with Meta example values. */
export function itemComponents(item, inputs = []) {
  const c = [];
  if (item.header) c.push({ type: 'HEADER', format: 'TEXT', text: item.header });
  const vars = (item.body.match(/\{\{\d+\}\}/g) || []).length;
  c.push({ type: 'BODY', text: item.body, ...(vars ? { example: { body_text: [Array.from({ length: vars }, (_, i) => String(item.body_params?.[i] ?? `value${i + 1}`))] } } : {}) });
  if (item.footer) c.push({ type: 'FOOTER', text: item.footer });
  if (item.buttons?.length) {
    c.push({
      type: 'BUTTONS',
      buttons: item.buttons.map((b, i) => {
        const inp = inputs[i] || {};
        if (b.type === 'URL') {
          const url = inp.url || b.url;
          return { type: 'URL', text: b.text, url, ...(/\{\{1\}\}/.test(url) ? { example: [url.replace('{{1}}', 'ABC123')] } : {}) };
        }
        if (b.type === 'PHONE_NUMBER') return { type: 'PHONE_NUMBER', text: b.text, phone_number: inp.phone_number || b.phone_number };
        return { type: b.type || 'QUICK_REPLY', text: b.text };
      }),
    });
  }
  return c;
}

const norm = (s) => String(s || '').toLowerCase();
export function searchBuiltin({ search, topic, language } = {}) {
  const q = norm(search);
  return BUILTIN_LIBRARY.filter((t) => (!topic || t.topic === topic)
    && (!language || t.language.startsWith(String(language).slice(0, 2)))
    && (!q || [t.name, t.header, t.body, t.footer, ...(t.buttons || []).map((b) => b.text)].some((x) => norm(x).includes(q))));
}
