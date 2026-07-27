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
import { ArrowRight, Github, Chrome, Loader2 } from "lucide-react";
import { useAccountStore } from "@/lib/account-store";

const SignUp = () => {
  const signUp     = useAccountStore((s) => s.signUp);
  const loading    = useAccountStore((s) => s.loading);
  const error      = useAccountStore((s) => s.error);
  const clearError = useAccountStore((s) => s.clearError);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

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
        Start building models in your browser — free.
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
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            placeholder="••••••••"
            className="h-11"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={loading}
            required
            minLength={8}
          />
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

      {/* OAuth buttons — wire these up to your OAuth provider when ready */}
      <div className="grid grid-cols-2 gap-3">
        <Button
          variant="outline"
          className="h-11 gap-2"
          type="button"
          disabled
          title="Coming soon"
        >
          <Github className="h-4 w-4" /> GitHub
        </Button>
        <Button
          variant="outline"
          className="h-11 gap-2"
          type="button"
          disabled
          title="Coming soon"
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
    </AuthShell>
  );
};

export default SignUp;