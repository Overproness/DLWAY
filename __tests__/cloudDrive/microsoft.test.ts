// OneDrive's own edges: what Microsoft's errors mean for the person, what is inside a shared folder, and a folder taken whole that holds one file.

import { describe, expect, it } from "vitest";
import { listChildrenPage } from "@/lib/cloudDrive/microsoft/graph";
import { microsoftError } from "@/lib/cloudDrive/microsoft/msal";
import { toImportInputs, toPicked } from "@/lib/cloudDrive/selection";
import { FakeGraph, text } from "../helpers/fakeDrive";

describe("what Microsoft's sign-in errors mean", () => {
  it("tells apart a blocked window, a closed one, an organisation's approval, a missing consent and a run-out sign-in", () => {
    expect(microsoftError({ errorCode: "popup_window_error" }).kind).toBe("popup-blocked");
    expect(microsoftError({ errorCode: "user_cancelled" }).kind).toBe("cancelled");
    expect(microsoftError({ errorCode: "invalid_grant", errorMessage: "AADSTS90094: The grant requires admin permission." }).kind).toBe("admin-approval");
    expect(microsoftError({ errorCode: "invalid_request", errorMessage: "AADSTS50020: User account does not exist in tenant." }).kind).toBe("forbidden");
    expect(microsoftError({ name: "InteractionRequiredAuthError", errorCode: "invalid_grant", subError: "consent_required" }, "microsoft:a", true)).toMatchObject({ kind: "consent", reauth: { provider: "microsoft", accountId: "microsoft:a", shared: true } });
    expect(microsoftError({ name: "InteractionRequiredAuthError", errorCode: "invalid_grant" }, "microsoft:a")).toMatchObject({ kind: "auth", reauth: { accountId: "microsoft:a" } });
    expect(microsoftError({ errorCode: "no_network_connectivity" }).kind).toBe("network");
  });

  it("never repeats a token or a temporary address", () => {
    const error = microsoftError({ errorMessage: "failed eyJhbGciOiJSUzI1NiJ9.eyJhdWQiOiJncmFwaCJ9.c2lnbmF0dXJlLXRlc3Q at https://x-my.sharepoint.com/d?tempauth=SECRET" });
    expect(error.message).not.toMatch(/eyJhbGci|SECRET/);
  });
});

describe("a shared folder", () => {
  it("marks what is inside it as shared, so it is read with the wider permission", async () => {
    const graph = new FakeGraph();
    graph.put({ id: "dir", name: "theirs", folder: true });
    graph.put({ id: "f1", name: "a.csv", parent: "dir", bytes: text("a") });
    const options = { accountId: "microsoft:a", token: async () => graph.token, fetchImpl: graph.fetch };
    expect((await listChildrenPage({ id: "dir", driveId: "drive1", shared: true }, options)).items.map((i) => i.shared)).toEqual([true]);
    expect((await listChildrenPage({ id: "dir", driveId: "drive1" }, options)).items.map((i) => i.shared)).toEqual([undefined]);
  });
});

describe("a folder taken whole", () => {
  it("stays a folder dataset, and watched, while it holds one file", () => {
    const picked = [toPicked({ id: "f1", name: "a.csv", folder: false, size: 1, revision: "c1", modifiedTime: null }, "exports")];
    const account = { id: "microsoft:a", label: "a@example.com" };
    const [input] = toImportInputs(picked, { provider: "microsoft", account, layout: "folder", datasetName: "exports", folders: [{ id: "dir", path: "exports/" }] });
    expect(input).toMatchObject({ layout: "folder", folders: [{ id: "dir", path: "" }], items: [{ path: "a.csv" }] });
    // one file picked by itself is still imported as a file
    expect(toImportInputs(picked, { provider: "microsoft", account, layout: "folder", datasetName: "x" })[0].layout).toBe("single");
  });
});
