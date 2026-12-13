import { useEffect, useState } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { getExcelUploadAccess, getExcelVerificationAccess } from "@/lib/api";

export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setLoading(false);
    });
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  return { session, user: (session?.user ?? null) as User | null, loading };
}

export function useRoles(userId: string | undefined) {
  const [roles, setRoles] = useState<string[]>([]);
  const [isExcelUploader, setIsExcelUploader] = useState(false);
  const [isExcelVerifier, setIsExcelVerifier] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!userId) {
      setRoles([]);
      setIsExcelUploader(false);
      setIsExcelVerifier(false);
      setLoaded(false);
      return;
    }
    let cancelled = false;
    Promise.all([
      supabase.from("user_roles").select("role").eq("user_id", userId),
      getExcelUploadAccess().catch(() => ({ enabled: false, owner_admin_id: null })),
      getExcelVerificationAccess().catch(() => ({ enabled: false, is_admin: false })),
    ]).then(([{ data }, uploadAccess, verificationAccess]) => {
      if (cancelled) return;
      setRoles((data ?? []).map((row) => String(row.role)));
      setIsExcelUploader(uploadAccess.enabled);
      setIsExcelVerifier(verificationAccess.enabled);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const isAdmin = roles.includes("admin");
  const isTeam = roles.includes("team");
  return {
    isAdmin,
    isTeam,
    isStaff: isAdmin || isTeam,
    isExcelUploader,
    isExcelVerifier,
    loaded,
  };
}

export function useIsAdmin(userId: string | undefined) {
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    if (!userId) {
      setIsAdmin(false);
      return;
    }
    let cancelled = false;
    supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId)
      .eq("role", "admin")
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setIsAdmin(Boolean(data));
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  return isAdmin;
}
