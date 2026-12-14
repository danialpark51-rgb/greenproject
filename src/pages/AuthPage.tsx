import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import {
  supabase,
  supabaseUrl,
  supabaseAnonKey,
  supabaseProjectHost,
} from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import {
  Leaf,
  Mail,
  Lock,
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  Loader2,
  ExternalLink,
} from 'lucide-react';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const POST_AUTH_REDIRECT_KEY = 'gv_post_auth_redirect';

function sanitizeRedirect(raw: string | null): string {
  if (!raw) return '/';
  try {
    const decoded = decodeURIComponent(raw);
    if (decoded.startsWith('/') && !decoded.startsWith('//') && !decoded.startsWith('/login') && !decoded.startsWith('/signup') && !decoded.startsWith('/auth')) {
      return decoded;
    }
  } catch {
    // Ignore malformed URI encoding
  }
  return '/';
}

function buildCleanOAuthCallbackUrl(): string {
  // Keep redirectTo query-free so it matches exact or wildcard Supabase Redirect URLs
  return `${window.location.origin}/login`;
}

function deriveDisplayName(email: string): string {
  const local = email.split('@')[0] || 'Forester';
  const cleaned = local.replace(/[._-]+/g, ' ').trim();
  return cleaned || 'Forester';
}

const GoogleLogo: React.FC = () => (
  <svg
    className="w-5 h-5 shrink-0"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.3 0 6.08-1.09 8.105-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.225 1.18-3.24 0-5.98-2.19-6.96-5.14H1.03v3.14C3.045 21.18 7.205 24 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.04 14.03c-.25-.74-.39-1.54-.39-2.36 0-.82.14-1.62.39-2.36V6.17H1.03C.37 7.49 0 8.99 0 10.67c0 1.68.37 3.18 1.03 4.5l4.01-1.14Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.075 1.19 15.3 0 12 0 7.205 0 3.045 2.82 1.03 6.83l4.01 3.14c.98-2.95 3.72-5.22 6.96-5.22Z"
    />
  </svg>
);

export const AuthPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, loading: authLoading } = useAuth();

  const searchParams = new URLSearchParams(location.search);
  const hashParams = new URLSearchParams(
    location.hash.startsWith('#') ? location.hash.slice(1) : location.hash
  );

  const queryRedirect = searchParams.get('redirect');
  const destination = (() => {
    if (queryRedirect) return sanitizeRedirect(queryRedirect);
    try {
      return sanitizeRedirect(window.sessionStorage.getItem(POST_AUTH_REDIRECT_KEY));
    } catch {
      return '/';
    }
  })();

  const callbackErrorCode = searchParams.get('error') || hashParams.get('error');
  const callbackErrorDesc =
    searchParams.get('error_description') || hashParams.get('error_description');

  const hasAuthCallbackToken = Boolean(
    !callbackErrorCode &&
      !callbackErrorDesc &&
      (searchParams.get('code') ||
        hashParams.get('access_token') ||
        searchParams.get('token_hash'))
  );

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [emailLoading, setEmailLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [oauthFallbackUrl, setOauthFallbackUrl] = useState<string | null>(null);
  const [existingAccountDetected, setExistingAccountDetected] = useState(false);
  const [confirmationRequired, setConfirmationRequired] = useState(false);

  const redirectTimerRef = useRef<number | null>(null);
  const hasNavigatedRef = useRef(false);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current !== null) {
        window.clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  // Reset Google OAuth loading state if browser restores page via back button
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setGoogleLoading(false);
      }
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, []);

  // Parse OAuth or confirmation errors from URL search/hash
  useEffect(() => {
    if (!callbackErrorCode && !callbackErrorDesc) return;

    setGoogleLoading(false);
    const rawText = (callbackErrorDesc || callbackErrorCode || '').replace(/\+/g, ' ').trim();
    const lower = rawText.toLowerCase();

    if (
      callbackErrorCode === 'access_denied' ||
      lower.includes('access_denied') ||
      lower.includes('denied') ||
      lower.includes('cancel')
    ) {
      setErrorMessage(
        'Google sign-in was cancelled. Click "Continue with Google" to choose an account again, or create an account below.'
      );
    } else if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) {
      setErrorMessage(
        `Google Sign-In is not enabled in Supabase Authentication (${supabaseProjectHost}).`
      );
    } else if (lower.includes('redirect_uri_mismatch')) {
      setErrorMessage(
        `Google OAuth redirect URI mismatch: add https://${supabaseProjectHost}/auth/v1/callback to Google Cloud Console Authorized Redirect URIs.`
      );
    } else {
      setErrorMessage(rawText || 'Google authentication could not be completed. Please try again.');
    }
  }, [callbackErrorCode, callbackErrorDesc]);

  // Redirect authenticated users cleanly to the dashboard (including right after OAuth callback)
  useEffect(() => {
    if (authLoading || !user || hasNavigatedRef.current) return;

    hasNavigatedRef.current = true;
    try {
      window.sessionStorage.removeItem(POST_AUTH_REDIRECT_KEY);
    } catch {
      // ignore storage errors
    }

    // Scrub OAuth tokens/codes from URL before navigating to prevent loops or leaks
    if (window.location.hash || window.location.search.includes('code=')) {
      window.history.replaceState(null, '', window.location.pathname);
    }

    navigate(destination, { replace: true });
  }, [authLoading, user, navigate, destination]);

  const handleGoogleContinue = async () => {
    if (googleLoading || emailLoading) return;

    setGoogleLoading(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    setOauthFallbackUrl(null);
    setExistingAccountDetected(false);

    try {
      window.sessionStorage.setItem(POST_AUTH_REDIRECT_KEY, destination);
    } catch {
      // ignore storage errors
    }

    try {
      // Preflight check against Supabase Auth settings to catch disabled provider cleanly
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 5000);
      try {
        const settingsRes = await fetch(`${supabaseUrl}/auth/v1/settings`, {
          headers: { apikey: supabaseAnonKey },
          signal: controller.signal,
        });
        if (settingsRes.ok) {
          const settings = await settingsRes.json();
          if (settings?.external && settings.external.google === false) {
            setErrorMessage(
              `Google Sign-In is currently disabled on Supabase project ${supabaseProjectHost}. Enable Google under Authentication -> Providers -> Google in your Supabase Dashboard.`
            );
            setGoogleLoading(false);
            return;
          }
        }
      } finally {
        window.clearTimeout(timeoutId);
      }

      const isEmbedded = window.self !== window.top;
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: buildCleanOAuthCallbackUrl(),
          queryParams: {
            prompt: 'select_account',
          },
          skipBrowserRedirect: isEmbedded,
        },
      });

      if (error) {
        const lower = error.message.toLowerCase();
        if (lower.includes('cancel') || lower.includes('denied')) {
          setErrorMessage('Google sign-in was cancelled. Please try again.');
        } else if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) {
          setErrorMessage(
            `Google Sign-In is not enabled in Supabase Authentication (${supabaseProjectHost}).`
          );
        } else {
          setErrorMessage(error.message);
        }
        setGoogleLoading(false);
        return;
      }

      if (isEmbedded && data?.url) {
        // Google forbids rendering accounts.google.com inside an iframe (403 / X-Frame-Options).
        // Break out to top window when allowed; otherwise offer a direct full-tab link.
        let escapedToTop = false;
        try {
          window.top!.location.assign(data.url);
          escapedToTop = true;
        } catch {
          escapedToTop = false;
        }

        if (!escapedToTop) {
          setOauthFallbackUrl(data.url);
          setErrorMessage(
            'Google Sign-In cannot open inside an embedded preview frame. Use the button below to select your Google account in a full browser tab.'
          );
          setGoogleLoading(false);
        }
      }
    } catch (err: any) {
      setErrorMessage(
        err?.message || 'Unable to start Google Sign-In. Please check your connection and try again.'
      );
      setGoogleLoading(false);
    }
  };

  const validateCredentials = (): { cleanEmail: string } | null => {
    const cleanEmail = email.trim();
    if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
      setErrorMessage('Please enter a valid email address.');
      return null;
    }
    if (!password || password.length < 6) {
      setErrorMessage('Password must be at least 6 characters long.');
      return null;
    }
    return { cleanEmail };
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (emailLoading || googleLoading) return;

    setErrorMessage(null);
    setSuccessMessage(null);
    setOauthFallbackUrl(null);
    setExistingAccountDetected(false);
    setConfirmationRequired(false);

    const validated = validateCredentials();
    if (!validated) return;

    const { cleanEmail } = validated;
    setEmailLoading(true);

    try {
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          emailRedirectTo: buildCleanOAuthCallbackUrl(),
          data: {
            full_name: deriveDisplayName(cleanEmail),
          },
        },
      });

      if (error) {
        const lower = error.message.toLowerCase();
        if (
          lower.includes('already registered') ||
          lower.includes('already exists') ||
          lower.includes('duplicate')
        ) {
          setExistingAccountDetected(true);
          setErrorMessage(
            'An account with this email address already exists. Sign in with these credentials or continue with Google.'
          );
        } else if (lower.includes('password')) {
          setErrorMessage(`Password requirement not met: ${error.message}`);
        } else if (lower.includes('rate limit') || lower.includes('too many requests')) {
          setErrorMessage('Too many signup attempts. Please wait a moment and try again.');
        } else {
          setErrorMessage(error.message);
        }
        return;
      }

      // Supabase returns empty identities array for duplicate emails when confirmation is enabled
      if (
        data.user &&
        Array.isArray(data.user.identities) &&
        data.user.identities.length === 0
      ) {
        setExistingAccountDetected(true);
        setErrorMessage(
          'An account with this email address already exists. Sign in with these credentials or continue with Google.'
        );
        return;
      }

      if (data.session && data.user) {
        setSuccessMessage('Account created! Entering Greenverse...');
        redirectTimerRef.current = window.setTimeout(() => {
          navigate(destination, { replace: true });
        }, 300);
        return;
      }

      if (data.user && !data.session) {
        setConfirmationRequired(true);
        setSuccessMessage(
          `Account created for ${cleanEmail}. Please confirm the verification email sent to your inbox to enter Greenverse.`
        );
        return;
      }

      setErrorMessage('Registration could not be completed. Please try again.');
    } catch (err: any) {
      setErrorMessage(
        err?.message || 'Unable to create your account right now. Please try again.'
      );
    } finally {
      setEmailLoading(false);
    }
  };

  const handleSignInExisting = async () => {
    if (emailLoading || googleLoading) return;

    const validated = validateCredentials();
    if (!validated) return;

    setEmailLoading(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: validated.cleanEmail,
        password,
      });

      if (error) {
        const lower = error.message.toLowerCase();
        if (lower.includes('invalid login credentials')) {
          setErrorMessage(
            'The password entered does not match this existing account. Try again or continue with Google.'
          );
        } else if (lower.includes('email not confirmed')) {
          setConfirmationRequired(true);
          setErrorMessage(
            'Your email address has not been confirmed yet. Check your inbox or resend the verification link below.'
          );
        } else {
          setErrorMessage(error.message);
        }
        return;
      }

      if (data.session && data.user) {
        setExistingAccountDetected(false);
        setSuccessMessage('Signed in! Redirecting to dashboard...');
        redirectTimerRef.current = window.setTimeout(() => {
          navigate(destination, { replace: true });
        }, 300);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to sign in. Please try again.');
    } finally {
      setEmailLoading(false);
    }
  };

  const handleResendConfirmation = async () => {
    if (resendLoading) return;
    const cleanEmail = email.trim();
    if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
      setErrorMessage('Enter a valid email address before resending confirmation.');
      return;
    }

    setResendLoading(true);
    setErrorMessage(null);
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: cleanEmail,
        options: {
          emailRedirectTo: buildCleanOAuthCallbackUrl(),
        },
      });
      if (error) {
        setErrorMessage(error.message);
      } else {
        setSuccessMessage(`A fresh confirmation link was sent to ${cleanEmail}.`);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to resend confirmation email.');
    } finally {
      setResendLoading(false);
    }
  };

  const isCompletingOAuth = hasAuthCallbackToken && !user && !errorMessage;

  return (
    <div className="min-h-[100dvh] bg-[#f7f9f6] flex flex-col justify-center px-4 py-8 sm:px-6 lg:px-8 relative overflow-hidden">
      {/* Subtle organic ambiance matching Greenverse palette */}
      <div className="absolute top-0 right-1/4 w-96 h-96 bg-forest-200/40 rounded-full blur-3xl pointer-events-none -z-10" />
      <div className="absolute bottom-0 left-1/4 w-96 h-96 bg-lime-100/60 rounded-full blur-3xl pointer-events-none -z-10" />

      <div className="w-full max-w-md mx-auto">
        {/* Brand Header */}
        <div className="text-center mb-7">
          <Link to="/" className="inline-flex items-center gap-2.5 group">
            <div className="w-10 h-10 rounded-xl bg-forest-rich border border-forest-moss flex items-center justify-center shadow-soft group-hover:scale-105 transition-transform">
              <Leaf className="w-5 h-5 text-lime-400" />
            </div>
            <span className="font-extrabold text-2xl tracking-tight text-slate-900">
              GREENVERSE
            </span>
          </Link>
          <p className="mt-2 text-xs text-slate-500 font-medium">
            Planetary Tree Intelligence &amp; Verified Impact
          </p>
        </div>

        {/* Single-Elevation Auth Card */}
        <div className="bg-white p-6 sm:p-8 rounded-2xl border border-sage-200 shadow-soft-lg">
          {isCompletingOAuth ? (
            <div className="py-10 text-center space-y-3">
              <Loader2 className="w-7 h-7 animate-spin text-forest-700 mx-auto" />
              <h1 className="text-base font-bold text-slate-900">Completing Google Sign-In</h1>
              <p className="text-xs text-slate-500">
                Verifying your account and redirecting to Greenverse...
              </p>
            </div>
          ) : (
            <>
              <div className="mb-6">
                <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                  Join or enter Greenverse
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  Continue instantly with Google or create an account with email.
                </p>
              </div>

              {/* Feedback Banners */}
              {errorMessage && (
                <div
                  role="alert"
                  className="mb-5 p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-xs text-rose-900"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="flex-1 space-y-2 leading-relaxed">
                    <p className="font-medium">{errorMessage}</p>
                    {oauthFallbackUrl && (
                      <a
                        href={oauthFallbackUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 font-semibold text-forest-800 hover:text-forest-950 underline"
                      >
                        <span>Open Google Account Picker in Full Tab</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                    {existingAccountDetected && (
                      <button
                        type="button"
                        disabled={emailLoading}
                        onClick={handleSignInExisting}
                        className="inline-flex items-center gap-1.5 font-semibold text-forest-800 hover:text-forest-950 underline disabled:opacity-50"
                      >
                        {emailLoading ? 'Signing in...' : 'Sign in to this existing account →'}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {successMessage && !confirmationRequired && (
                <div
                  role="status"
                  className="mb-5 p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-2.5 text-xs text-emerald-900"
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <p className="font-medium leading-relaxed">{successMessage}</p>
                </div>
              )}

              {confirmationRequired ? (
                <div className="py-4 text-center space-y-4">
                  <div className="w-12 h-12 rounded-full bg-forest-50 border border-forest-200 text-forest-800 flex items-center justify-center mx-auto">
                    <Mail className="w-5 h-5" />
                  </div>
                  <div className="space-y-1.5">
                    <h2 className="text-base font-bold text-slate-900">Confirm your email address</h2>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      We sent a verification link to{' '}
                      <strong className="text-slate-900 font-semibold">{email.trim()}</strong>. Click
                      the link in your inbox to complete login and open your dashboard.
                    </p>
                  </div>
                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      onClick={handleSignInExisting}
                      disabled={emailLoading}
                      className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-forest-rich text-white text-sm font-semibold hover:bg-forest-moss transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                    >
                      {emailLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>I've Confirmed — Enter Dashboard</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleResendConfirmation}
                      disabled={resendLoading}
                      className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-sage-200 text-slate-700 text-xs font-semibold hover:bg-sage-50 transition-colors disabled:opacity-60"
                    >
                      {resendLoading ? 'Sending...' : 'Resend Confirmation Email'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmationRequired(false);
                        setErrorMessage(null);
                        setSuccessMessage(null);
                      }}
                      className="text-xs text-slate-500 hover:text-slate-800 pt-1"
                    >
                      Use another email or Google
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-6">
                  {/* Option 2 (Prominent): Continue with Google */}
                  <button
                    type="button"
                    onClick={handleGoogleContinue}
                    disabled={googleLoading || emailLoading}
                    className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-white border border-slate-300 hover:border-slate-400 hover:bg-slate-50 active:scale-[0.99] text-slate-800 text-sm font-semibold shadow-soft-sm transition-all flex items-center justify-center gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest-600 focus-visible:ring-offset-2 disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    {googleLoading ? (
                      <Loader2 className="w-5 h-5 animate-spin text-slate-600" />
                    ) : (
                      <GoogleLogo />
                    )}
                    <span>{googleLoading ? 'Opening Google...' : 'Continue with Google'}</span>
                  </button>

                  {/* Hairline Divider */}
                  <div className="relative flex items-center" aria-hidden="true">
                    <div className="flex-grow border-t border-slate-200" />
                    <span className="px-3 text-xs font-medium text-slate-400 bg-white">
                      or create your account
                    </span>
                    <div className="flex-grow border-t border-slate-200" />
                  </div>

                  {/* Option 1: Create Your Account (Email + Password) */}
                  <form onSubmit={handleCreateAccount} className="space-y-4" noValidate>
                    <div>
                      <label
                        htmlFor="auth-email"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Email Address
                      </label>
                      <div className="relative">
                        <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                        <input
                          id="auth-email"
                          type="email"
                          inputMode="email"
                          autoComplete="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="you@example.com"
                          className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 text-base sm:text-sm bg-white border border-sage-200 rounded-xl placeholder-slate-400 text-slate-900 focus:outline-none focus:ring-2 focus:ring-forest-600 focus:border-forest-600 transition-all"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="auth-password"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Password
                      </label>
                      <div className="relative">
                        <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                        <input
                          id="auth-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          required
                          minLength={6}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="At least 6 characters"
                          className="w-full min-h-[44px] pl-10 pr-11 py-2.5 text-base sm:text-sm bg-white border border-sage-200 rounded-xl placeholder-slate-400 text-slate-900 focus:outline-none focus:ring-2 focus:ring-forest-600 focus:border-forest-600 transition-all"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 focus:outline-none"
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                        >
                          {showPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={emailLoading || googleLoading}
                      className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-forest-rich hover:bg-forest-moss active:scale-[0.99] text-white text-sm font-semibold shadow-soft transition-all flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest-600 focus-visible:ring-offset-2 disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      {emailLoading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Creating Account...</span>
                        </>
                      ) : (
                        <>
                          <span>Create Account</span>
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </button>
                  </form>
                </div>
              )}
            </>
          )}
        </div>

        {/* Quiet return link */}
        <div className="text-center mt-6">
          <Link
            to="/"
            className="text-xs text-slate-500 hover:text-forest-800 font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            ← Return to Greenverse
          </Link>
        </div>
      </div>
    </div>
  );
};
