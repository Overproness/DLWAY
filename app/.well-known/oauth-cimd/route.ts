import { HF_CALLBACK_PATH, HF_CIMD_PATH, HF_SIGNIN_SCOPES } from "@/lib/huggingface/oauthConfig";

// The metadata document Hugging Face reads in place of an app registered by hand ("Client ID Metadata Documents",
// https://huggingface.co/docs/hub/oauth). The address of this document is the client id, so a copy of DLWAY at any https address works the same way.
// It is public and holds no secret: the sign-in is secured by PKCE, not by a client secret.

export const dynamic = "force-dynamic";

/** This site's own address, as the person who asked sees it (a proxy in front of the server may hide it from `request.url`). */
function originOf(request: Request): string {
  const forwardedHost = request.headers.get("x-forwarded-host");
  const host = (forwardedHost ?? request.headers.get("host") ?? new URL(request.url).host).split(",")[0].trim();
  const protocol = (request.headers.get("x-forwarded-proto") ?? new URL(request.url).protocol.replace(":", "")).split(",")[0].trim();
  return `${protocol}://${host}`;
}

export function GET(request: Request): Response {
  const origin = originOf(request);
  return Response.json(
    {
      client_id: `${origin}${HF_CIMD_PATH}`,
      client_name: "DLWAY",
      client_uri: origin,
      logo_uri: `${origin}/icon.svg`,
      redirect_uris: [`${origin}${HF_CALLBACK_PATH}`],
      scope: HF_SIGNIN_SCOPES,
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    { headers: { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" } },
  );
}
