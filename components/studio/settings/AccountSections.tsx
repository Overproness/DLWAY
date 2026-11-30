"use client";

// The account half of Settings: who is signed in, how they sign in, what their plan allows, and
// which outside accounts are linked. Each export is one section of SettingsView's left-hand list.

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowUpRight,
  Boxes,
  Chrome,
  Github,
  HardDrive,
  KeyRound,
  Loader2,
  LogOut,
  Shield,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAccountStore } from "@/lib/account-store";
import { signInWithGoogle } from "@/lib/firebase";
import { PLANS } from "@/lib/plans";
import { DeleteAccountDialog, SetPasswordDialog, TwoFactorDisableDialog, TwoFactorSetupDialog, authFetch } from "./AccountDialogs";

const PROVIDER_NAMES: Record<string, string> = { email: "Email and password", github: "GitHub", google: "Google" };

/** The signed-in account, shaped for display; null while signed out or still loading. */
export function useAccount() {
  const authUser = useAccountStore((s) => s.user);
  const profile = useAccountStore((s) => s.profile);
  const rehydrated = useAccountStore((s) => s.rehydrated);
  const profileError = useAccountStore((s) => s.profileError);

  if (!authUser || !profile) return { identity: authUser, account: null, loading: !rehydrated || (!!authUser && !profileError), signedIn: !!authUser, error: profileError };
  const plan = (profile.plan in PLANS ? profile.plan : "free") as keyof typeof PLANS;
  const name = authUser.name ?? "";
  return {
    loading: false,
    signedIn: true,
    identity: authUser,
    error: null,
    account: {
      name,
      email: authUser.email ?? "",
      initials:
        name
          .split(/\s+/)
          .map((word) => word[0])
          .join("")
          .slice(0, 2)
          .toUpperCase() || "U",
      plan,
      planName: plan.charAt(0).toUpperCase() + plan.slice(1),
      limits: PLANS[plan],
      provider: profile.provider,
      hasPassword: profile.hasPassword,
      twoFactorEnabled: profile.twoFactorEnabled,
      twoFactorMethod: profile.twoFactorMethod,
      usage: profile.usage,
      connectedServices: profile.connectedServices,
    },
  };
}

export type Account = NonNullable<ReturnType<typeof useAccount>["account"]>;

/** Shown in place of an account section when nobody is signed in. */
export function SignedOutNotice({ loading, signedIn = false, error }: { loading: boolean; signedIn?: boolean; error?: string | null }) {
  const retry = useAccountStore((s) => s.fetchProfile);
  return (
    <Card className="flex flex-col items-center gap-3 px-6 py-12 text-center">
      {loading ? (
        <>
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Loading your account…</p>
        </>
      ) : signedIn ? (
        <>
          <p className="text-sm font-medium">Account details unavailable</p>
          <p className="max-w-xs text-xs text-muted-foreground">{error ?? "Your session is active. Retry loading your account details."}</p>
          <Button size="sm" onClick={() => void retry()}>Retry account details</Button>
        </>
      ) : (
        <>
          <p className="text-sm font-medium">You are not signed in</p>
          <p className="max-w-xs text-xs text-muted-foreground">Sign in to see your profile, plan and security settings.</p>
          <Button asChild size="sm" className="mt-1">
            <a href="/login">Sign in</a>
          </Button>
        </>
      )}
    </Card>
  );
}

function Row({
  icon: Icon,
  title,
  detail,
  children,
}: {
  icon: LucideIcon;
  title: string;
  detail: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-4 px-5 py-4">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
        <Icon className="h-4 w-4 text-primary" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{title}</div>
        <div className="mt-0.5 text-xs text-muted-foreground">{detail}</div>
      </div>
      {children && <div className="shrink-0">{children}</div>}
    </div>
  );
}

function StatusPill({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
        on ? "border-success/30 bg-success/10 text-success" : "border-border bg-muted text-muted-foreground"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${on ? "bg-success" : "bg-muted-foreground/50"}`} />
      {children}
    </span>
  );
}

/* ─── Profile ─────────────────────────────────────────────────────────────── */

export function ProfileSection({ account, onOpenSection }: { account: Account; onOpenSection: (id: string) => void }) {
  const router = useRouter();
  const signOut = useAccountStore((s) => s.signOut);
  const [signingOut, setSigningOut] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const facts: { label: string; value: ReactNode; section?: string }[] = [
    // { label: "Cost", value: "Everything is free", section: "plan" }, // Pricing is switched off for now.
    { label: "Signs in with", value: PROVIDER_NAMES[account.provider] ?? account.provider },
    {
      label: "Two-factor sign-in",
      value: <StatusPill on={account.twoFactorEnabled}>{account.twoFactorEnabled ? "On" : "Off"}</StatusPill>,
      section: "security",
    },
  ];

  return (
    <>
      <Card className="overflow-hidden">
        <div className="flex items-center gap-5 p-6">
          <div className="gradient-brand flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl text-xl font-semibold text-primary-foreground">
            {account.initials}
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-lg font-semibold">{account.name || "Unnamed account"}</h3>
            <p className="truncate text-sm text-muted-foreground">{account.email}</p>
          </div>
        </div>
        <dl className="divide-y divide-border border-t border-border">
          {facts.map((fact) => (
            <div key={fact.label} className="flex items-center justify-between gap-4 px-6 py-3">
              <dt className="text-xs text-muted-foreground">{fact.label}</dt>
              <dd className="flex items-center gap-3 text-sm">
                {fact.value}
                {fact.section && (
                  <button
                    type="button"
                    className="text-xs font-medium text-primary underline-offset-2 hover:underline"
                    onClick={() => onOpenSection(fact.section!)}
                  >
                    Manage
                  </button>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card className="flex items-center justify-between gap-4 px-5 py-4">
        <div>
          <div className="text-sm font-medium">Sign out</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Ends this browser&apos;s session. Projects stored in this browser stay where they are.
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 gap-2 border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
          disabled={signingOut}
          onClick={async () => {
            setSigningOut(true);
            try {
              await signOut();
              router.push("/login");
            } catch {
              toast.error("Sign-out could not complete. Check your connection and try again.");
              setSigningOut(false);
            }
          }}
        >
          {signingOut ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />} Sign out
        </Button>
      </Card>

      <Card className="flex items-center justify-between gap-4 px-5 py-4">
        <div>
          <div className="text-sm font-medium">Delete account</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Removes your account and what DLWAY&apos;s server keeps under it. Projects in this browser or your folders are not touched.
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => setDeleteOpen(true)}
        >
          Delete account
        </Button>
      </Card>

      <DeleteAccountDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        email={account.email}
        hasPassword={account.hasPassword}
        onDeleted={() => {
          toast.success("Your account has been deleted.");
          // The server has already ended the session; this clears what the browser still holds.
          void signOut().catch(() => {}).finally(() => router.push("/"));
        }}
      />
    </>
  );
}

/* ─── Security ────────────────────────────────────────────────────────────── */

export function SecuritySection({ account }: { account: Account }) {
  const [setupOpen, setSetupOpen] = useState(false);
  const [disableOpen, setDisableOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  // Accounts created through GitHub or Google have no password until one is added here.
  const canAddPassword = account.provider !== "email" && !account.hasPassword;

  return (
    <>
      <Card className="divide-y divide-border">
        <Row
          icon={Shield}
          title="Two-factor sign-in"
          detail={
            account.twoFactorEnabled
              ? `On, using ${account.twoFactorMethod === "authenticator" ? "an authenticator app" : "codes sent by email"}.`
              : "Off. Ask for a one-time code as well as your password when you sign in."
          }
        >
          {account.twoFactorEnabled ? (
            <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => setDisableOpen(true)}>
              Turn off
            </Button>
          ) : (
            <Button size="sm" className="h-8 text-xs" onClick={() => setSetupOpen(true)}>
              Turn on
            </Button>
          )}
        </Row>
        <Row
          icon={KeyRound}
          title="Password"
          detail={
            canAddPassword
              ? `You sign in with ${PROVIDER_NAMES[account.provider] ?? account.provider}. Add a password to sign in with your email too.`
              : "A password is set. To change it, sign out and use “Forgot password” on the sign-in page."
          }
        >
          {canAddPassword && (
            <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => setPasswordOpen(true)}>
              Add password
            </Button>
          )}
        </Row>
      </Card>

      <TwoFactorSetupDialog open={setupOpen} onOpenChange={setSetupOpen} />
      <TwoFactorDisableDialog open={disableOpen} onOpenChange={setDisableOpen} />
      <SetPasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />
    </>
  );
}

/* ─── Plan and usage ──────────────────────────────────────────────────────── */

// Not shown for now: pricing is switched off (see SettingsView). Kept to bring back.
export function PlanSection({ account }: { account: Account }) {
  // Nothing is capped, so these are plain counts rather than meters against a plan's limits.
  const stats: { label: string; icon: LucideIcon; value: string }[] = [
    { label: "API calls", icon: Activity, value: (account.usage.apiCalls ?? 0).toLocaleString() },
    { label: "Storage", icon: HardDrive, value: `${account.usage.storageGb ?? 0} GB` },
    { label: "Models deployed", icon: Boxes, value: (account.usage.modelsDeployed ?? 0).toLocaleString() },
  ];

  return (
    <>
      <Card className="flex items-center justify-between gap-4 p-5">
        <div>
          <div className="text-xs text-muted-foreground">Cost</div>
          <div className="mt-1 font-display text-2xl font-semibold tracking-tight">Everything is free</div>
          <p className="mt-1.5 max-w-[52ch] text-xs leading-relaxed text-muted-foreground">
            There are no paid plans right now. That may change in the future; the pricing page will say so if it does.
          </p>
        </div>
        <Button asChild variant="outline" size="sm" className="gap-1.5">
          <Link href="/pricing" target="_blank">
            About pricing <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </Button>
      </Card>

      <Card className="p-5">
        <h3 className="text-sm font-semibold">Your usage</h3>
        <div className="mt-4 divide-y divide-border">
          {stats.map((stat) => (
            <div key={stat.label} className="flex items-center justify-between py-2.5 text-xs">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <stat.icon className="h-3.5 w-3.5" /> {stat.label}
              </span>
              <span className="font-mono tabular-nums">{stat.value}</span>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

/* ─── Connected accounts ──────────────────────────────────────────────────── */

export function ConnectedAccountsSection({ account }: { account: Account }) {
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const github = account.connectedServices?.github?.username;
  const google = account.connectedServices?.google?.email;

  const connectGoogle = async () => {
    setConnectingGoogle(true);
    try {
      const { idToken } = await signInWithGoogle();
      const res = await authFetch("/api/auth/connect-service", {
        method: "POST",
        body: JSON.stringify({ provider: "google", idToken }),
      });
      if (!res.ok) throw new Error("Failed to connect");
      toast.success("Google account connected");
      useAccountStore.getState().fetchProfile();
    } catch {
      toast.error("Failed to connect Google account");
    } finally {
      setConnectingGoogle(false);
    }
  };

  return (
    <Card className="divide-y divide-border">
      <Row icon={Github} title="GitHub" detail={github ? `Connected as @${github}` : "Sign in with GitHub and link your profile."}>
        {github ? (
          <StatusPill on>Connected</StatusPill>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={() => {
              window.location.href = "/api/auth/oauth/github?connect=true";
            }}
          >
            Connect
          </Button>
        )}
      </Row>
      <Row icon={Chrome} title="Google" detail={google ? `Connected as ${google}` : "Sign in with your Google account."}>
        {google ? (
          <StatusPill on>Connected</StatusPill>
        ) : (
          <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs" disabled={connectingGoogle} onClick={connectGoogle}>
            {connectingGoogle && <Loader2 className="h-3 w-3 animate-spin" />} Connect
          </Button>
        )}
      </Row>
    </Card>
  );
}
