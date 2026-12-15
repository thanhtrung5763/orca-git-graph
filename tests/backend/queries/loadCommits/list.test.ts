import * as fs from "node:fs";
import * as path from "node:path";

import { simpleGit } from "simple-git";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadCommits } from "@/backend/queries/loadCommits";

import { git, makeRepo } from "@tests/backend/helpers";

let repo: string;
let repoWithRemote: string;
let remoteRepo: string;

beforeAll(() => {
  repo = makeRepo();
  fs.writeFileSync(path.join(repo, "f2"), "y");
  git(["add", "."], repo);
  git(["commit", "-m", "second"], repo);

  remoteRepo = makeRepo();
  repoWithRemote = makeRepo();
  git(["remote", "add", "origin", remoteRepo], repoWithRemote);
  git(["fetch", "origin"], repoWithRemote);
});

afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(repoWithRemote, { recursive: true, force: true });
  fs.rmSync(remoteRepo, { recursive: true, force: true });
});

describe("loadCommits", () => {
  it("returns commits with expected fields", async () => {
    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false
    });
    expect(result).toEqual({
      commits: expect.any(Array),
      head: expect.any(String),
      moreCommitsAvailable: false,
      hard: false,
      uncommittedChanges: 0
    });
    expect(result.commits.length).toBeGreaterThan(0);
    expect(result.commits[0]).toEqual({
      hash: expect.any(String),
      parentHashes: expect.any(Array),
      author: expect.any(String),
      email: expect.any(String),
      date: expect.any(Number),
      message: expect.any(String),
      refs: expect.any(Array)
    });
  });

  it("keeps history after a commit whose subject contains a carriage return", async () => {
    const crRepo = makeRepo();
    try {
      git(["commit", "--allow-empty", "-m", "carriage\rreturn"], crRepo);
      git(["commit", "--allow-empty", "-m", "after"], crRepo);

      const result = await loadCommits(simpleGit(crRepo), {
        branchName: "main",
        maxCommits: 300,
        showRemoteBranches: false,
        hard: false,
        dateType: "Author Date",
        showUncommittedChanges: false
      });

      expect(result.commits.map((commit) => commit.message)).toEqual([
        "after",
        "carriage\rreturn",
        "init"
      ]);
    } finally {
      fs.rmSync(crRepo, { recursive: true, force: true });
    }
  });

  it("attaches HEAD ref to the current commit and sets head correctly", async () => {
    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false
    });
    expect(result.head).not.toBeNull();
    const headCommit = result.commits.find((c) => c.hash === result.head);
    expect(headCommit).toBeDefined();
    expect(headCommit!.refs.some((r) => r.type === "head")).toBe(true);
  });

  it("limits to maxCommits and sets moreCommitsAvailable: true", async () => {
    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 1,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false
    });
    expect(result).toEqual({
      commits: expect.any(Array),
      head: expect.any(String),
      moreCommitsAvailable: true,
      hard: false,
      uncommittedChanges: 0
    });
    expect(result.commits.length).toBe(1);
  });

  it("moreCommitsAvailable is false when all commits fit", async () => {
    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false
    });
    expect(result).toEqual({
      commits: expect.any(Array),
      head: expect.any(String),
      moreCommitsAvailable: false,
      hard: false,
      uncommittedChanges: 0
    });
  });

  it("filters commits to the given branch", async () => {
    const result = await loadCommits(simpleGit(repo), {
      branchName: "main",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false
    });
    expect(result.commits.length).toBeGreaterThan(0);
  });

  it("prepends uncommitted-changes commit when working tree is dirty", async () => {
    const dirtyRepo = makeRepo();
    try {
      fs.writeFileSync(path.join(dirtyRepo, "untracked"), "z");
      const result = await loadCommits(simpleGit(dirtyRepo), {
        branchName: "",
        maxCommits: 300,
        showRemoteBranches: false,
        hard: false,
        dateType: "Author Date",
        showUncommittedChanges: true
      });
      expect(result.commits[0]).toEqual({
        hash: "*",
        parentHashes: [result.head],
        author: "*",
        email: "",
        date: expect.any(Number),
        message: "",
        refs: []
      });
      expect(result.uncommittedChanges).toBe(1);
    } finally {
      fs.rmSync(dirtyRepo, { recursive: true, force: true });
    }
  });

  it("does not prepend uncommitted-changes commit when showUncommittedChanges is false", async () => {
    const dirtyRepo = makeRepo();
    try {
      fs.writeFileSync(path.join(dirtyRepo, "untracked"), "z");
      const result = await loadCommits(simpleGit(dirtyRepo), {
        branchName: "",
        maxCommits: 300,
        showRemoteBranches: false,
        hard: false,
        dateType: "Author Date",
        showUncommittedChanges: false
      });
      const firstCommit = result.commits[0];
      expect(firstCommit).toBeDefined();
      expect(firstCommit?.hash).not.toBe("*");
    } finally {
      fs.rmSync(dirtyRepo, { recursive: true, force: true });
    }
  });

  it("does not include remote refs when showRemoteBranches is false", async () => {
    const result = await loadCommits(simpleGit(repoWithRemote), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date",
      showUncommittedChanges: false
    });
    const allRefs = result.commits.flatMap((c) => c.refs);
    expect(allRefs.every((r) => r.type !== "remote")).toBe(true);
  });

  it("uses commit date when dateType is Commit Date", async () => {
    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Commit Date",
      showUncommittedChanges: false
    });
    expect(result.commits.length).toBeGreaterThan(0);
    expect(result.commits[0]?.date).toBeGreaterThan(0);
  });

  it("passes hard flag through to the result", async () => {
    const result = await loadCommits(simpleGit(repo), {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: true,
      dateType: "Author Date",
      showUncommittedChanges: false
    });
    expect(result).toEqual({
      commits: expect.any(Array),
      head: expect.any(String),
      moreCommitsAvailable: false,
      hard: true,
      uncommittedChanges: 0
    });
  });

  describe("stashes", () => {
    const input = {
      branchName: "",
      maxCommits: 300,
      showRemoteBranches: false,
      hard: false,
      dateType: "Author Date" as const,
      showUncommittedChanges: false
    };

    it("shows a stash as a row above the commit it was made on", async () => {
      const stashRepo = makeRepo();
      try {
        fs.writeFileSync(path.join(stashRepo, "f"), "changed");
        fs.writeFileSync(path.join(stashRepo, "new"), "untracked");
        git(["stash", "push", "--include-untracked", "-m", "work in progress"], stashRepo);

        const result = await loadCommits(simpleGit(stashRepo), input);

        const [stash, base] = result.commits;
        expect(result.commits).toHaveLength(2);
        expect(stash?.message).toBe("On main: work in progress");
        expect(stash?.refs).toEqual([{ hash: stash?.hash, name: "stash@{0}", type: "stash" }]);
        // Only the first parent: the index and untracked commits are not history.
        expect(stash?.parentHashes).toEqual([base?.hash]);
      } finally {
        fs.rmSync(stashRepo, { recursive: true, force: true });
      }
    });

    it("keeps the uncommitted changes row on top", async () => {
      const stashRepo = makeRepo();
      try {
        fs.writeFileSync(path.join(stashRepo, "f"), "changed");
        git(["stash"], stashRepo);
        fs.writeFileSync(path.join(stashRepo, "f"), "changed again");

        const result = await loadCommits(simpleGit(stashRepo), {
          ...input,
          showUncommittedChanges: true
        });

        expect(result.commits.map((commit) => commit.hash)).toEqual([
          "*",
          expect.any(String),
          expect.any(String)
        ]);
        expect(result.commits[1]?.refs[0]?.type).toBe("stash");
      } finally {
        fs.rmSync(stashRepo, { recursive: true, force: true });
      }
    });

    it("lists every stash of one commit, the newest first", async () => {
      const stashRepo = makeRepo();
      try {
        fs.writeFileSync(path.join(stashRepo, "f"), "one");
        git(["stash"], stashRepo);
        fs.writeFileSync(path.join(stashRepo, "f"), "two");
        git(["stash"], stashRepo);

        const result = await loadCommits(simpleGit(stashRepo), input);

        expect(result.commits.flatMap((commit) => commit.refs.map((ref) => ref.name))).toEqual([
          "stash@{0}",
          "stash@{1}",
          "main"
        ]);
      } finally {
        fs.rmSync(stashRepo, { recursive: true, force: true });
      }
    });

    it("leaves out a stash whose base commit is not loaded", async () => {
      const stashRepo = makeRepo();
      try {
        fs.writeFileSync(path.join(stashRepo, "f"), "changed");
        git(["stash"], stashRepo);
        git(["commit", "--allow-empty", "-m", "newer"], stashRepo);
        git(["commit", "--allow-empty", "-m", "newest"], stashRepo);

        const result = await loadCommits(simpleGit(stashRepo), { ...input, maxCommits: 2 });

        expect(result.commits.map((commit) => commit.message)).toEqual(["newest", "newer"]);
      } finally {
        fs.rmSync(stashRepo, { recursive: true, force: true });
      }
    });
  });
});
