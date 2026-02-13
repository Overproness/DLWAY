import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useTheme } from "@/hooks/use-theme";
import { Mail, Lock, ArrowRight, Github, Chrome, Shield, Wifi, Server } from "lucide-react";

const Login = () => {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    navigate("/studio");
  };

  return (
    <div className="min-h-screen bg-background flex">
      {/* Left - Form */}
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="w-full max-w-md">
          <Link to="/" className="flex items-center gap-2 mb-8">
            <div className="h-8 w-8 rounded-lg bg-primary flex items-center justify-center">
              <span className="text-primary-foreground font-bold text-sm font-mono">AI</span>
            </div>
            <span className="text-lg font-semibold">AI Studio</span>
          </Link>

          <h1 className="text-2xl font-bold mb-2">Access your neural workspace</h1>
          <p className="text-muted-foreground mb-8">Sign in to continue to AI Studio</p>

          <form onSubmit={handleLogin} className="space-y-4">
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                type="email"
                placeholder="Email address"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="pl-10 h-11"
              />
            </div>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                type="password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pl-10 h-11"
              />
            </div>
            <Button type="submit" className="w-full h-11 bg-primary text-primary-foreground hover:bg-primary/90 gap-2">
              Sign In <ArrowRight className="h-4 w-4" />
            </Button>
          </form>

          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-border" />
            </div>
            <div className="relative flex justify-center">
              <span className="bg-background px-3 text-xs text-muted-foreground">Or continue with</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Button variant="outline" className="h-11 gap-2" onClick={() => navigate("/studio")}>
              <Github className="h-4 w-4" /> GitHub
            </Button>
            <Button variant="outline" className="h-11 gap-2" onClick={() => navigate("/studio")}>
              <Chrome className="h-4 w-4" /> Google
            </Button>
          </div>

          <p className="text-center text-sm text-muted-foreground mt-8">
            Don't have an account?{" "}
            <Link to="/signup" className="text-primary hover:underline">Sign up now</Link>
          </p>
        </div>
      </div>

      {/* Right - Visualization */}
      <div className="hidden lg:flex flex-1 items-center justify-center bg-muted/30 border-l border-border relative overflow-hidden">
        <div className="relative w-80 h-80">
          {/* Neural network nodes */}
          {[...Array(12)].map((_, i) => {
            const angle = (i / 12) * Math.PI * 2;
            const r = 120;
            const x = Math.cos(angle) * r + 160;
            const y = Math.sin(angle) * r + 160;
            return (
              <div
                key={i}
                className="absolute h-4 w-4 rounded-full bg-primary/30 animate-pulse-glow"
                style={{
                  left: `${x}px`,
                  top: `${y}px`,
                  animationDelay: `${i * 0.15}s`,
                }}
              />
            );
          })}
          {[...Array(6)].map((_, i) => {
            const angle = (i / 6) * Math.PI * 2;
            const r = 60;
            const x = Math.cos(angle) * r + 160;
            const y = Math.sin(angle) * r + 160;
            return (
              <div
                key={`inner-${i}`}
                className="absolute h-6 w-6 rounded-full bg-primary/50 animate-pulse-glow"
                style={{
                  left: `${x}px`,
                  top: `${y}px`,
                  animationDelay: `${i * 0.25}s`,
                }}
              />
            );
          })}
          <div className="absolute left-[152px] top-[152px] h-8 w-8 rounded-full bg-primary glow-primary" />
        </div>

        {/* Metadata cards */}
        <div className="absolute top-6 right-6 space-y-2 text-xs font-mono text-muted-foreground">
          <div className="flex items-center gap-2"><span className="text-muted-foreground/50">ID</span> sess_7x9k2m</div>
          <div className="flex items-center gap-2"><span className="text-muted-foreground/50">Latency</span> 12ms</div>
          <div className="flex items-center gap-2"><span className="text-muted-foreground/50">Encryption</span> AES-256</div>
          <div className="flex items-center gap-2"><span className="text-muted-foreground/50">Zone</span> us-east-1</div>
        </div>

        <Card className="absolute bottom-6 right-6 px-4 py-3 flex items-center gap-3">
          <Shield className="h-4 w-4 text-primary" />
          <div>
            <div className="text-xs font-semibold">OPERATIONAL</div>
            <div className="text-xs text-muted-foreground">All systems running</div>
          </div>
        </Card>
      </div>
    </div>
  );
};

export default Login;
