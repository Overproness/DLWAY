"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAccountStore } from "@/lib/account-store";
interface Member { userId: string; email?: string; role: "owner" | "admin" | "member"; }
export function AiOrganizationMembers({ owner }: { owner: boolean }) {
  const [members, setMembers] = useState<Member[] | null>(null), [email, setEmail] = useState(""), [role, setRole] = useState("member"), [message, setMessage] = useState(""), [busy, setBusy] = useState(false);
  const load = async () => {
    const token = await useAccountStore.getState().getValidToken();
    const response = await fetch("/api/studio/ai/policy/members", { headers: { Authorization: `Bearer ${token}` } });
    const result = await response.json(); if (!response.ok) throw new Error(result.message ?? "Could not load members."); setMembers(result.members);
  };
  const change = async (address: string, nextRole: string | null) => {
    setBusy(true); setMessage("");
    try {
      const token = await useAccountStore.getState().getValidToken();
      const response = await fetch("/api/studio/ai/policy/members", { method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ email: address, role: nextRole }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.message ?? "Could not save membership.");
      setEmail(""); await load(); setMessage("Membership saved.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Membership could not be saved."); } finally { setBusy(false); }
  };
  return <div className="mt-6 border-t border-studio-border pt-5">
    <h4 className="text-sm font-medium">Organization members</h4>
    <p className="mt-1 text-xs text-muted-foreground">Add an existing Studio account. Owners manage administrators; installation operators manage owners.</p>
    <Button className="mt-3" size="sm" variant="outline" disabled={busy} onClick={() => { setBusy(true); void load().catch(error => setMessage(error.message)).finally(() => setBusy(false)); }}>Load members</Button>
    {members && <ul className="mt-3 divide-y divide-studio-border">{members.map(member => <li key={member.userId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"><span className="min-w-0 break-all">{member.email ?? member.userId} · {member.role}</span>{member.email && member.role !== "owner" && (owner || member.role === "member") && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void change(member.email!, null)}>Remove</Button>}</li>)}</ul>}
    <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void change(email, role); }}>
      <label className="min-w-0 flex-1 text-xs">Account email<input type="email" required maxLength={254} className="mt-1 w-full rounded border border-studio-border bg-studio-bg p-2" value={email} onChange={event => setEmail(event.target.value)} /></label>
      <label className="text-xs">Role<select className="mt-1 block rounded border border-studio-border bg-studio-bg p-2" value={role} onChange={event => setRole(event.target.value)}><option value="member">Member</option>{owner && <option value="admin">Admin</option>}</select></label><Button size="sm" disabled={busy}>Save member</Button>
    </form>
    {message && <p role="status" className="mt-3 text-xs text-muted-foreground">{message}</p>}
  </div>;
}
