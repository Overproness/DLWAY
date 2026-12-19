/**
 * app/login/page.tsx — wired to account-store / custom JWT auth
 */

"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthShell } from "@/components/auth/AuthShell";
import { ArrowRight, Github, Chrome, Loader2, ShieldCheck, Eye, EyeOff } from "lucide-react";
import { useAccountStore } from "@/lib/account-store";
import { signInWithGoogle } from "@/lib/firebase";
import { verifyTwoFactor, userFromToken, fetchWithTimeout } from "@/lib/auth";
import { toast } from "sonner";

const Login = () => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 2FA state
  const [twoFactorToken, setTwoFactorToken] = useState<string | null>(null);
  const [twoFactorMethod, setTwoFactorMethod] = useState<"authenticator" | "email" | null>(null);
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [twoFactorLoading, setTwoFactorLoading] = useState(false);
  const [twoFactorError, setTwoFactorError] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const signIn = useAccountStore.getState().signIn;
      const result = await signIn(email, password);

      if (result.requiresTwoFactor) {
        setTwoFactorToken(result.twoFactorToken!);
        setTwoFactorMethod(result.method as "authenticator" | "email");
        setLoading(false);
        return;
      }

      // Hard navigation, not router.push: the refresh-token cookie was just
      // set by the login response, and proxy.ts's redirect-when-authenticated
      // check needs a real request to see it. A soft client-side transition
      // can reuse a stale prefetched/cached RSC payload for "/studio" fetched
      // before login (e.g. from a <Link> elsewhere), which never re-runs the
      // proxy check — the nav then silently stalls and the button spins
      // forever, forcing a manual URL retype. window.location.href always
      // goes through proxy.ts fresh (matches the Google OAuth button below).
      window.location.href = "/studio";
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed.");
      setLoading(false);
    }
  };

  const handleTwoFactorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!twoFactorToken || !twoFactorCode) return;

    setTwoFactorLoading(true);
    setTwoFactorError(null);

    try {
      const tokens = await verifyTwoFactor(twoFactorToken, twoFactorCode);

      // Apply tokens + user to the store
      const user = userFromToken(tokens.accessToken);
      useAccountStore.setState({
        user,
        accessToken: tokens.accessToken,
        expiresAt: tokens.expiresAt,
        loading: false,
        error: null,
      });
      // Fire-and-forget — tokens are already applied above, so there's
      // nothing left to wait on before navigating. See the matching comment
      // in lib/account-store.ts's signIn().
      void useAccountStore.getState().fetchProfile();

      toast.success("Signed in successfully");
      window.location.href = "/studio";
    } catch (err) {
      setTwoFactorError(
        err instanceof Error ? err.message : "Invalid verification code.",
      );
    } finally {
      setTwoFactorLoading(false);
    }
  };

  // ── 2FA code input view ────────────────────────────────────────────────────────
  if (twoFactorToken) {
    return (
      <AuthShell>
        <h1 className="font-display text-2xl font-bold tracking-tight mb-2">
          Two-factor authentication
        </h1>
        <p className="text-muted-foreground mb-8">
          {twoFactorMethod === "authenticator"
            ? "Enter the 6-digit code from your authenticator app."
            : "Enter the 6-digit code sent to your email."}
        </p>

        {twoFactorError && (
          <div className="mb-5 rounded-md bg-destructive/10 border border-destructive/20 px-4 py-3 text-sm text-destructive">
            {twoFactorError}
          </div>
        )}

        <form onSubmit={handleTwoFactorSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="code">Verification Code</Label>
            <Input
              id="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="000000"
              maxLength={6}
              value={twoFactorCode}
              onChange={(e) => setTwoFactorCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="h-11 text-center text-2xl tracking-[0.5em] font-mono"
              disabled={twoFactorLoading}
              required
              autoFocus
            />
          </div>
          <Button type="submit" className="w-full h-11 gap-2" disabled={twoFactorLoading || twoFactorCode.length < 6}>
            {twoFactorLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                Verify <ShieldCheck className="h-4 w-4" />
              </>
            )}
          </Button>
        </form>

        <p className="text-center text-sm text-muted-foreground mt-6">
          <button
            type="button"
            className="text-primary hover:underline"
            onClick={() => {
              setTwoFactorToken(null);
              setTwoFactorMethod(null);
              setTwoFactorCode("");
              setTwoFactorError(null);
            }}
          >
            Back to sign in
          </button>
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <h1 className="font-display text-2xl font-bold tracking-tight mb-2">
        Welcome back
      </h1>
      <p className="text-muted-foreground mb-8">
        Sign in to continue to DLWAY.
      </p>

      {error && (
        <div className="mb-5 rounded-md bg-destructive/10 border border-destructive/20 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <form onSubmit={handleLogin} className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="h-11"
            disabled={loading}
            required
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link
              href="/forgot-password"
              className="text-xs text-primary hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-11 pr-10"
              disabled={loading}
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label={showPassword ? "Hide password" : "Show password"}
              tabIndex={-1}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
        <Button type="submit" className="w-full h-11 gap-2" disabled={loading}>
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <>
              Sign in <ArrowRight className="h-4 w-4" />
            </>
          )}
        </Button>
      </form>

      <div className="relative my-7">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-border" />
        </div>
        <div className="relative flex justify-center">
          <span className="bg-background px-3 text-xs text-muted-foreground">
            or continue with
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Button
          variant="outline"
          className="h-11 gap-2"
          type="button"
          onClick={() => (window.location.href = "/api/auth/oauth/github")}
          title="Coming soon"
        >
          <Github className="h-4 w-4" /> GitHub
        </Button>
        <Button
          variant="outline"
          className="h-11 gap-2 w-full"
          type="button"
          disabled={loading}
          onClick={async () => {
            setLoading(true);
            setError(null);
            try {
              const { idToken } = await signInWithGoogle();
              const response = await fetchWithTimeout("/api/auth/google", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ idToken }),
                credentials: "include",
              });
              const result = await response.json();
              if (!response.ok || !result.accessToken) throw new Error(result.error ?? "Google sign-in failed.");
              window.location.href = "/studio";
            } catch (err) {
              setError(err instanceof Error ? err.message : "Google sign-in failed.");
              setLoading(false);
            }
          }}
        >
          <Chrome className="h-4 w-4" /> Google
        </Button>
      </div>

      <p className="text-center text-sm text-muted-foreground mt-8">
        New to DLWAY?{" "}
        <Link
          href="/signup"
          className="text-primary hover:underline font-medium"
        >
          Create an account
        </Link>
      </p>
      <p className="text-center text-xs text-muted-foreground mt-3">
        Just looking?{" "}
        <a href="/try" className="text-primary hover:underline">
          Try the Studio without an account
        </a>
      </p>
    </AuthShell>
  );
};

export default Login;
