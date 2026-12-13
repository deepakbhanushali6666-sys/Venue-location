import type { NextFunction, Request, Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseUserClient } from "../lib/supabaseUserClient.js";

export interface AuthedRequest extends Request {
  // isStaff = admin or team member (team members get read-only admin access).
  user?: {
    id: string;
    email: string | null;
    isAdmin: boolean;
    isTeam: boolean;
    isStaff: boolean;
    isExcelUploader: boolean;
    excelUploadOwnerAdminId: string | null;
  };
  token?: string;
  // Client scoped to the caller's own JWT - Postgres RLS enforces authorization on every query.
  client?: SupabaseClient;
}

function extractToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  return header?.startsWith("Bearer ") ? header.slice(7) : undefined;
}

async function resolveUser(token: string) {
  const client = createSupabaseUserClient(token);
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) return null;

  const { data: roles } = await client
    .from("user_roles")
    .select("role")
    .eq("user_id", data.user.id);

  const roleNames = (roles ?? []).map((row) => String((row as { role: string }).role));
  const isAdmin = roleNames.includes("admin");
  const isTeam = roleNames.includes("team");
  const { data: uploadMembership } = await client
    .from("excel_upload_memberships")
    .select("owner_admin_id, active")
    .eq("uploader_id", data.user.id)
    .eq("active", true)
    .maybeSingle();

  return {
    client,
    user: {
      id: data.user.id,
      email: data.user.email ?? null,
      isAdmin,
      isTeam,
      isStaff: isAdmin || isTeam,
      isExcelUploader: Boolean(uploadMembership),
      excelUploadOwnerAdminId:
        uploadMembership && typeof uploadMembership.owner_admin_id === "string"
          ? uploadMembership.owner_admin_id
          : null,
    },
  };
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = extractToken(req);
  if (!token) {
    res.status(401).json({ error: "Missing bearer token" });
    return;
  }

  const resolved = await resolveUser(token);
  if (!resolved) {
    res.status(401).json({ error: "Invalid or expired session" });
    return;
  }

  req.token = token;
  req.client = resolved.client;
  req.user = resolved.user;
  next();
}

// Resolves the caller if a valid token is present, but never rejects the request.
export async function optionalAuth(req: AuthedRequest, _res: Response, next: NextFunction) {
  const token = extractToken(req);
  if (!token) {
    next();
    return;
  }

  const resolved = await resolveUser(token);
  if (resolved) {
    req.token = token;
    req.client = resolved.client;
    req.user = resolved.user;
  }
  next();
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user?.isAdmin) {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  next();
}

// Read-only admin surface: admins and team members.
export function requireStaff(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user?.isStaff) {
    res.status(403).json({ error: "Admin or team access required" });
    return;
  }
  next();
}

export function requireExcelUploadAccess(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user?.isAdmin && !req.user?.isExcelUploader) {
    res.status(403).json({ error: "Excel venue upload access required" });
    return;
  }
  next();
}
