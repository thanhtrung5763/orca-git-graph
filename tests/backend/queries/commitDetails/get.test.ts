import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { simpleGit } from "simple-git";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { commitDetails } from "@/backend/queries/commitDetails";

import { git, makeRepo } from "@tests/backend/helpers";

let repo: string;
let commitHash: string;

beforeAll(() => {
  repo = makeRepo();
  commitHash = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo }).toString().trim();
});

afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

describe("commitDetails", () => {
  it("returns commit details with expected fields", async () => {
    const result = await commitDetails(simpleGit(repo), {
      commitHash,
      dateType: "Author Date"
    });
    expect(result).toEqual({
      commitDetails: {
        hash: commitHash,
        parents: expect.any(Array),
        author: expect.any(String),
        email: expect.any(String),
        date: expect.any(Number),
        committer: expect.any(String),
        body: expect.any(String),
        fileChanges: expect.any(Array)
      }
    });
    expect(result.commitDetails!.date).toBeGreaterThan(0);
  });

  it("returns file changes for the initial commit", async () => {
    const result = await commitDetails(simpleGit(repo), { commitHash, dateType: "Author Date" });
    expect(result.commitDetails).not.toBeNull();
    expect(result.commitDetails!.fileChanges.length).toBeGreaterThan(0);
  });

  it("returns commitDetails: null for an invalid commit hash", async () => {
    const result = await commitDetails(simpleGit(repo), {
      commitHash: "deadbeef1234",
      dateType: "Author Date"
    });
    expect(result).toEqual({ commitDetails: null });
  });

  it("includes additions and deletions for a modified file", async () => {
    const repo2 = makeRepo();
    try {
      fs.writeFileSync(path.join(repo2, "f"), "modified content");
      git(["add", "."], repo2);
      git(["commit", "-m", "mod"], repo2);
      const hash = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo2 }).toString().trim();

      const result = await commitDetails(simpleGit(repo2), {
        commitHash: hash,
        dateType: "Author Date"
      });
      expect(result.commitDetails).not.toBeNull();
      const changed = result.commitDetails!.fileChanges.find((f) => f.newFilePath === "f");
      expect(changed).toBeDefined();
      expect(changed!.additions).toEqual(expect.any(Number));
      expect(changed!.deletions).toEqual(expect.any(Number));
    } finally {
      fs.rmSync(repo2, { recursive: true, force: true });
    }
  });

  it("gives no line counts for a binary file, so the answer stays valid JSON", async () => {
    const repo2 = makeRepo();
    try {
      fs.writeFileSync(path.join(repo2, "blob.bin"), Buffer.from([0, 1, 2, 0, 255, 0, 3]));
      git(["add", "."], repo2);
      git(["commit", "-m", "binary"], repo2);
      const hash = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo2 }).toString().trim();

      const result = await commitDetails(simpleGit(repo2), {
        commitHash: hash,
        dateType: "Author Date"
      });
      const changed = result.commitDetails!.fileChanges.find((f) => f.newFilePath === "blob.bin");
      expect(changed).toMatchObject({ additions: null, deletions: null });
      expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    } finally {
      fs.rmSync(repo2, { recursive: true, force: true });
    }
  });

  it("uses commit date when dateType is Commit Date", async () => {
    const result = await commitDetails(simpleGit(repo), { commitHash, dateType: "Commit Date" });
    expect(result).toEqual({
      commitDetails: {
        hash: commitHash,
        parents: expect.any(Array),
        author: expect.any(String),
        email: expect.any(String),
        date: expect.any(Number),
        committer: expect.any(String),
        body: expect.any(String),
        fileChanges: expect.any(Array)
      }
    });
    expect(result.commitDetails!.date).toBeGreaterThan(0);
  });

  it("body contains the commit message", async () => {
    const result = await commitDetails(simpleGit(repo), { commitHash, dateType: "Author Date" });
    expect(result.commitDetails!.body).toContain("init");
  });

  it("lists the changes of a stash against its base commit only", async () => {
    const stashRepo = makeRepo();
    try {
      fs.writeFileSync(path.join(stashRepo, "f"), "changed");
      fs.writeFileSync(path.join(stashRepo, "new"), "untracked");
      git(["add", "f"], stashRepo);
      git(["stash", "push", "--include-untracked"], stashRepo);
      const rev = (name: string) =>
        cp.execFileSync("git", ["rev-parse", name], { cwd: stashRepo }).toString().trim();

      const result = await commitDetails(simpleGit(stashRepo), {
        commitHash: rev("stash@{0}"),
        dateType: "Author Date"
      });

      expect(result.commitDetails?.parents).toEqual([rev("HEAD")]);
      expect(result.commitDetails?.fileChanges).toEqual([
        { oldFilePath: "f", newFilePath: "f", type: "M", additions: 1, deletions: 1 }
      ]);
    } finally {
      fs.rmSync(stashRepo, { recursive: true, force: true });
    }
  });
});
