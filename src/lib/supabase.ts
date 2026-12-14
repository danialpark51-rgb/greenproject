import { createClient } from '@supabase/supabase-js';

// Read environment variables (Vite standard)
const rawEnvUrl = typeof import.meta.env.VITE_SUPABASE_URL === 'string'
  ? import.meta.env.VITE_SUPABASE_URL.trim().replace(/\/+$/, '')
  : '';
const rawEnvAnonKey = typeof import.meta.env.VITE_SUPABASE_ANON_KEY === 'string'
  ? import.meta.env.VITE_SUPABASE_ANON_KEY.trim()
  : typeof import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY === 'string'
    ? import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY.trim()
    : '';

// Production project fallback when AI Studio environment variables are not configured
const DEFAULT_SUPABASE_URL = 'https://unpxmqtwtmrgmbzcwrzt.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_4w6qlLrjmIl_QapKi3hBTA_FP10S5nX';

const isValidEnvUrl = Boolean(
  rawEnvUrl &&
  /^https:\/\/[a-z0-9.-]+/i.test(rawEnvUrl) &&
  !rawEnvUrl.includes('placeholder') &&
  !rawEnvUrl.includes('your-project')
);

const isServiceRoleJwt = (key: string): boolean => {
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(base64));
    return payload?.role === 'service_role';
  } catch {
    return false;
  }
};

const isValidEnvAnonKey = Boolean(
  rawEnvAnonKey &&
  !rawEnvAnonKey.includes('placeholder') &&
  rawEnvAnonKey !== 'your-anon-key' &&
  rawEnvAnonKey !== 'your-publishable-anon-key' &&
  !rawEnvAnonKey.startsWith('sb_secret_') &&
  !isServiceRoleJwt(rawEnvAnonKey)
);

if (rawEnvAnonKey && (rawEnvAnonKey.startsWith('sb_secret_') || isServiceRoleJwt(rawEnvAnonKey))) {
  console.error(
    '[Greenverse Supabase] Refusing to initialize client with a secret/service_role key. Configure VITE_SUPABASE_ANON_KEY with the public anon or publishable key only.'
  );
}

const resolvedUrl = isValidEnvUrl ? rawEnvUrl : DEFAULT_SUPABASE_URL;
const resolvedAnonKey = isValidEnvAnonKey ? rawEnvAnonKey : DEFAULT_SUPABASE_ANON_KEY;

export const supabaseConfigSource: 'env' | 'fallback' =
  isValidEnvUrl && isValidEnvAnonKey ? 'env' : 'fallback';

export const supabaseUrl = resolvedUrl;
export const supabaseAnonKey = resolvedAnonKey;

export const supabaseProjectHost = (() => {
  try {
    return new URL(resolvedUrl).host;
  } catch {
    return resolvedUrl;
  }
})();

/**
 * Checks whether valid Supabase configuration is present.
 */
export const isSupabaseConfigured = Boolean(
  resolvedUrl &&
  resolvedAnonKey &&
  !resolvedUrl.includes('placeholder') &&
  !resolvedAnonKey.includes('placeholder')
);

if (import.meta.env.DEV && supabaseConfigSource === 'fallback') {
  console.info(
    `[Greenverse Supabase] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY not set in environment; connected to default project (${supabaseProjectHost}).`
  );
}

/**
 * Centralized Supabase client for Greenverse.
 * Uses publishable/anon key only. Service role / secret keys are never used on the frontend.
 */
export const supabase = createClient(
  resolvedUrl,
  resolvedAnonKey,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'implicit',
      storageKey: 'greenverse-auth-token',
    },
  }
);
