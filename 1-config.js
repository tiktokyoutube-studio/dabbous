/* ------------------------------------------------------------------
   إعدادات التطبيق — المكان الوحيد اللي بيتغير فيه رابط المشروع والمفتاح.
   Supabase Dashboard -> Project Settings -> API:
     Project URL          => SUPABASE_URL
     Project API anon key => SUPABASE_ANON_KEY
   المفتاح ده مفتاح عام (anon) ومصمم يتحط في التطبيقات، والحماية الحقيقية
   بتيجي من سياسات RLS على الجداول (شوف supabase/schema.sql).
------------------------------------------------------------------- */
window.APP_CONFIG = {
  SUPABASE_URL: "https://lhcivfuagoymrvrxivrv.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxoY2l2ZnVhZ295bXJ2cnhpdnJ2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY3NzU0OTMsImV4cCI6MjExMjM1MTQ5M30.doDMXvcFB-h7RNPAkZ0-4MftyY_zAansAeqNMH9s2sM",
  APP_VERSION: "1.0.0",

  /* تأكيد الإيميل:
     false = المشروع مقفول فيه "Confirm email" (Auth -> Providers -> Email)،
             يعني التسجيل بيدخّلك التطبيق على طول.
     true  = المشروع بيبعت لينك تأكيد، والتطبيق هيقول للمستخدم يروح يبص على إيميله.
     غيّر القيمة دي لوحدها لو رجعت تأكيد الإيميل شغال. */
  REQUIRE_EMAIL_CONFIRMATION: false
};
