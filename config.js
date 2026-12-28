/* ============================================================
   إعدادات خدمة العملاء — كل حاجة في مكان واحد
   ------------------------------------------------------------
   • supabaseUrl / supabaseKey: مشروع «mr. youssef 1» (جداول جديدة معزولة
     اسمها support_*). المفتاح ده publishable — آمن في الصفحة لأن كل الجداول
     عليها RLS ومفيش أي وصول مباشر؛ كل النداءات عبر دوال محمية.
   • ai: مزوّد الذكاء الاصطناعي. الافتراضي Pollinations (مجاني، مفتوح المصدر،
     من غير مفتاح): https://github.com/pollinations/pollinations
   ============================================================ */
window.SUPPORT_CONFIG = {
  version: "1.0.0",
  supabaseUrl: "https://mbetcmjxwarfgwctxiqb.supabase.co",
  supabaseKey: "sb_publishable_sKqNWicNtGj5sVwIouiMjQ_v5X4ruyl",
  ai: {
    url: "https://text.pollinations.ai/openai",
    model: "openai",
    timeout: 9000,
    slowMs: 4000
  },
  pollSeconds: 30
};
