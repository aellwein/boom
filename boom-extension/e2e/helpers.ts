// Helpers shared by the end-to-end specs: setup through the setup page, the
// first sync, reads of the bare remote, and clones that act as another machine.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, git, type BoomEnv } from "./fixtures";

export interface Bookmark {
  title: string;
  url: string;
}

/** Fills in the setup page and saves it. With "overwrite", the browser's bookmarks are replaced afterwards. */
export async function setup(
  boom: BoomEnv,
  { mode, initialSync }: { mode: "create" | "existing"; initialSync: "merge" | "overwrite" },
): Promise<void> {
  const page = await boom.openExtensionPage("setup.html");
  await expect(page.locator("#host-status")).toHaveText(/^Connected/);
  await page.getByLabel("Name", { exact: true }).fill("John Doe");
  await page.getByLabel("Email", { exact: true }).fill("john@example.com");
  await page.getByLabel("Folder", { exact: true }).fill(boom.repo);
  await page.getByLabel("Remote URL (optional)").fill(boom.remote);
  await page.locator(`input[name=repoMode][value=${mode}]`).check();
  await page.locator(`input[name=initialSync][value=${initialSync}]`).check();
  await page.getByRole("button", { name: "Save setup" }).click();
  await expect(page.locator("#message")).toHaveText("Setup saved.");

  if (initialSync === "overwrite") {
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#overwrite").click();
    await expect(page.locator("#message")).toHaveText(/^Replaced/);
  }
  await page.close();
}

/** Runs Sync now and waits until the first sync has built the bookmark id map. */
export async function firstSync(boom: BoomEnv): Promise<void> {
  await boom.syncNow();
  await expect
    .poll(() => boom.worker.evaluate(() => chrome.storage.local.get("idMap").then((r) => r.idMap !== undefined)))
    .toBe(true);
}

/** The branch the host pushes to, or undefined while the remote is empty. */
export function remoteBranch(boom: BoomEnv): string | undefined {
  const branches = git(["--git-dir", boom.remote, "for-each-ref", "--format=%(refname:short)", "refs/heads"]);
  return branches.split("\n")[0] || undefined;
}

/** True when the remote branch contains the text anywhere in its files. */
export function remoteContains(boom: BoomEnv, text: string): boolean {
  const branch = remoteBranch(boom);
  if (branch === undefined) return false;
  try {
    git(["--git-dir", boom.remote, "grep", "-q", "-F", text, branch]);
    return true;
  } catch {
    return false;
  }
}

/** Every file path on the remote branch. */
export function remoteFiles(boom: BoomEnv): string[] {
  const branch = remoteBranch(boom);
  if (branch === undefined) return [];
  return git(["--git-dir", boom.remote, "ls-tree", "-r", "--name-only", branch]).split("\n").filter(Boolean);
}

/** Number of browser bookmarks with this URL. */
export function countBookmarks(boom: BoomEnv, url: string): Promise<number> {
  return boom.worker.evaluate((u) => chrome.bookmarks.search({ url: u }).then((r) => r.length), url);
}

/** Creates a bookmark on the bookmark bar (root id "1") in Chrome. */
export function createBookmark(boom: BoomEnv, bookmark: Bookmark): Promise<void> {
  return boom.worker.evaluate(
    (b) => chrome.bookmarks.create({ parentId: "1", title: b.title, url: b.url }).then(() => undefined),
    bookmark,
  );
}

/**
 * Clones the remote into a new directory, the way another machine would. The
 * clone is created in its own temp directory, so it is never in the boom repo.
 */
export function cloneRemote(boom: BoomEnv): string {
  const branch = remoteBranch(boom);
  if (branch === undefined) throw new Error("the remote has no branch yet");
  const dir = join(mkdtempSync(join(tmpdir(), "boom-pw-clone-")), "clone");
  git(["clone", "-q", "-b", branch, boom.remote, dir]);
  return dir;
}

/** Commits the working tree of a clone as another user and pushes it. */
export function commitAndPush(boom: BoomEnv, clone: string, message: string): void {
  const branch = remoteBranch(boom);
  git(["add", "-A"], clone);
  git(
    [
      "-c", "user.name=John Doe",
      "-c", "user.email=john@example.com",
      "-c", "commit.gpgsign=false",
      "commit", "-q", "-m", message,
    ],
    clone,
  );
  git(["push", "-q", "origin", branch!], clone);
}

/** Writes a bookmark file in a clone, the same format the host writes. */
export function writeBookmarkFile(clone: string, relativePath: string, bookmark: Bookmark): void {
  const full = join(clone, relativePath);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, `title = "${bookmark.title}"\nurl = "${bookmark.url}"\n`);
}
