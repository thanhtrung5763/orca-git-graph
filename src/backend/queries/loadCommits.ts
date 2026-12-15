import type { SimpleGit } from "simple-git";

import { listStashes, type GitStash } from "@/backend/queries/stashes";
import type {
  DateType,
  GitCommitNode,
  GitLogEntry,
  GitRefData,
  QueryResult
} from "@/backend/types";

const gitLogSeparator = "XX7Nal-YARtTpjCikii9nJxER19D6diSyk-AWkPb";

/**
 * `git log --format` writes one record per line, and a commit subject may itself contain a carriage
 * return. Splitting on `\r` too would cut that subject in half and lose every commit after it, so
 * only `\n` ends a record; a trailing `\r` is the Windows line ending.
 */
function outputLines(stdout: string): string[] {
  return stdout.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

type LoadCommitsInput = {
  branchName: string;
  maxCommits: number;
  showRemoteBranches: boolean;
  hard: boolean;
  dateType: DateType;
  showUncommittedChanges: boolean;
};

async function getRefs(git: SimpleGit, showRemoteBranches: boolean): Promise<GitRefData> {
  try {
    const args = ["show-ref"];
    if (!showRemoteBranches) {
      args.push("--heads", "--tags");
    }
    args.push("-d", "--head");
    const stdout = await git.raw(args);
    const refData: GitRefData = { head: null, refs: [] };
    const lines = outputLines(stdout);
    for (const line of lines) {
      const parts = line.split(" ");
      if (parts.length < 2) {
        continue;
      }
      const hash = parts.shift()!;
      const ref = parts.join(" ");
      if (ref.startsWith("refs/heads/")) {
        refData.refs.push({ hash, name: ref.substring(11), type: "head" });
      } else if (ref.startsWith("refs/tags/")) {
        refData.refs.push({
          hash,
          name: ref.endsWith("^{}") ? ref.substring(10, ref.length - 3) : ref.substring(10),
          type: "tag"
        });
      } else if (ref.startsWith("refs/remotes/")) {
        refData.refs.push({ hash, name: ref.substring(13), type: "remote" });
      } else if (ref === "HEAD") {
        refData.head = hash;
      }
    }
    return refData;
  } catch {
    return { head: null, refs: [] };
  }
}

async function getLog(
  git: SimpleGit,
  branch: string,
  maxCommits: number,
  showRemoteBranches: boolean,
  dateType: DateType
): Promise<GitLogEntry[]> {
  const dateField = dateType === "Author Date" ? "%at" : "%ct";
  const format = ["%H", "%P", "%an", "%ae", dateField, "%s"].join(gitLogSeparator);
  const args = ["log", `--max-count=${maxCommits}`, `--format=${format}`, "--date-order"];
  if (branch !== "") {
    args.push(branch);
  } else {
    args.push("--branches", "--tags");
    if (showRemoteBranches) {
      args.push("--remotes");
    }
  }
  try {
    const stdout = await git.raw(args);
    const lines = outputLines(stdout);
    const commits: GitLogEntry[] = [];
    for (const line of lines) {
      const [hash, parents, author, email, date, message, ...extraFields] =
        line.split(gitLogSeparator);
      if (
        hash === undefined ||
        parents === undefined ||
        author === undefined ||
        email === undefined ||
        date === undefined ||
        message === undefined ||
        extraFields.length > 0
      ) {
        // One unreadable record says nothing about the rest of the history.
        continue;
      }
      commits.push({
        hash,
        parentHashes: parents.split(" "),
        author,
        email,
        date: parseInt(date),
        message
      });
    }
    return commits;
  } catch {
    return [];
  }
}

async function countUnsavedChanges(git: SimpleGit) {
  try {
    const status = await git.status();
    return status.files.length;
  } catch {
    return 0;
  }
}

/**
 * Put each stash just above the commit it was made on, and no higher than its date allows so the
 * rows stay in date order. A stash whose base commit is not loaded is left out: it would hang in the
 * graph with nothing to join. `from` keeps the uncommitted changes row on top.
 */
function insertStashes(commits: GitLogEntry[], stashes: GitStash[], from: number) {
  for (const stash of stashes) {
    const base = commits.findIndex((commit) => commit.hash === stash.parentHashes[0]);
    if (base === -1) {
      continue;
    }
    let position = from;
    while (position < base && (commits[position]?.date ?? 0) >= stash.date) {
      position++;
    }
    commits.splice(position, 0, stash);
  }
}

/** `repo` and `branchName` are echoed back by the message layer, not by the query. */
type LoadCommitsResult = Omit<QueryResult<"loadCommits">, "repo" | "branchName">;

export async function loadCommits(
  git: SimpleGit,
  input: LoadCommitsInput
): Promise<LoadCommitsResult> {
  const { branchName, maxCommits, showRemoteBranches, hard, dateType, showUncommittedChanges } =
    input;

  const [rawCommits, refData] = await Promise.all([
    getLog(git, branchName, maxCommits + 1, showRemoteBranches, dateType),
    getRefs(git, showRemoteBranches)
  ]);

  let commits = rawCommits;
  const moreCommitsAvailable = commits.length === maxCommits + 1;
  if (moreCommitsAvailable) {
    commits = commits.slice(0, -1);
  }

  let uncommittedChanges = 0;
  if (refData.head !== null && showUncommittedChanges) {
    for (const commit of commits) {
      if (refData.head === commit.hash) {
        uncommittedChanges = await countUnsavedChanges(git);
        if (uncommittedChanges > 0) {
          // The webview names this row, so that the name is localized.
          commits.unshift({
            hash: "*",
            parentHashes: [refData.head],
            author: "*",
            email: "",
            date: Math.round(new Date().getTime() / 1000),
            message: ""
          });
        }
        break;
      }
    }
  }

  const stashes = await listStashes(git, dateType);
  insertStashes(commits, stashes, commits[0]?.hash === "*" ? 1 : 0);

  const commitNodes: GitCommitNode[] = [];
  const commitLookup: { [hash: string]: number } = {};
  for (const [i, commit] of commits.entries()) {
    commitLookup[commit.hash] = i;
    commitNodes.push({
      hash: commit.hash,
      parentHashes: commit.parentHashes,
      author: commit.author,
      email: commit.email,
      date: commit.date,
      message: commit.message,
      refs: []
    });
  }
  for (const ref of refData.refs) {
    const commitIndex = commitLookup[ref.hash];
    if (commitIndex !== undefined) {
      commitNodes[commitIndex]?.refs.push(ref);
    }
  }

  for (const stash of stashes) {
    const commitIndex = commitLookup[stash.hash];
    if (commitIndex !== undefined) {
      commitNodes[commitIndex]?.refs.push({ hash: stash.hash, name: stash.name, type: "stash" });
    }
  }

  return {
    commits: commitNodes,
    head: refData.head,
    moreCommitsAvailable,
    hard,
    uncommittedChanges
  };
}
