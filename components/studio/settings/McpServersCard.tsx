import { memo, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Plug, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { getServerAuth, saveServerAuth, connectServer, type StoredMCPServer } from "@/lib/copilot/mcp-client";

interface McpServersCardProps {
  mcpServers: StoredMCPServer[];
  onAdd: (name: string, url: string) => void;
  onRemove: (name: string) => void;
  onToggle: (name: string, enabled: boolean) => void;
}

export const McpServersCard = memo(function McpServersCard({ mcpServers, onAdd, onRemove, onToggle }: McpServersCardProps) {
  // Draft input state kept local — it's only read when Add is clicked, so lifting it to the
  // parent would re-render the entire Settings page (every other card) on every keystroke here.
  const [newName, setNewName] = useState("");
  const [newUrl, setNewUrl] = useState("");

  const handleAdd = () => {
    if (!newName.trim() || !newUrl.trim()) return;
    onAdd(newName.trim(), newUrl.trim());
    setNewName("");
    setNewUrl("");
  };

  const updateAuthToken = (name: string, token: string) => {
    saveServerAuth(name, { ...getServerAuth(name), token });
  };

  const testConnection = async (server: StoredMCPServer) => {
    const auth = getServerAuth(server.name);
    const info = await connectServer({
      name: server.name,
      transport: "sse",
      url: server.url,
      enabled: server.enabled,
      ...(auth.token ? { headers: { [auth.headerName || "Authorization"]: auth.token } } : {}),
    });
    if (info.status === "connected") toast.success(`Connected to "${server.name}": ${info.tools.length} tool(s) found.`);
    else if (info.status === "needs-auth") toast.error(`"${server.name}" needs authorization, add a token below.`);
    else toast.error(`Could not connect to "${server.name}": ${info.error ?? "unknown error"}`);
  };

  return (
    <Card className="p-6">
      <div className="flex items-center justify-between mb-5">
        <h3 className="text-sm font-semibold flex items-center gap-1.5">
          <Plug className="h-3.5 w-3.5" /> MCP Servers
        </h3>
      </div>
      <p className="text-xs text-muted-foreground mb-3">
        Connect external tool servers over SSE. Auth tokens are stored only in this browser, never in project files.
      </p>
      <div className="grid gap-2 mb-3">
        {mcpServers.length === 0 && <p className="text-xs text-muted-foreground italic">No servers configured.</p>}
        {mcpServers.map((server) => (
          <div key={server.name} className="rounded border border-studio-border bg-muted px-3 py-2 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-medium truncate">{server.name}</p>
                <p className="text-[10px] text-muted-foreground truncate">{server.url}</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Switch checked={server.enabled} onCheckedChange={(value) => onToggle(server.name, value)} />
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => testConnection(server)}>
                  <Plug className="h-3 w-3" />
                </Button>
                <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => onRemove(server.name)}>
                  <Trash2 className="h-3 w-3" />
                </Button>
              </div>
            </div>
            <input
              type="password"
              placeholder="Auth token (optional)"
              defaultValue={getServerAuth(server.name).token ?? ""}
              onBlur={(e) => updateAuthToken(server.name, e.target.value)}
              className="w-full h-7 rounded border border-studio-border bg-background px-2 text-[11px] outline-none focus:border-primary"
            />
          </div>
        ))}
      </div>
      <div className="grid sm:grid-cols-[1fr_2fr_auto] gap-2">
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Name"
          className="h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
        />
        <input
          value={newUrl}
          onChange={(e) => setNewUrl(e.target.value)}
          placeholder="https://server/sse"
          className="h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
        />
        <Button size="sm" className="h-8 text-xs" onClick={handleAdd}>
          Add
        </Button>
      </div>
    </Card>
  );
});
