// Proves to Microsoft that this domain is the publisher's, so the app registration can name it as its publisher domain (Entra admin center → Branding). It names only the public client id;
// without one set up there is nothing to prove, and the address does not exist.

export const dynamic = "force-dynamic";

export function GET(): Response {
  const clientId = (process.env.NEXT_PUBLIC_MS_CLIENT_ID ?? "").trim();
  if (!clientId) return new Response("Not found", { status: 404 });
  return Response.json({ associatedApplications: [{ applicationId: clientId }] }, { headers: { "Cache-Control": "public, max-age=300" } });
}
