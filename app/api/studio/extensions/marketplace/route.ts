import { NextRequest } from "next/server";

export const runtime = "nodejs";

const MARKETPLACE_URL =
  "https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery";

function assetUrl(version: any, assetType: string): string | undefined {
  const file = version?.files?.find((item: any) => item.assetType === assetType);
  return file?.source;
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q")?.trim() || "python";

  let response: Response;
  try {
    response = await fetch(MARKETPLACE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json;api-version=7.2-preview.1",
      },
      body: JSON.stringify({
        filters: [
          {
            criteria: [
              { filterType: 8, value: "Microsoft.VisualStudio.Code" },
              { filterType: 10, value: query },
            ],
            pageNumber: 1,
            pageSize: 20,
            sortBy: 0,
            sortOrder: 0,
          },
        ],
        flags: 914,
      }),
      next: { revalidate: 300 },
    });
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Marketplace request failed",
      },
      { status: 502 },
    );
  }

  if (!response.ok) {
    return Response.json(
      { error: `Marketplace query failed: ${response.status}` },
      { status: response.status },
    );
  }

  const payload = await response.json();
  const extensions = (payload.results?.[0]?.extensions || []).map((ext: any) => {
    const version = ext.versions?.[0];
    const publisherName = ext.publisher?.publisherName || ext.publisher?.displayName || "unknown";
    const extensionName = ext.extensionName || ext.displayName;
    const installCount =
      ext.statistics?.find((stat: any) => stat.statisticName === "install")
        ?.value || 0;
    const marketplaceUrl =
      ext.url ||
      `https://marketplace.visualstudio.com/items?itemName=${publisherName}.${extensionName}`;

    return {
      id: `vscode:${publisherName}.${extensionName}`,
      name: ext.displayName || extensionName,
      publisher: ext.publisher?.displayName || publisherName,
      description: ext.shortDescription || "VS Code Marketplace extension",
      version: version?.version || "latest",
      category: "Other",
      tags: [
        "vscode",
        ...(ext.categories || []),
        ...String(ext.tags || "")
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean)
          .slice(0, 8),
      ],
      kind: "marketplace",
      source: "vscode-marketplace",
      readme:
        "Installed from the VS Code Marketplace. DLWAY can manage this listing, but arbitrary VS Code extension code is not executed in the browser unless a compatible adapter exists.",
      marketplaceUrl,
      downloadUrl: assetUrl(
        version,
        "Microsoft.VisualStudio.Services.VSIXPackage",
      ),
      installCount,
      iconUrl: assetUrl(version, "Microsoft.VisualStudio.Services.Icons.Default"),
    };
  });

  return Response.json({ extensions });
}
