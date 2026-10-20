// The Copilot routes (chat, agent, web fetch, web search) are DLWAY's own server and require the signed-in account's access token as a Bearer — they proxy to a model provider with the key
// the browser sends, and must not be open to anyone. Every call to them goes through here. Without a session there is no token, the route answers 401, and `signInMessage` says what to do.

import { useAccountStore } from "@/lib/account-store";
import { getActiveProjectId } from "@/lib/project-store";

/** The Authorization header for a Copilot route, or nothing when nobody is signed in. */
export async function copilotAuthHeaders(): Promise<Record<string, string>> {
  const token = await useAccountStore.getState().getValidToken();
  const projectId = getActiveProjectId();
  return token ? { Authorization: `Bearer ${token}`, ...(projectId ? { "X-Studio-Project": projectId } : {}) } : {};
}

export const SIGN_IN_MESSAGE = "Sign in to DLWAY to use Copilot. Its requests go through your DLWAY account.";
