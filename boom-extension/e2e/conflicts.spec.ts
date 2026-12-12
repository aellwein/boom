// Rejected writes and conflicts: the repo moves on while the browser has an
// edit that it cannot write yet. A browser write is refused when the repo head
// is not the one the browser last saw, so the browser edit stays local until a
// Sync now brings the repo up to date.

import { join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import {
  cloneRemote,
  commitAndPush,
  createBookmark,
  firstSync,
  remoteContains,
  setup,
  writeBookmarkFile,
} from "./helpers";
import { expect, git, test, type BoomEnv } from "./fixtures";

const A = { title: "Alpha", url: "https://example.com/alpha" };
const B = { title: "Beta", url: "https://example.com/beta" };
const C = { title: "Gamma", url: "https://example.com/gamma" };

/** The last browser write as the extension stored it. */
function lastWrite(boom: BoomEnv): Promise<{ ok: boolean; error?: string } | undefined> {
  return boom.worker.evaluate(() => chrome.storage.local.get("lastBrowserWrite").then((r) => r.lastBrowserWrite));
}

function browserTitle(boom: BoomEnv, url: string): Promise<string | undefined> {
  return boom.worker.evaluate((u) => chrome.bookmarks.search({ url: u }).then((r) => r[0]?.title), url);
}

/** Path in the clone of the file whose content contains the URL. */
function fileWithUrl(clone: string, url: string): string {
  return git(["grep", "-l", "-F", url], clone).split("\n")[0];
}

test("a browser write refused because the repo moved is sent after Sync now", async ({ boom }) => {
  await setup(boom, { mode: "create", initialSync: "merge" });
  await firstSync(boom);
  await createBookmark(boom, A);
  await expect.poll(() => remoteContains(boom, A.url)).toBe(true);

  // Another machine pushes a bookmark. The browser has not seen it yet.
  const clone = cloneRemote(boom);
  writeBookmarkFile(clone, join("0020_other", "0020_Beta.toml"), B);
  commitAndPush(boom, clone, "test: bookmark from another machine");

  // The host commits the browser's edit locally, but the push is rejected because
  // the remote has commits it does not have. The commit is undone, so the repo
  // stays as it was and the remote never sees the edit.
  await createBookmark(boom, C);
  await expect.poll(async () => (await lastWrite(boom))?.ok).toBe(false);
  expect((await lastWrite(boom))?.error).toMatch(/push failed, the write was undone/);
  expect(remoteContains(boom, C.url)).toBe(false);

  // Sync now applies the repo's change to the browser, then sends the refused edit.
  await boom.syncNow();
  await expect.poll(() => remoteContains(boom, C.url)).toBe(true);
  expect(await browserTitle(boom, B.url)).toBe(B.title);
});

test("a browser edit refused because the repo moved is replaced by the repo's version", async ({ boom }) => {
  await setup(boom, { mode: "create", initialSync: "merge" });
  await firstSync(boom);
  await createBookmark(boom, A);
  await expect.poll(() => remoteContains(boom, A.url)).toBe(true);

  // Another machine renames the bookmark and pushes.
  const clone = cloneRemote(boom);
  const path = join(clone, fileWithUrl(clone, A.url));
  writeFileSync(path, readFileSync(path, "utf8").replace(`title = "${A.title}"`, 'title = "Remote title"'));
  commitAndPush(boom, clone, "test: rename on another machine");

  // The browser renames the same bookmark. The write is refused, so the edit stays in the browser only.
  await boom.worker.evaluate(
    (u) => chrome.bookmarks.search({ url: u }).then((r) => chrome.bookmarks.update(r[0].id, { title: "Browser title" })),
    A.url,
  );
  await expect.poll(async () => (await lastWrite(boom))?.ok).toBe(false);
  expect(remoteContains(boom, "Browser title")).toBe(false);

  // Sync now takes the repo's version. The refused browser edit is lost; see the PR notes.
  await boom.syncNow();
  await expect.poll(() => browserTitle(boom, A.url)).toBe("Remote title");
  expect(remoteContains(boom, "Remote title")).toBe(true);
});
