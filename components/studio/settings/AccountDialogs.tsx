"use client";

// Dialogs opened from the account sections of Settings: turning two-factor sign-in on and off,
// and adding a password to an account created through GitHub or Google.

import { useState } from "react";
import { Button } from "@/components/ui/button";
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
import { CheckCircle2, Copy, Loader2, Mail, Smartphone } from "lucide-react";
import { useAccountStore } from "@/lib/account-store";
import { toast } from "sonner";

/* ─── Helper: authenticated fetch ──────────────────────────────────────────── */

export async function authFetch(url: string, init?: RequestInit) {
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

export function TwoFactorSetupDialog({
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
                <CheckCircle2 className="h-5 w-5 text-success" />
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

export function TwoFactorDisableDialog({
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

export function SetPasswordDialog({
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
                <CheckCircle2 className="h-5 w-5 text-success" />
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

/* ─── Delete Account Dialog ─────────────────────────────────────────────────── */

/** Deletes the account and what the server keeps under it (app/api/user/delete). Projects in this browser are not touched. */
export function DeleteAccountDialog({
  open,
  onOpenChange,
  email,
  hasPassword,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  email: string;
  hasPassword: boolean;
  onDeleted: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = typed.trim().toLowerCase() === email.trim().toLowerCase();

  const reset = () => {
    setTyped("");
    setPassword("");
    setError(null);
  };

  const handleDelete = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch("/api/user/delete", { method: "POST", body: JSON.stringify({ confirm: typed, password: hasPassword ? password : undefined }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Your account could not be deleted.");
      reset();
      onOpenChange(false);
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Your account could not be deleted.");
    } finally {
      setLoading(false);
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
        <DialogHeader>
          <DialogTitle>Delete your account?</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2">
              <p>
                This removes your account and everything DLWAY&apos;s server keeps under it: your profile and sign-in details, saved database
                connections and keys, AI settings and usage counts, and the analytics records tied to your account. It cannot be undone.
              </p>
              <p>
                Projects, datasets and models are in this browser or your project folder, not on our server, so they stay where they are. Export
                anything you want to keep before you clear this browser&apos;s storage.
              </p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="delete-confirm-email">Type your email address ({email})</Label>
            <Input id="delete-confirm-email" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </div>
          {hasPassword && (
            <div className="space-y-1.5">
              <Label htmlFor="delete-confirm-password">Password</Label>
              <Input id="delete-confirm-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          )}
          {error && <div className="rounded-md border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={handleDelete} disabled={loading || !matches || (hasPassword && password.length === 0)}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Delete account
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
