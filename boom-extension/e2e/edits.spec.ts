// Edits made in either place: browser-side edits must reach the repo, and
// remote-side edits must reach the browser after Sync now.

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  cloneRemote,
  commitAndPush,
  countBookmarks,
  firstSync,
  remoteContains,
  remoteFiles,
  setup,
} from "./helpers";
import { expect, git, test, type BoomEnv } from "./fixtures";

const A = { title: "Alpha", url: "https://example.com/alpha" };
const B = { title: "Beta", url: "https://example.com/beta" };

/** Creates a bookmark or folder in the browser and returns its browser id. */
function create(boom: BoomEnv, node: { parentId: string; title: string; url?: string }): Promise<string> {
  return boom.worker.evaluate((n) => chrome.bookmarks.create(n).then((created) => created.id), node);
}

function browserId(boom: BoomEnv, url: string): Promise<string | undefined> {
  return boom.worker.evaluate(
    (u) => chrome.bookmarks.search({ url: u }).then((r) => r[0]?.id),
    url,
  );
}

/** Path in the clone of the file whose content contains the URL. */
function fileWithUrl(clone: string, url: string): string {
  return git(["grep", "-l", "-F", url], clone).split("\n")[0];
}

test("a folder created in Chrome is created in the repo", async ({ boom }) => {
  await setup(boom, { mode: "create", initialSync: "merge" });
  await firstSync(boom);

  const folder = await create(boom, { parentId: "1", title: "Work" });
  await create(boom, { parentId: folder, title: A.title, url: A.url });

  await expect.poll(() => remoteContains(boom, A.url)).toBe(true);
  expect(remoteFiles(boom).some((path) => /Work\//.test(path))).toBe(true);
});

test("a bookmark removed in Chrome is removed from the repo", async ({ boom }) => {
  await setup(boom, { mode: "create", initialSync: "merge" });
  await firstSync(boom);
  const id = await create(boom, { parentId: "1", title: A.title, url: A.url });
  await expect.poll(() => remoteContains(boom, A.url)).toBe(true);

  await boom.worker.evaluate((i) => chrome.bookmarks.remove(i), id);

  await expect.poll(() => remoteContains(boom, A.url)).toBe(false);
});

test("a bookmark renamed in Chrome is renamed in the repo", async ({ boom }) => {
  await setup(boom, { mode: "create", initialSync: "merge" });
  await firstSync(boom);
  const id = await create(boom, { parentId: "1", title: A.title, url: A.url });
  await expect.poll(() => remoteContains(boom, A.url)).toBe(true);

  await boom.worker.evaluate((i) => chrome.bookmarks.update(i, { title: "Renamed" }), id);

  await expect.poll(() => remoteContains(boom, "Renamed")).toBe(true);
});

test("a bookmark moved into a folder in Chrome moves in the repo", async ({ boom }) => {
  await setup(boom, { mode: "create", initialSync: "merge" });
  await firstSync(boom);
  const id = await create(boom, { parentId: "1", title: A.title, url: A.url });
  const folder = await create(boom, { parentId: "1", title: "Moved here" });
  await expect.poll(() => remoteContains(boom, A.url)).toBe(true);

  await boom.worker.evaluate((args) => chrome.bookmarks.move(args.id, { parentId: args.parent }), { id, parent: folder });

  await expect.poll(() => remoteFiles(boom).some((path) => /Moved here\//.test(path))).toBe(true);
});

test("a bookmark deleted in the repo is removed from Chrome after Sync now", async ({ boom }) => {
  await setup(boom, { mode: "create", initialSync: "merge" });
  await firstSync(boom);
  await create(boom, { parentId: "1", title: B.title, url: B.url });
  await expect.poll(() => remoteContains(boom, B.url)).toBe(true);

  const clone = cloneRemote(boom);
  rmSync(join(clone, fileWithUrl(clone, B.url)));
  commitAndPush(boom, clone, "test: remove bookmark on another machine");

  await boom.syncNow();
  await expect.poll(() => countBookmarks(boom, B.url)).toBe(0);
});

test("a title changed in the repo is updated in Chrome after Sync now", async ({ boom }) => {
  await setup(boom, { mode: "create", initialSync: "merge" });
  await firstSync(boom);
  await create(boom, { parentId: "1", title: A.title, url: A.url });
  await expect.poll(() => remoteContains(boom, A.url)).toBe(true);

  const clone = cloneRemote(boom);
  const path = join(clone, fileWithUrl(clone, A.url));
  writeFileSync(path, readFileSync(path, "utf8").replace(`title = "${A.title}"`, 'title = "Changed remotely"'));
  commitAndPush(boom, clone, "test: rename bookmark on another machine");

  await boom.syncNow();
  await expect
    .poll(() => boom.worker.evaluate((u) => chrome.bookmarks.search({ url: u }).then((r) => r[0]?.title), A.url))
    .toBe("Changed remotely");
  expect(await browserId(boom, A.url)).toBeDefined();
});
