
(function () {
  const C = window.CHO2 = window.CHO2 || {};

  C.SUPABASE_URL = 'https://sopnaeieishndiwhjupl.supabase.co';
  C.SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNvcG5hZWllaXNobmRpd2hqdXBsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0NzcwODIsImV4cCI6MjExMjA1MzA4Mn0.HhMwA1pPYHWs2L7w4jF1Aj_TkimxWg0hlVVVFbvy6QI';

  if (window.supabase && window.supabase.createClient) {
    C.supabase = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY);
  }
})();
