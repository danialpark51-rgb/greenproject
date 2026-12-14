import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { User, Session, AuthChangeEvent } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from '../lib/supabase';

export interface UserProfile {
  id?: string;
  full_name?: string;
  email?: string;
  avatar_url?: string;
  role?: string;
  organization?: string;
  updated_at?: string;
}

interface AuthContextType {
  user: User | null;
  session: Session | null;
  profile: UserProfile | null;
  loading: boolean;
  signOut: () => Promise<void>;
  updateProfile: (updates: Partial<UserProfile>) => Promise<{ data?: any; error?: any }>;
  refreshProfile: () => Promise<void>;
  isConfigured: boolean;
  isRecovery: boolean;
  clearRecovery: () => void;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  profile: null,
  loading: true,
  signOut: async () => {},
  updateProfile: async () => ({ error: 'Not implemented' }),
  refreshProfile: async () => {},
  isConfigured: false,
  isRecovery: false,
  clearRecovery: () => {},
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [isRecovery, setIsRecovery] = useState<boolean>(false);

  const isMountedRef = useRef<boolean>(true);
  const hydratedUserIdRef = useRef<string | null>(null);

  const loadProfile = useCallback(async (userId: string, userEmail?: string, userMetadata?: any) => {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();

      if (!isMountedRef.current) return;

      if (!error && data) {
        setProfile({
          ...(data as UserProfile),
          email: (data as UserProfile).email || userEmail,
        });
        return;
      }

      const fallbackName =
        userMetadata?.full_name ||
        userMetadata?.name ||
        userEmail?.split('@')[0] ||
        'Forester';

      const initialProfile: UserProfile = {
        id: userId,
        full_name: fallbackName,
        email: userEmail,
        avatar_url: userMetadata?.avatar_url || userMetadata?.picture || '',
        organization: userMetadata?.organization || '',
        role: 'Citizen Forester',
      };

      const insertPayload = {
        id: userId,
        full_name: initialProfile.full_name,
        avatar_url: initialProfile.avatar_url,
        organization: initialProfile.organization,
      };

      const { data: inserted, error: insertError } = await supabase
        .from('profiles')
        .insert([insertPayload])
        .select()
        .maybeSingle();

      if (!isMountedRef.current) return;

      if (!insertError && inserted) {
        setProfile({
          ...(inserted as UserProfile),
          email: (inserted as UserProfile).email || userEmail,
        });
        return;
      }

      // If insert hit unique conflict (trigger created row concurrently), re-fetch the row
      if (insertError?.code === '23505') {
        const { data: refetched } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', userId)
          .maybeSingle();

        if (!isMountedRef.current) return;
        if (refetched) {
          setProfile({
            ...(refetched as UserProfile),
            email: (refetched as UserProfile).email || userEmail,
          });
          return;
        }
      }

      setProfile(initialProfile);
    } catch {
      if (!isMountedRef.current) return;
      setProfile({
        id: userId,
        full_name: userMetadata?.full_name || userMetadata?.name || userEmail?.split('@')[0] || 'Forester',
        email: userEmail,
        role: 'Citizen Forester',
      });
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (user?.id) {
      await loadProfile(user.id, user.email, user.user_metadata);
    }
  }, [user, loadProfile]);

  const updateProfile = useCallback(async (updates: Partial<UserProfile>) => {
    if (!user) {
      return { error: new Error('User is not authenticated') };
    }

    try {
      const safePayload: { full_name?: string; avatar_url?: string; organization?: string } = {};
      if (updates.full_name !== undefined) safePayload.full_name = updates.full_name;
      if (updates.avatar_url !== undefined) safePayload.avatar_url = updates.avatar_url;
      if (updates.organization !== undefined) safePayload.organization = updates.organization;

      const { data, error } = await supabase
        .from('profiles')
        .update(safePayload)
        .eq('id', user.id)
        .select()
        .maybeSingle();

      if (!error && isMountedRef.current) {
        if (data) {
          setProfile({
            ...(data as UserProfile),
            email: (data as UserProfile).email || user.email,
          });
        } else {
          setProfile((prev) => ({ ...prev, ...safePayload }));
        }
      }

      return { data, error };
    } catch (err: any) {
      return { error: err };
    }
  }, [user]);

  useEffect(() => {
    isMountedRef.current = true;

    const initializeAuth = async () => {
      try {
        const { data: { session: initialSession }, error } = await supabase.auth.getSession();

        if (!isMountedRef.current) return;

        if (error) {
          console.warn('[Greenverse Auth] Session retrieval notice:', error.message);
          // Clear corrupted local refresh token cleanly
          await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
          if (!isMountedRef.current) return;
          setSession(null);
          setUser(null);
          setProfile(null);
          hydratedUserIdRef.current = null;
          return;
        }

        setSession(initialSession);
        const currentUser = initialSession?.user ?? null;
        setUser(currentUser);

        if (currentUser) {
          hydratedUserIdRef.current = currentUser.id;
          await loadProfile(currentUser.id, currentUser.email, currentUser.user_metadata);
        } else {
          hydratedUserIdRef.current = null;
          setProfile(null);
        }
      } catch (err: any) {
        if (import.meta.env.DEV) {
          console.warn('[Greenverse Auth] Session hydration notice:', err?.message || err);
        }
      } finally {
        if (isMountedRef.current) {
          setLoading(false);
        }
      }
    };

    initializeAuth();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event: AuthChangeEvent, currentSession: Session | null) => {
      if (!isMountedRef.current) return;

      if (event === 'PASSWORD_RECOVERY') {
        setIsRecovery(true);
      } else if (event === 'SIGNED_OUT') {
        setIsRecovery(false);
        hydratedUserIdRef.current = null;
      }

      setSession(currentSession);
      const authUser = currentSession?.user ?? null;
      setUser(authUser);

      if (authUser) {
        // Avoid duplicate profile fetch when initializeAuth already hydrated the same user
        const shouldFetchProfile =
          hydratedUserIdRef.current !== authUser.id ||
          event === 'USER_UPDATED';

        if (shouldFetchProfile) {
          hydratedUserIdRef.current = authUser.id;
          await loadProfile(authUser.id, authUser.email, authUser.user_metadata);
        }
      } else {
        hydratedUserIdRef.current = null;
        setProfile(null);
      }

      if (isMountedRef.current) {
        setLoading(false);
      }
    });

    return () => {
      isMountedRef.current = false;
      subscription.unsubscribe();
    };
  }, [loadProfile]);

  const signOut = useCallback(async () => {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.error('[Greenverse Auth] Error during sign out:', err);
    } finally {
      if (isMountedRef.current) {
        hydratedUserIdRef.current = null;
        setIsRecovery(false);
        setUser(null);
        setSession(null);
        setProfile(null);
      }
    }
  }, []);

  const clearRecovery = useCallback(() => {
    setIsRecovery(false);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        profile,
        loading,
        signOut,
        updateProfile,
        refreshProfile,
        isConfigured: isSupabaseConfigured,
        isRecovery,
        clearRecovery,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
