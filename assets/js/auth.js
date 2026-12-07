/* =========================================================
   auth.js — session, profile and role helpers
   ========================================================= */
(function () {
  const C = window.CHO2;
  const sb = () => C.supabase;

  const auth = {
    user: null,
    profile: null,

    isAdmin() {
      return !!auth.profile && auth.profile.role === 'admin';
    },

    name() {
      return (auth.profile && auth.profile.full_name) || (auth.user && auth.user.email) || 'Staff';
    },

    async init() {
      if (!sb()) return { error: 'Supabase client did not load.' };

      const { data } = await sb().auth.getSession();
      auth.user = (data.session && data.session.user) || null;
      if (auth.user) await auth.loadProfile();

      // Do not await other Supabase calls directly inside this callback
      // (it holds the auth lock); defer to a microtask instead.
      sb().auth.onAuthStateChange((event, session) => {
        auth.user = (session && session.user) || null;
        if (!auth.user) auth.profile = null;
        setTimeout(async () => {
          if (auth.user) await auth.loadProfile();
          if (C.onAuthChange) C.onAuthChange(!!auth.user, event);
        }, 0);
      });

      return { ok: true };
    },

    async loadProfile() {
      if (!auth.user) { auth.profile = null; return; }
      const { data, error } = await sb()
        .from('profiles')
        .select('id, full_name, role')
        .eq('id', auth.user.id)
        .single();
      auth.profile = error
        ? { id: auth.user.id, full_name: auth.user.email, role: 'admin' }
        : data;
    },

    async signIn(email, password) {
      if (!sb()) return { error: 'Supabase client did not load.' };
      const { data, error } = await sb().auth.signInWithPassword({ email, password });
      if (error) return { error: error.message };
      auth.user = data.user;
      await auth.loadProfile();
      return { ok: true };
    },

    async signOut() {
      if (sb()) await sb().auth.signOut();
    },

    async resetPassword(email) {
      if (!sb()) return { error: 'Supabase client did not load.' };
      const address = String(email || '').trim();
      if (!address) return { error: 'Enter your email address first.' };
      const redirectTo = location.origin && location.origin !== 'null'
        ? location.origin + location.pathname
        : undefined;
      const { error } = await sb().auth.resetPasswordForEmail(address, { redirectTo });
      if (error) return { error: error.message };
      return { ok: true };
    },

    async updatePassword(password) {
      if (!sb()) return { error: 'Supabase client did not load.' };
      if (!password || password.length < 6) return { error: 'Password must be at least 6 characters.' };
      const { error } = await sb().auth.updateUser({ password });
      if (error) return { error: error.message };
      return { ok: true };
    },

    async updateProfile(fullName) {
      if (!sb() || !auth.user) return { error: 'Not signed in.' };
      const name = String(fullName || '').trim();
      if (!name) return { error: 'Name is required.' };
      const { data, error } = await sb()
        .from('profiles')
        .update({ full_name: name })
        .eq('id', auth.user.id)
        .select('id, full_name, role')
        .single();
      if (error) return { error: error.message };
      auth.profile = data;
      return { ok: true };
    }
  };

  C.auth = auth;
})();
