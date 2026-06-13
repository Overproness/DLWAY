"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthShell } from "@/components/auth/AuthShell";
import { ArrowRight, Github, Chrome } from "lucide-react";

const SignUp = () => {
  const router = useRouter();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    router.push("/studio");
  };

  return (
    <AuthShell>
      <h1 className="font-display text-2xl font-bold tracking-tight mb-2">Create your account</h1>
      <p className="text-muted-foreground mb-8">Start building models in your browser — free.</p>

      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="space-y-2">
          <Label htmlFor="name">Full name</Label>
          <Input id="name" autoComplete="name" placeholder="Ada Lovelace" className="h-11" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="email" placeholder="you@example.com" className="h-11" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="password">Password</Label>
          <Input id="password" type="password" autoComplete="new-password" placeholder="••••••••" className="h-11" />
        </div>
        <Button type="submit" className="w-full h-11 gap-2">
          Create account <ArrowRight className="h-4 w-4" />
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
        Already have an account?{" "}
        <Link href="/login" className="text-primary hover:underline font-medium">Sign in</Link>
      </p>
    </AuthShell>
  );
};

export default SignUp;
