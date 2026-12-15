import type { SimpleGit } from "simple-git";

import type { DateType, GitLogEntry } from "@/backend/types";

const separator = "XX7Nal-YARtTpjCikii9nJxER19D6diSyk-AWkPb";

export type GitStash = GitLogEntry & {
  /** The name `git stash` knows it by, such as `stash@{0}`. */
  name: string;
};

/**
 * The stashes, newest first. A stash is a commit on top of the commit that was checked out when it
 * was made; its other parents hold the index and the untracked files, which are not history, so
 * only the first parent is kept.
 */
export async function listStashes(git: SimpleGit, dateType: DateType): Promise<GitStash[]> {
  const dateField = dateType === "Author Date" ? "%at" : "%ct";
  const format = ["%H", "%P", "%an", "%ae", dateField, "%gd", "%s"].join(separator);
  let stdout: string;
  try {
    stdout = await git.raw(["stash", "list", `--format=${format}`]);
  } catch {
    return [];
  }

  const stashes: GitStash[] = [];
  for (const line of stdout.split("\n")) {
    const [hash, parents, author, email, date, name, message, ...extraFields] = line
      .replace(/\r$/, "")
      .split(separator);
    const base = parents?.split(" ")[0];
    if (
      hash === undefined ||
      base === undefined ||
      base === "" ||
      author === undefined ||
      email === undefined ||
      date === undefined ||
      name === undefined ||
      message === undefined ||
      extraFields.length > 0
    ) {
      continue;
    }
    stashes.push({
      hash,
      parentHashes: [base],
      author,
      email,
      date: parseInt(date),
      name,
      message
    });
  }
  return stashes;
}
