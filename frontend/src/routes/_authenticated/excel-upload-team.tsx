import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { useRoles } from "@/hooks/useAuth";
import {
  getExcelUploadActivity,
  getExcelUploadMembers,
  grantExcelUploadMember,
  previewExcelUploadMember,
  setExcelUploadMemberActive,
  type ExcelUploadActivityStats,
  type ExcelUploadMemberPreview,
  type ExcelUploadMembership,
  type ExcelVenueImportActivity,
} from "@/lib/api";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/excel-upload-team")({
  head: () => ({
    meta: [
      { title: "Excel Upload Team | VENUES LOCATION" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ExcelUploadTeamPage,
});

function ExcelUploadTeamPage() {
  const [userId, setUserId] = useState<string>();
  const { isAdmin, loaded: rolesLoaded } = useRoles(userId);
  const [members, setMembers] = useState<ExcelUploadMembership[]>([]);
  const [stats, setStats] = useState<ExcelUploadActivityStats | null>(null);
  const [imports, setImports] = useState<ExcelVenueImportActivity[]>([]);
  const [totalImports, setTotalImports] = useState(0);
  const [page, setPage] = useState(0);
  const [email, setEmail] = useState("");
  const [preview, setPreview] = useState<ExcelUploadMemberPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (targetPage: number) => {
    setLoading(true);
    try {
      const [memberResponse, activityResponse] = await Promise.all([
        getExcelUploadMembers(),
        getExcelUploadActivity(targetPage),
      ]);
      setMembers(memberResponse.members);
      setStats(activityResponse.stats);
      setImports(activityResponse.imports);
      setTotalImports(activityResponse.total);
      setError("");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load upload team");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id));
  }, []);

  useEffect(() => {
    if (isAdmin) void load(page);
    else setLoading(false);
  }, [isAdmin, page, load]);

  const activeMembers = members.filter((member) => member.active).length;
  const chartMembers = useMemo(
    () =>
      (stats?.by_member ?? []).map((member) => ({
        ...member,
        label: member.full_name || member.email || "Team member",
      })),
    [stats],
  );
  const canGoBack = page > 0;
  const canGoForward = (page + 1) * 50 < totalImports;

  const findMember = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setPreview(null);
    try {
      const result = await previewExcelUploadMember(email.trim());
      setPreview(result);
    } catch (previewError) {
      toast.error(previewError instanceof Error ? previewError.message : "Could not find account");
    } finally {
      setSaving(false);
    }
  };

  const addMember = async () => {
    if (!preview?.can_grant || preview.active || saving) return;
    setSaving(true);
    try {
      await grantExcelUploadMember(preview.member.id);
      toast.success(
        `Excel upload access granted to ${preview.member.full_name || preview.member.email}`,
      );
      setPreview(null);
      setEmail("");
      await load(0);
      setPage(0);
    } catch (grantError) {
      toast.error(
        grantError instanceof Error ? grantError.message : "Could not grant upload access",
      );
    } finally {
      setSaving(false);
    }
  };

  const changeMemberAccess = async (member: ExcelUploadMembership) => {
    if (!member.profile || saving) return;
    const active = !member.active;
    setSaving(true);
    try {
      await setExcelUploadMemberActive(member.uploader_id, active);
      toast.success(
        active
          ? `Upload access restored for ${member.profile.full_name || member.profile.email}`
          : `Upload access revoked for ${member.profile.full_name || member.profile.email}`,
      );
      await load(page);
    } catch (updateError) {
      toast.error(updateError instanceof Error ? updateError.message : "Could not update access");
    } finally {
      setSaving(false);
    }
  };

  if (!rolesLoaded) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-16 text-center text-muted-foreground">
        Loading upload team…
      </main>
    );
  }
  if (!isAdmin) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-navy">Admin access required</h1>
        <Link to="/dashboard" className="mt-4 inline-block font-bold text-navy underline">
          Return to dashboard
        </Link>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-sand px-4 py-10">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link to="/admin" className="text-sm font-bold text-navy underline">
              Admin Panel
            </Link>
            <h1 className="mt-2 font-display text-3xl font-extrabold text-navy">
              Excel Upload Team
            </h1>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
              Give existing accounts access only to Excel venue uploads. Imported properties stay
              under your admin account; the activity log records which team member uploaded each
              property.
            </p>
          </div>
          <Link
            to="/bulk-upload"
            className="rounded-md bg-gold px-4 py-2 text-sm font-bold text-gold-foreground"
          >
            Open Excel Venue Upload
          </Link>
        </header>

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/30 bg-card p-4 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        <section className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-card p-5 shadow-panel">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">
              Active uploaders
            </p>
            <p className="mt-2 font-display text-3xl font-extrabold text-navy">{activeMembers}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-5 shadow-panel">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">
              All-time Excel imports
            </p>
            <p className="mt-2 font-display text-3xl font-extrabold text-navy">
              {stats?.total_uploads ?? 0}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-5 shadow-panel">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">
              Import history records
            </p>
            <p className="mt-2 font-display text-3xl font-extrabold text-navy">{totalImports}</p>
          </div>
        </section>

        <section className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-border bg-card p-6 shadow-panel">
            <h2 className="font-display text-xl font-bold text-navy">Uploads by team member</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              All Excel-imported properties assigned to your admin account.
            </p>
            <div className="mt-4 h-72">
              {chartMembers.length ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartMembers} margin={{ top: 8, right: 12, bottom: 8, left: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} interval={0} />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Bar
                      dataKey="uploads"
                      name="Properties uploaded"
                      fill="#c59b45"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  Upload activity will appear here.
                </div>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-border bg-card p-6 shadow-panel">
            <h2 className="font-display text-xl font-bold text-navy">Daily upload activity</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Properties imported per day over the last 30 days.
            </p>
            <div className="mt-4 h-72">
              {stats?.by_day.length ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.by_day} margin={{ top: 8, right: 12, bottom: 8, left: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} minTickGap={20} />
                    <YAxis allowDecimals={false} />
                    <Tooltip />
                    <Bar
                      dataKey="uploads"
                      name="Properties uploaded"
                      fill="#233b58"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  No uploads in this period.
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="grid gap-6 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
          <div className="rounded-xl border border-border bg-card p-6 shadow-panel">
            <h2 className="font-display text-xl font-bold text-navy">Add a team member</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              The person must already have an account. They will receive upload-only access, not
              access to the admin panel.
            </p>
            <form
              onSubmit={(event) => void findMember(event)}
              className="mt-4 flex flex-col gap-3 sm:flex-row"
            >
              <input
                type="email"
                required
                maxLength={254}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setPreview(null);
                }}
                placeholder="team.member@example.com"
                aria-label="Team member account email"
                className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-gold"
              />
              <button
                type="submit"
                disabled={saving}
                className="rounded-md border border-border px-4 py-2 text-sm font-bold text-navy disabled:opacity-50"
              >
                Preview account
              </button>
            </form>
            {preview && (
              <div className="mt-4 rounded-lg border border-border bg-background p-4">
                <h3 className="font-bold text-navy">Account preview</h3>
                <p className="mt-2 text-sm">{preview.member.full_name || "Name not provided"}</p>
                <p className="break-all text-sm text-muted-foreground">{preview.member.email}</p>
                <p className="text-sm text-muted-foreground">
                  {preview.member.mobile || "Phone not provided"}
                </p>
                {preview.is_admin ? (
                  <p className="mt-3 text-sm text-destructive">
                    Admin accounts cannot be added as upload-only members.
                  </p>
                ) : preview.is_team ? (
                  <p className="mt-3 text-sm text-destructive">
                    This account already has the broader Team role. Remove it before granting
                    upload-only access.
                  </p>
                ) : preview.linked_elsewhere ? (
                  <p className="mt-3 text-sm text-destructive">
                    This account is already assigned to another admin.
                  </p>
                ) : preview.active ? (
                  <p className="mt-3 text-sm text-muted-foreground">
                    This member already has active upload access.
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={() => void addMember()}
                    disabled={!preview.can_grant || saving}
                    className="mt-4 rounded-md bg-gold px-4 py-2 text-sm font-extrabold text-gold-foreground disabled:opacity-50"
                  >
                    {saving ? "Saving…" : "Confirm upload access"}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border bg-card p-6 shadow-panel">
            <h2 className="font-display text-xl font-bold text-navy">Upload team access</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Revoking access takes effect immediately on the next server request. Previously
              uploaded properties and history stay with your account.
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[36rem] text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="py-2">Member</th>
                    <th>Phone</th>
                    <th>Status</th>
                    <th className="text-right">Access</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((member) => (
                    <tr key={member.uploader_id} className="border-t border-border">
                      <td className="py-3">
                        <div className="font-semibold text-navy">
                          {member.profile?.full_name || "Name not provided"}
                        </div>
                        <div className="break-all text-xs text-muted-foreground">
                          {member.profile?.email || "Account unavailable"}
                        </div>
                      </td>
                      <td>{member.profile?.mobile || "—"}</td>
                      <td>{member.active ? "Active" : "Revoked"}</td>
                      <td className="text-right">
                        <button
                          type="button"
                          disabled={saving || !member.profile}
                          onClick={() => void changeMemberAccess(member)}
                          className="rounded-md border border-border px-3 py-1.5 text-xs font-bold text-navy disabled:opacity-50"
                        >
                          {member.active ? "Revoke" : "Restore"}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!loading && members.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-muted-foreground">
                        No team members have been added.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-border bg-card p-6 shadow-panel">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-bold text-navy">
                Imported property history
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Each row identifies the team member who imported the property.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!canGoBack || loading}
                onClick={() => setPage((current) => Math.max(0, current - 1))}
                className="rounded-md border border-border px-3 py-2 text-sm font-bold disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={!canGoForward || loading}
                onClick={() => setPage((current) => current + 1)}
                className="rounded-md border border-border px-3 py-2 text-sm font-bold disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[42rem] text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="py-2">Property</th>
                  <th>Location</th>
                  <th>Uploaded by</th>
                  <th>Uploaded on</th>
                </tr>
              </thead>
              <tbody>
                {imports.map((item) => (
                  <tr key={item.id} className="border-t border-border">
                    <td className="py-3">
                      <span className="font-bold text-navy">
                        {item.venue?.property_code || "—"}
                      </span>
                      <span className="ml-2">{item.venue?.name || "Property unavailable"}</span>
                    </td>
                    <td>
                      {[item.venue?.city, item.venue?.state].filter(Boolean).join(", ") || "—"}
                    </td>
                    <td>
                      <div>{item.uploader?.full_name || "Name unavailable"}</div>
                      <div className="text-xs text-muted-foreground">
                        {item.uploader?.email || ""}
                      </div>
                    </td>
                    <td className="whitespace-nowrap">
                      {new Date(item.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
                {!loading && imports.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-muted-foreground">
                      No Excel imports recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <p className="mt-3 text-xs text-muted-foreground">
              Page {page + 1} of {Math.max(1, Math.ceil(totalImports / 50))}
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
