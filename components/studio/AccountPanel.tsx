"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, CheckCircle2, Copy } from "lucide-react";
import {
  Mail,
  Crown,
  Activity,
  HardDrive,
  Boxes,
  Github,
  Chrome,
  LogOut,
  Shield,
  Smartphone,
  KeyRound,
  User,
} from "lucide-react";
import { useAccountStore } from "@/lib/account-store";
import { PLANS } from "@/lib/plans";
import { signInWithGoogle } from "@/lib/firebase";
import { toast } from "sonner";
import { useRouter } from "next/navigation";

/* ─── Helper: authenticated fetch ──────────────────────────────────────────── */

async function authFetch(url: string, init?: RequestInit) {
  const token = await useAccountStore.getState().getValidToken();
  if (!token) throw new Error("Not authenticated");
  return fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
}

/* ─── 2FA Enable Dialog ──────────────────────────────────────────────────────── */

function TwoFactorSetupDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [step, setStep] = useState<"method" | "setup" | "verify" | "recovery" | "done">("method");
  const [method, setMethod] = useState<"authenticator" | "email">("authenticator");
  const [secret, setSecret] = useState("");
  const [qrCodeUrl, setQrCodeUrl] = useState("");
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setStep("method");
    setMethod("authenticator");
    setSecret("");
    setQrCodeUrl("");
    setCode("");
    setRecoveryCodes([]);
    setError(null);
  };

  const handleMethodSelect = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch("/api/auth/2fa/setup");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      if (method === "authenticator") {
        setSecret(data.secret);
        setQrCodeUrl(data.qrCodeUrl);
        setStep("setup");
      } else {
        // Email 2FA: the server stores a secret; we need to send a code
        // For email setup, we send the code via the enable endpoint
        setStep("verify");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Setup failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleEnable = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch("/api/auth/2fa/enable", {
        method: "POST",
        body: JSON.stringify({ code, method }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      if (data.recoveryCodes) {
        setRecoveryCodes(data.recoveryCodes);
        setStep("recovery");
      } else {
        setStep("done");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setLoading(false);
    }
  };

  const copyRecoveryCodes = async () => {
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      toast.success("Recovery codes copied to clipboard");
    } catch {
      // fallback
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-w-md">
        {step === "method" && (
          <>
            <DialogHeader>
              <DialogTitle>Enable Two-Factor Authentication</DialogTitle>
              <DialogDescription>
                Choose how you&apos;d like to receive verification codes.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3 py-4">
              <button
                type="button"
                onClick={() => setMethod("authenticator")}
                className={`flex items-center gap-4 p-4 rounded-lg border-2 transition-colors text-left ${
                  method === "authenticator"
                    ? "border-primary bg-primary/5"
                    : "border-border hover:border-primary/30"
                }`}
              >
                <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                  <Smartphone className="h-5 w-5 text-primary" />
                </div>
                <div>
                  <div className="font-medium text-sm">Authenticator App</div>
                  <div className="text-xs text-muted-foreground">
                    Use Google Authenticator, 1Password, Authy, etc.
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setMethod("email")}
                className={`flex items-center gap-4 p-4 rounded-lg border-2 transition-colors text-left ${
                  method === "email"
                    ? "border-primary bg-primary/5"
                    : "border-border hover:border-primary/30"
                }`}
              >
                <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                  <Mail className="h-5 w-5 text-primary" />
                </div>
                <div>
                  <div className="font-medium text-sm">Email</div>
                  <div className="text-xs text-muted-foreground">
                    Receive a 6-digit code via email on each login.
                  </div>
                </div>
              </button>
            </div>
            {error && (
              <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-sm text-destructive">
                {error}
              </div>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={handleMethodSelect} disabled={loading}>
                {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                Continue
              </Button>
            </DialogFooter>
          </>
        )}

        {step === "setup" && (
          <>
            <DialogHeader>
              <DialogTitle>Scan QR Code</DialogTitle>
              <DialogDescription>
                Scan this QR code with your authenticator app, or manually enter
                the secret key.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col items-center gap-4 py-4">
              {qrCodeUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={qrCodeUrl}
                  alt="2FA QR Code"
                  className="w-48 h-48 rounded-lg border"
                />
              )}
              <div className="w-full">
                <Label className="text-xs">Secret Key (manual entry)</Label>
                <div className="flex items-center gap-2 mt-1">
                  <code className="flex-1 bg-muted px-3 py-2 rounded-md text-xs font-mono break-all">
                    {secret}
                  </code>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    onClick={() => {
                      navigator.clipboard.writeText(secret);
                      toast.success("Copied");
                    }}
                  >
                    <Copy className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setStep("method")}>
                Back
              </Button>
              <Button onClick={() => setStep("verify")}>
                I&apos;ve Scanned It
              </Button>
            </DialogFooter>
          </>
        )}

        {step === "verify" && (
          <>
            <DialogHeader>
              <DialogTitle>Verify Setup</DialogTitle>
              <DialogDescription>
                Enter the 6-digit code from your{" "}
                {method === "authenticator" ? "authenticator app" : "email"} to
                confirm.
              </DialogDescription>
            </DialogHeader>
            <div className="py-4">
              <div className="space-y-2">
                <Label htmlFor="verifyCode">Verification Code</Label>
                <Input
                  id="verifyCode"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="000000"
                  maxLength={6}
                  value={code}
                  onChange={(e) =>
                    setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  className="h-11 text-center text-2xl tracking-[0.5em] font-mono"
                  disabled={loading}
                />
              </div>
              {error && (
                <div className="mt-4 rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-sm text-destructive">
                  {error}
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setStep(method === "authenticator" ? "setup" : "method")} disabled={loading}>
                Back
              </Button>
              <Button onClick={handleEnable} disabled={loading || code.length < 6}>
                {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                Verify &amp; Enable
              </Button>
            </DialogFooter>
          </>
        )}

        {step === "recovery" && (
          <>
            <DialogHeader>
              <DialogTitle>Save Recovery Codes</DialogTitle>
              <DialogDescription>
                Save these recovery codes in a safe place. Each code can be used
                once to bypass 2FA. You won&apos;t see them again.
              </DialogDescription>
            </DialogHeader>
            <div className="py-4">
              <div className="bg-muted rounded-lg p-4">
                <div className="grid grid-cols-2 gap-2">
                  {recoveryCodes.map((c, i) => (
                    <code
                      key={i}
                      className="text-xs font-mono bg-background px-2 py-1 rounded"
                    >
                      {c}
                    </code>
                  ))}
                </div>
              </div>
              <Button
                variant="outline"
                className="w-full mt-3 gap-2"
                onClick={copyRecoveryCodes}
              >
                <Copy className="h-3 w-3" /> Copy all codes
              </Button>
            </div>
            <DialogFooter>
              <Button onClick={() => setStep("done")}>
                I&apos;ve Saved Them
              </Button>
            </DialogFooter>
          </>
        )}

        {step === "done" && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-green-500" />
                Two-Factor Enabled
              </DialogTitle>
              <DialogDescription>
                Your account is now protected with two-factor authentication.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                onClick={() => {
                  reset();
                  onOpenChange(false);
                  useAccountStore.getState().fetchProfile();
                }}
              >
                Done
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ─── Disable 2FA Confirmation Dialog ──────────────────────────────────────── */

function TwoFactorDisableDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDisable = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch("/api/auth/2fa/disable", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      toast.success("Two-factor authentication disabled");
      onOpenChange(false);
      useAccountStore.getState().fetchProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to disable 2FA.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Disable 2FA?</DialogTitle>
          <DialogDescription>
            Your account will be less secure. You can re-enable 2FA at any time.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-sm text-destructive">
            {error}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={handleDisable} disabled={loading}>
            {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
            Disable
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ─── Set Password Dialog ──────────────────────────────────────────────────── */

function SetPasswordDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const handleSubmit = async () => {
    setError(null);
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      const res = await authFetch("/api/auth/set-password", {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setDone(true);
      toast.success("Password set. You can now sign in with email and password.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to set password.");
    } finally {
      setLoading(false);
    }
  };

  const reset = () => {
    setPassword("");
    setConfirm("");
    setError(null);
    setDone(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-w-sm">
        {done ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-green-500" />
                Password Set
              </DialogTitle>
              <DialogDescription>
                You can now sign in with your email and new password.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                onClick={() => {
                  reset();
                  onOpenChange(false);
                  useAccountStore.getState().fetchProfile();
                }}
              >
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Set Password</DialogTitle>
              <DialogDescription>
                Add a password so you can sign in with your email in addition to
                OAuth.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="space-y-2">
                <Label htmlFor="newPass">New Password</Label>
                <Input
                  id="newPass"
                  type="password"
                  placeholder="At least 8 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={loading}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirmPass">Confirm Password</Label>
                <Input
                  id="confirmPass"
                  type="password"
                  placeholder="Re-enter password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  disabled={loading}
                />
              </div>
              {error && (
                <div className="rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-sm text-destructive">
                  {error}
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
                Cancel
              </Button>
              <Button onClick={handleSubmit} disabled={loading || !password || !confirm}>
                {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                Set Password
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ─── Main AccountPanel ────────────────────────────────────────────────────── */

export function AccountPanel() {
  const router = useRouter();
  const authUser = useAccountStore((s) => s.user);
  const profile = useAccountStore((s) => s.profile);
  const signOut = useAccountStore((s) => s.signOut);
  const rehydrated = useAccountStore((s) => s.rehydrated);

  const [twoFactorSetupOpen, setTwoFactorSetupOpen] = useState(false);
  const [twoFactorDisableOpen, setTwoFactorDisableOpen] = useState(false);
  const [setPasswordOpen, setSetPasswordOpen] = useState(false);
  const [connectingGoogle, setConnectingGoogle] = useState(false);

  const planKey = (profile?.plan ?? "free") as keyof typeof PLANS;
  const limits = PLANS[planKey] ?? PLANS.free;
  const user =
    authUser && profile
      ? {
          name: authUser.name ?? "",
          email: authUser.email ?? "",
          plan: profile.plan,
          provider: profile.provider,
          hasPassword: profile.hasPassword,
          twoFactorEnabled: profile.twoFactorEnabled,
          twoFactorMethod: profile.twoFactorMethod,
          usage: profile.usage,
          limits,
          connectedServices: profile.connectedServices,
        }
      : null;

  if (!user) {
    return (
      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center px-4">
          <span className="text-xs font-semibold">Account</span>
        </div>
        {rehydrated ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-4 text-sm text-muted-foreground">
            <User className="h-10 w-10 text-muted-foreground/40" />
            <div className="text-center">
              <p className="font-medium text-foreground">Not signed in</p>
              <p className="text-xs mt-1">Sign in to access your account and profile.</p>
            </div>
            <a
              href="/login"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign in
            </a>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin" />
            <span>Loading account...</span>
          </div>
        )}
      </div>
    );
  }

  const initials =
    user.name
      ?.split(/\s+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "U";

  const usageStats = [
    {
      label: "API Calls",
      used: user.usage.apiCalls ?? 0,
      total: user.limits.apiCallsLimit,
      icon: Activity,
    },
    {
      label: "Storage Used",
      used: user.usage.storageGb ?? 0,
      total: user.limits.storageGb,
      unit: "GB",
      icon: HardDrive,
    },
    {
      label: "Models Deployed",
      used: user.usage.modelsDeployed ?? 0,
      total: user.limits.modelsLimit,
      icon: Boxes,
    },
  ];

  const connectedServices = [
    {
      name: "GitHub",
      icon: Github,
      connected: !!user.connectedServices?.github?.username,
      username: user.connectedServices?.github?.username
        ? `@${user.connectedServices.github.username}`
        : "Not connected",
      provider: "github" as const,
    },
    {
      name: "Google",
      icon: Chrome,
      connected: !!user.connectedServices?.google?.email,
      username: user.connectedServices?.google?.email || "Not connected",
      provider: "google" as const,
    },
  ];

  const handleConnectGoogle = async () => {
    setConnectingGoogle(true);
    try {
      const { idToken } = await signInWithGoogle();
      const token = await useAccountStore.getState().getValidToken();
      const res = await fetch("/api/auth/connect-service", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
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

  const handleConnectGithub = () => {
    window.location.href = "/api/auth/oauth/github?connect=true";
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center px-4">
        <span className="text-xs font-semibold">Account</span>
      </div>

      <ScrollArea className="flex-1 bg-studio-bg">
        <div className="max-w-2xl mx-auto p-8 space-y-6">
          {/* Profile Card */}
          <Card className="p-6">
            <div className="flex items-center gap-4">
              <div className="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center">
                <span className="text-primary text-xl font-bold">
                  {initials}
                </span>
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-semibold">{user.name}</h2>
                  <Badge className="bg-primary/10 text-primary border-primary/20 text-[10px] gap-1">
                    <Crown className="h-3 w-3" />{" "}
                    {user.plan.charAt(0).toUpperCase() + user.plan.slice(1)}{" "}
                    Plan
                  </Badge>
                </div>
                <div className="flex items-center gap-1.5 text-sm text-muted-foreground mt-1">
                  <Mail className="h-3.5 w-3.5" /> {user.email}
                </div>
              </div>
            </div>
          </Card>

          {/* Security Card */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-4">Security</h3>
            <div className="space-y-4">
              {/* Two-Factor Auth */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Shield className="h-4 w-4 text-primary" />
                  </div>
                  <div>
                    <div className="text-sm font-medium">
                      Two-Factor Authentication
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {user.twoFactorEnabled
                        ? `Enabled via ${user.twoFactorMethod === "authenticator" ? "authenticator app" : "email"}`
                        : "Not enabled"}
                    </div>
                  </div>
                </div>
                {user.twoFactorEnabled ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs h-8"
                    onClick={() => setTwoFactorDisableOpen(true)}
                  >
                    Disable
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs h-8"
                    onClick={() => setTwoFactorSetupOpen(true)}
                  >
                    Enable
                  </Button>
                )}
              </div>

              {/* Password (OAuth-only users) */}
              {user.provider !== "email" && !user.hasPassword && (
                <div className="flex items-center justify-between pt-4 border-t border-border">
                  <div className="flex items-center gap-3">
                    <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center">
                      <KeyRound className="h-4 w-4 text-primary" />
                    </div>
                    <div>
                      <div className="text-sm font-medium">Set Password</div>
                      <div className="text-xs text-muted-foreground">
                        Add email+password login to your account
                      </div>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs h-8"
                    onClick={() => setSetPasswordOpen(true)}
                  >
                    Set Password
                  </Button>
                </div>
              )}
            </div>
          </Card>

          {/* Usage Stats */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-4">Usage</h3>
            <div className="space-y-5">
              {usageStats.map((stat) => {
                const pct = Math.min((stat.used / stat.total) * 100, 100);
                return (
                  <div key={stat.label}>
                    <div className="flex items-center justify-between text-xs mb-2">
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <stat.icon className="h-3.5 w-3.5" /> {stat.label}
                      </span>
                      <span className="font-mono">
                        {stat.unit
                          ? `${stat.used} ${stat.unit}`
                          : stat.used.toLocaleString()}{" "}
                        /{" "}
                        {stat.unit
                          ? `${stat.total} ${stat.unit}`
                          : stat.total.toLocaleString()}
                      </span>
                    </div>
                    <Progress value={pct} className="h-2" />
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Connected Services */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-4">Connected Services</h3>
            <div className="space-y-3">
              {connectedServices.map((svc) => (
                <div
                  key={svc.name}
                  className="flex items-center justify-between"
                >
                  <div className="flex items-center gap-3">
                    <svc.icon className="h-4 w-4 text-muted-foreground" />
                    <div>
                      <div className="text-xs font-medium">{svc.name}</div>
                      <div className="text-[10px] text-muted-foreground">
                        {svc.username}
                      </div>
                    </div>
                  </div>
                  {svc.connected ? (
                    <Badge
                      variant="outline"
                      className="text-[10px] text-green-400 border-green-400/30"
                    >
                      Connected
                    </Badge>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-[10px] h-7"
                      disabled={
                        svc.provider === "google" && connectingGoogle
                      }
                      onClick={
                        svc.provider === "google"
                          ? handleConnectGoogle
                          : handleConnectGithub
                      }
                    >
                      {svc.provider === "google" && connectingGoogle ? (
                        <Loader2 className="h-3 w-3 animate-spin mr-1" />
                      ) : null}
                      Connect
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </Card>

          {/* Sign Out */}
          <Button
            variant="outline"
            className="w-full gap-2 text-destructive border-destructive/30 hover:bg-destructive/10"
            onClick={async () => {
              await signOut();
              router.push("/login");
            }}
          >
            <LogOut className="h-4 w-4" /> Sign Out
          </Button>
        </div>
      </ScrollArea>

      {/* 2FA Dialogs */}
      <TwoFactorSetupDialog open={twoFactorSetupOpen} onOpenChange={setTwoFactorSetupOpen} />
      <TwoFactorDisableDialog open={twoFactorDisableOpen} onOpenChange={setTwoFactorDisableOpen} />
      <SetPasswordDialog open={setPasswordOpen} onOpenChange={setSetPasswordOpen} />
    </div>
  );
}
