"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from 'next/navigation'
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthShell } from "@/components/auth/AuthShell";
import { ArrowRight, Github, Chrome } from "lucide-react";

const Login = () => {
  const router = useRouter()
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    router.push("/studio");
  };

  return (
    <AuthShell>
      <h1 className="font-display text-2xl font-bold tracking-tight mb-2">Welcome back</h1>
      <p className="text-muted-foreground mb-8">Sign in to continue to DLWAY.</p>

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
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <button type="button" className="text-xs text-primary hover:underline">
              Forgot password?
            </button>
          </div>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="h-11"
          />
        </div>
        <Button type="submit" className="w-full h-11 gap-2">
          Sign in <ArrowRight className="h-4 w-4" />
        </Button>
      </form>

      <div className="relative my-7">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-border" />
        </div>
        <div className="relative flex justify-center">
          <span className="bg-background px-3 text-xs text-muted-foreground">or continue with</span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Button variant="outline" className="h-11 gap-2" onClick={() => router.push("/studio")}>
          <Github className="h-4 w-4" /> GitHub
        </Button>
        <Button variant="outline" className="h-11 gap-2" onClick={() => router.push("/studio")}>
          <Chrome className="h-4 w-4" /> Google
        </Button>
      </div>

      <p className="text-center text-sm text-muted-foreground mt-8">
        New to DLWAY?{" "}
        <Link href="/signup" className="text-primary hover:underline font-medium">Create an account</Link>
      </p>
    </AuthShell>
  );
};

export default Login;
