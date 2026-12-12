// End-to-end scenarios: a real Chromium with the built extension, the real boom
// host, and a local bare git remote. See fixtures.ts and helpers.ts for setup.

import { join } from "node:path";
import {
  cloneRemote,
  commitAndPush,
  countBookmarks,
  createBookmark,
  firstSync,
  remoteContains,
  setup,
  writeBookmarkFile,
} from "./helpers";
import { expect, test } from "./fixtures";

const BOOKMARK = { title: "E2E from Chrome", url: "https://example.com/e2e-from-chrome" };
const REMOTE_BOOKMARK = { title: "E2E from remote", url: "https://example.com/e2e-from-remote" };

test("a bookmark created in Chrome is committed and pushed to the remote", async ({ boom }) => {
  await setup(boom, { mode: "create", initialSync: "merge" });
  await firstSync(boom);

  await createBookmark(boom, BOOKMARK);

  await expect.poll(() => remoteContains(boom, BOOKMARK.url)).toBe(true);
});

test("a bookmark pushed from another clone appears in Chrome after Sync now", async ({ boom }) => {
  await setup(boom, { mode: "create", initialSync: "merge" });
  await firstSync(boom);
  await createBookmark(boom, BOOKMARK);
  await expect.poll(() => remoteContains(boom, BOOKMARK.url)).toBe(true);

  const clone = cloneRemote(boom);
  writeBookmarkFile(clone, join("0020_other", "0020_E2E from remote.toml"), REMOTE_BOOKMARK);
  commitAndPush(boom, clone, "test: bookmark from another machine");

  await boom.syncNow();
  await expect.poll(() => countBookmarks(boom, REMOTE_BOOKMARK.url)).toBe(1);
});

test("overwrite replaces browser-only bookmarks with the repo's", async ({ boom }) => {
  await setup(boom, { mode: "create", initialSync: "merge" });
  await firstSync(boom);
  await createBookmark(boom, BOOKMARK);
  await expect.poll(() => remoteContains(boom, BOOKMARK.url)).toBe(true);

  // Writes are paused so the browser-only bookmark is not sent to the repo.
  await boom.worker.evaluate(() => chrome.storage.local.set({ suspendBrowserWrites: true }));
  const localOnly = { title: "Only in browser", url: "https://example.com/only-in-browser" };
  await createBookmark(boom, localOnly);

  await setup(boom, { mode: "existing", initialSync: "overwrite" });

  expect(await countBookmarks(boom, localOnly.url)).toBe(0);
  expect(await countBookmarks(boom, BOOKMARK.url)).toBe(1);
});
