import { afterEach, expect, it, vi } from "vitest";
import { backend } from "./backend";
import { bumpGraphEpoch } from "./graphSession";
import { resolveBlockBatched, refBatchRevision, resolvedBlockRefSync } from "./resolveBatch";
import type { RefGroup } from "./types";

afterEach(() => vi.restoreAllMocks());

it("does not deliver a block resolution from a retired graph to its caller", async () => {
  let complete!: (groups: (RefGroup | null)[]) => void;
  const read = vi.spyOn(backend(), "resolveBlocks").mockImplementationOnce(() =>
    new Promise((resolve) => { complete = resolve; })
  );
  const pending = resolveBlockBatched("old-block");
  await vi.waitFor(() => expect(read).toHaveBeenCalledWith(["old-block"]));
  bumpGraphEpoch();
  complete([{ page: "Old", kind: "page", blocks: [] }]);
  // UNKNOWN, not `null`: a retired read has not established that the block is absent, and saying so
  // is what left a reference to a block outside the working set painting a dead `((uuid))`.
  await expect(pending).resolves.toBeUndefined();
  expect(resolvedBlockRefSync("old-block")).toBeNull();
});

it("re-asks in the new graph epoch after a retired read, and delivers the answer", async () => {
  let complete!: (groups: (RefGroup | null)[]) => void;
  const group: RefGroup = { page: "2026-12-29", kind: "journal", blocks: [{ id: "expense", raw: "Paid the flight", collapsed: false, children: [] }] };
  const read = vi.spyOn(backend(), "resolveBlocks")
    .mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }))
    .mockResolvedValueOnce([group]);
  const pending = resolveBlockBatched("expense");
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  const retired = refBatchRevision();
  bumpGraphEpoch();
  complete([group]);
  await expect(pending).resolves.toBeUndefined();
  // Retiring both evicts the id and announces itself, so a reader re-asks instead of holding a miss.
  expect(refBatchRevision()).toBeGreaterThan(retired);
  await expect(resolveBlockBatched("expense")).resolves.toEqual(group);
  expect(read.mock.calls.length).toBeGreaterThan(1);
});
