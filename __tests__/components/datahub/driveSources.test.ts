// @vitest-environment jsdom
// The Google Drive and OneDrive steps of the Add-data wizard, rendered for real (React, the real account store over fake IndexedDB, the real Drive and Graph calls against fakes) and driven
// as a person would. Only what needs Google or Microsoft themselves is stood in for: the sign-in windows and Google's picker.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeGoogleDrive, FakeGraph, text as bytes } from "../../helpers/fakeDrive";
import type { DriveImportJobInput } from "../../../lib/cloudDrive/importJob";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHEET = "application/vnd.google-apps.spreadsheet";

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("@/lib/cloudDrive/google/auth");
  vi.doUnmock("@/lib/cloudDrive/google/picker");
  vi.doUnmock("@/lib/cloudDrive/microsoft/msal");
});

const page = () => document.body.textContent ?? "";
const button = (label: RegExp) => Array.from(document.body.querySelectorAll("button")).find((b) => label.test(b.textContent ?? "") || label.test(b.getAttribute("aria-label") ?? "")) as HTMLButtonElement | undefined;
const checkbox = (rowText: string) => Array.from(document.body.querySelectorAll("label, div")).filter((e) => e.textContent?.includes(rowText) && e.querySelector(":scope > input[type=checkbox]")).pop()?.querySelector("input[type=checkbox]") as HTMLInputElement | undefined;
async function click(target: HTMLElement | undefined | null) {
  expect(target, `the element to click (page says: ${page().slice(0, 400)})`).toBeTruthy();
  await act(async () => target!.click());
}
async function settle(until: () => boolean, what: string) {
  for (let i = 0; i < 100 && !until(); i++) await act(async () => new Promise((r) => setTimeout(r, 20)));
  expect(until(), `${what} (page says: ${page().slice(0, 600)})`).toBe(true);
}

async function signedIn(provider: "google" | "microsoft", label: string) {
  const accounts = await import("../../../lib/cloudDrive/accounts");
  await accounts.saveDriveAccount({ id: `${provider}:a`, provider, label, providerUserId: "a", remember: true, createdAt: 1, lastUsedAt: 1 });
}

describe("the Google Drive step", () => {
  const setUp = (drive: FakeGoogleDrive, docs: { id: string; name: string }[]) => {
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID", "client");
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_DRIVE_API_KEY", "key");
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_DRIVE_APP_ID", "123");
    vi.stubGlobal("fetch", drive.fetch);
    vi.doMock("@/lib/cloudDrive/google/auth", () => ({
      prepareGoogleSignIn: async () => {},
      googleToken: async () => drive.token,
      signInGoogle: vi.fn(),
      disconnectGoogle: vi.fn(async () => ({ revoked: false })),
    }));
    vi.doMock("@/lib/cloudDrive/google/picker", () => ({ prepareGooglePicker: async () => {}, openGooglePicker: vi.fn(async () => docs) }));
  };

  it("says why it can't be used when it isn't set up", async () => {
    const { GoogleDriveSource } = await import("../../../components/studio/datahub/wizard/GoogleDriveSource");
    await act(async () => root.render(createElement(GoogleDriveSource, { onImport: async () => {} })));
    expect(page()).toContain("is not set up on this copy of DLWAY");
    expect(button(/Sign in with Google/)).toBeUndefined();
  });

  it("offers sign-in, saying that only chosen files are seen", async () => {
    setUp(new FakeGoogleDrive(), []);
    const { GoogleDriveSource } = await import("../../../components/studio/datahub/wizard/GoogleDriveSource");
    await act(async () => root.render(createElement(GoogleDriveSource, { onImport: async () => {} })));
    await settle(() => !!button(/Sign in with Google/) && !button(/Sign in with Google/)!.disabled, "the sign-in button");
    expect(page()).toContain("can't see the rest of your Drive");
    expect(page()).toContain("Remember on this device");
  });

  it("lists what was chosen in Google's picker, with a format for a Sheet, and imports one job per file", async () => {
    const drive = new FakeGoogleDrive();
    drive.put({ id: "file-sales-01", name: "sales.csv", bytes: bytes("a\n1\n") });
    drive.put({ id: "sheet-budget-1", name: "Budget", mimeType: SHEET, revision: "t1" });
    drive.put({ id: "file-locked-1", name: "locked.csv", bytes: bytes("x"), canDownload: false });
    setUp(drive, [
      { id: "file-sales-01", name: "sales.csv" },
      { id: "sheet-budget-1", name: "Budget" },
      { id: "file-locked-1", name: "locked.csv" },
    ]);
    await signedIn("google", "person@example.com");
    const { GoogleDriveSource } = await import("../../../components/studio/datahub/wizard/GoogleDriveSource");
    const onImport = vi.fn<(inputs: DriveImportJobInput[]) => Promise<void>>(async () => {});
    await act(async () => root.render(createElement(GoogleDriveSource, { onImport })));
    await settle(() => !!button(/Choose from Google Drive/) && !button(/Choose from Google Drive/)!.disabled, "the picker button");

    await click(button(/Choose from Google Drive/));
    await settle(() => page().includes("Budget.xlsx"), "the picked files");
    expect(page()).toContain("turned off downloading");
    expect(document.querySelector('select[aria-label="Format for Budget"]')).toBeTruthy();

    await click(button(/Import 2 files/));
    await settle(() => onImport.mock.calls.length === 1, "the import");
    const inputs = onImport.mock.calls[0][0];
    expect(inputs.map((i) => [i.provider, i.layout, i.items[0].path, i.items[0].exportAs ? "export" : "file"])).toEqual([
      ["google", "single", "sales.csv", "file"],
      ["google", "single", "Budget.xlsx", "export"],
    ]);
    expect(JSON.stringify(inputs)).not.toContain(drive.token);
  });

  it("explains a folder link instead of opening the picker", async () => {
    setUp(new FakeGoogleDrive(), []);
    await signedIn("google", "person@example.com");
    const { GoogleDriveSource } = await import("../../../components/studio/datahub/wizard/GoogleDriveSource");
    await act(async () => root.render(createElement(GoogleDriveSource, { onImport: async () => {}, initialLink: "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp" })));
    await settle(() => !!button(/^Open$/) && !button(/^Open$/)!.disabled, "the open button");
    await click(button(/^Open$/));
    expect(page()).toContain("Folders can't be imported from Google Drive yet");
  });
});

describe("the OneDrive step", () => {
  const setUp = (graph: FakeGraph) => {
    vi.stubEnv("NEXT_PUBLIC_MS_CLIENT_ID", "client");
    vi.stubGlobal("fetch", graph.fetch);
    vi.doMock("@/lib/cloudDrive/microsoft/msal", () => ({
      MS_CALLBACK_PATH: "/oauth/callback/microsoft",
      prepareMicrosoftSignIn: async () => {},
      microsoftToken: async () => graph.token,
      signInMicrosoft: vi.fn(),
      disconnectMicrosoft: vi.fn(async () => {}),
    }));
  };

  it("browses folders page by page, takes a ticked folder whole and imports it as one dataset", async () => {
    const graph = new FakeGraph();
    graph.put({ id: "dir", name: "coco", folder: true });
    graph.put({ id: "a", name: "a.jpg", parent: "dir", bytes: bytes("a") });
    graph.put({ id: "b", name: "b.jpg", parent: "dir", bytes: bytes("bb") });
    graph.put({ id: "c", name: "c.jpg", parent: "dir", bytes: bytes("ccc") });
    graph.put({ id: "loose", name: "loose.csv", bytes: bytes("x\n1\n") });
    setUp(graph);
    await signedIn("microsoft", "person@example.com");
    const { OneDriveSource } = await import("../../../components/studio/datahub/wizard/OneDriveSource");
    const onImport = vi.fn<(inputs: DriveImportJobInput[]) => Promise<void>>(async () => {});
    await act(async () => root.render(createElement(OneDriveSource, { onImport })));
    await settle(() => page().includes("loose.csv"), "the listing");

    await click(checkbox("coco"));
    await settle(() => page().includes("3 files"), "the folder's files (listed over two pages)");
    await click(button(/Import 3 files/));
    await settle(() => onImport.mock.calls.length === 1, "the import");
    const [input] = onImport.mock.calls[0][0];
    expect(input).toMatchObject({ provider: "microsoft", layout: "folder", datasetName: "coco", folders: [{ id: "dir", path: "" }] });
    expect(input.items.map((i) => i.path).sort()).toEqual(["a.jpg", "b.jpg", "c.jpg"]);
    expect(JSON.stringify(input)).not.toContain(graph.token);
  });

  it("picks single files and unticks them again", async () => {
    const graph = new FakeGraph();
    graph.put({ id: "one", name: "one.csv", bytes: bytes("x\n1\n") });
    setUp(graph);
    await signedIn("microsoft", "person@example.com");
    const { OneDriveSource } = await import("../../../components/studio/datahub/wizard/OneDriveSource");
    await act(async () => root.render(createElement(OneDriveSource, { onImport: async () => {} })));
    await settle(() => page().includes("one.csv"), "the listing");
    await click(checkbox("one.csv"));
    expect(button(/Import 1 file/)).toBeTruthy();
    await click(checkbox("one.csv"));
    expect(page()).toContain("Nothing picked yet");
  });
});
