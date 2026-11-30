// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { acknowledgeRelay, acknowledgedRelay, checkRelay, GitRelayNeedsChoice, PUBLIC_TEST_RELAY, relayAddressProblem, relayForRemote } from "@/lib/git-relay";
import { getGitHubCredentials } from "@/lib/account-store";

afterEach(() => localStorage.clear());

describe("git relay", () => {
  it("sets no relay by default", () => {
    expect(getGitHubCredentials().corsProxy).toBe("");
    expect(checkRelay(getGitHubCredentials().corsProxy, null)).toEqual({ kind: "none" });
  });

  it("asks before the old silent default is used, and remembers the answer for that relay only", () => {
    expect(checkRelay(PUBLIC_TEST_RELAY, null)).toEqual({ kind: "confirm", relay: PUBLIC_TEST_RELAY, host: "cors.isomorphic-git.org", publicTestRelay: true });
    acknowledgeRelay(`${PUBLIC_TEST_RELAY}/`);
    expect(acknowledgedRelay()).toBe(PUBLIC_TEST_RELAY);
    expect(relayForRemote(PUBLIC_TEST_RELAY)).toBe(PUBLIC_TEST_RELAY);
    // A different relay is a new question.
    expect(() => relayForRemote("https://relay.example.com")).toThrow(GitRelayNeedsChoice);
  });

  it("stops a clone, pull or push with the question when nothing is agreed", () => {
    try {
      relayForRemote("", null);
      throw new Error("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(GitRelayNeedsChoice);
      expect((error as GitRelayNeedsChoice).check.kind).toBe("none");
    }
  });

  it("accepts https relays and local ones only", () => {
    expect(relayAddressProblem("https://relay.example.com")).toBeNull();
    expect(relayAddressProblem("http://localhost:9999")).toBeNull();
    expect(relayAddressProblem("http://relay.example.com")).toMatch(/https/);
    expect(relayAddressProblem("not a url")).toMatch(/web address/);
    expect(relayAddressProblem("")).toBeNull();
  });
});
