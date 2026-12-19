/**
 * app/signup/page.tsx — wired to account-store / custom JWT auth
 */

"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthShell } from "@/components/auth/AuthShell";
import { ArrowRight, Github, Chrome, Loader2, Eye, EyeOff } from "lucide-react";
import { useAccountStore } from "@/lib/account-store";
import { signInWithGoogle } from "@/lib/firebase";
import { fetchWithTimeout } from "@/lib/auth";

const SignUp = () => {
  const signUp     = useAccountStore((s) => s.signUp);
  const loading    = useAccountStore((s) => s.loading);
  const error      = useAccountStore((s) => s.error);
  const clearError = useAccountStore((s) => s.clearError);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    try {
      await signUp(name, email, password);
      // Hard navigation — see app/login/page.tsx for why router.push is
      // unreliable right after the auth cookie is set.
      window.location.href = "/studio";
    } catch {
      // error is already set in the store — no extra handling needed
    }
  };

  return (
    <AuthShell>
      <h1 className="font-display text-2xl font-bold tracking-tight mb-2">
        Create your account
      </h1>
      <p className="text-muted-foreground mb-8">
        Start building models in your browser.
      </p>

      {error && (
        <div className="mb-5 rounded-md bg-destructive/10 border border-destructive/20 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="name">Full name</Label>
          <Input
            id="name"
            autoComplete="name"
            placeholder="Ada Lovelace"
            className="h-11"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={loading}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            className="h-11"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={loading}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              placeholder="••••••••"
              className="h-11 pr-10"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={loading}
              required
              minLength={8}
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
              Create account <ArrowRight className="h-4 w-4" />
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
        >
          <Github className="h-4 w-4" /> GitHub
        </Button>
        <Button
          variant="outline"
          className="h-11 gap-2"
          type="button"
          disabled={loading}
          onClick={async () => {
            useAccountStore.setState({ loading: true, error: null });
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
              useAccountStore.setState({ loading: false, error: err instanceof Error ? err.message : "Google sign-in failed." });
            }
          }}
        >
          <Chrome className="h-4 w-4" /> Google
        </Button>
      </div>

      <p className="text-center text-sm text-muted-foreground mt-8">
        Already have an account?{" "}
        <Link href="/login" className="text-primary hover:underline font-medium">
          Sign in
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

export default SignUp;