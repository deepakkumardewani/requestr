import { afterEach, describe, expect, it } from "vitest";
import { latestPriorTurn, undoRemovalCount, WRITE_UNAVAILABLE } from "../changeLog";
import { DEFAULT_REDACT_CONTEXT } from "../redact";
import { createFakeWriteContext, TEST_THREAD_ID } from "../testing/changeLogTestKit";
import { changeTools } from "./changeTools";
import { collectionWriteTools } from "./collectionWrite";
import { environmentWriteTools } from "./environmentWrite";
import { APPROVAL_REQUIRED, createRegistry, executeTool, grantApproval } from "./registry";
import { approvalNeeded, BULK_CONFIRM_THRESHOLD, registerUndoCounter } from "./schemas";

const registry = createRegistry([...collectionWriteTools, ...environmentWriteTools, ...changeTools]);

const OTHER_THREAD = "thread-2";
const SECRET_VALUE = "s3cret-token-value-9f2";

type Exec = {
  turn?: string;
  thread?: string;
  approve?: boolean;
  mode?: "review" | "skip";
  signal?: AbortSignal;
  withWrite?: boolean;
};

function setup() {
  // A small undo needs no card; the threshold tests register their own counter.
  registerUndoCounter(() => 0);
  const fake = createFakeWriteContext({
    collections: [
      { id: "c1", name: "Orders", createdAt: 1, updatedAt: 1 },
      { id: "c2", name: "Billing", createdAt: 1, updatedAt: 1 },
    ],
    environments: [
      {
        id: "e1",
        name: "Staging",
        variables: [{ id: "v1", key: "baseUrl", value: "https://s", enabled: true }],
      },
    ],
  } as never);
  const exec = (name: string, input: unknown, o: Exec = {}) =>
    executeTool(registry, name, input, {
      store: fake.store,
      redact: DEFAULT_REDACT_CONTEXT,
      write:
        o.withWrite === false
          ? undefined
          : {
              ...fake.write,
              origin: { threadId: o.thread ?? TEST_THREAD_ID, turnId: o.turn ?? "t1", toolCallId: "call" },
            },
      approval: o.approve ? grantApproval() : undefined,
      permissionMode: o.mode,
      signal: o.signal,
    });
  const rename = async (id: string, name: string, o: Exec = {}) => {
    const out = await exec("rename_collection", { id, name }, o);
    if (!out.ok) throw new Error(out.error);
    return String((out.data as { changeId: string }).changeId);
  };
  const names = () => fake.state.collections.map((c) => c.name);
  return { ...fake, exec, rename, names };
}

type Listed = { count: number; changes: { changeId: string; status: string; summary: string; reason?: string }[] };
const listed = (out: Awaited<ReturnType<ReturnType<typeof setup>["exec"]>>) => {
  if (!out.ok) throw new Error(out.error);
  return out.data as Listed;
};
type Undone = { undone: { changeId: string; summary: string }[]; blocked: { reason: string; summary: string }[] };
const undone = (out: Awaited<ReturnType<ReturnType<typeof setup>["exec"]>>) => {
  if (!out.ok) throw new Error(out.error);
  return out.data as Undone;
};

afterEach(() => {
  // The counter is module state; leave the safe default (an unknown size asks).
  registerUndoCounter(() => Number.POSITIVE_INFINITY);
});

describe("undo_change", () => {
  it("[success][undo] with no id it reverts the previous turn's changes and says what was restored", async () => {
    const t = setup();
    const before = structuredClone(t.state);
    await t.rename("c1", "Orders v2", { turn: "t1" });
    const created = await t.exec("create_collection", { name: "Reports" }, { turn: "t1" });
    expect(created.ok).toBe(true);
    expect(t.names()).toEqual(["Orders v2", "Billing", "Reports"]);

    const out = await t.exec("undo_change", { changeId: null }, { turn: "t2" });

    expect(undone(out).undone.map((u) => u.summary).sort()).toEqual(['Created collection "Reports"', 'Renamed "Orders" to "Orders v2"']);
    expect(undone(out).blocked).toEqual([]);
    expect(t.state).toEqual(before);
  });

  it("[success] only the latest prior turn is undone, never an older one", async () => {
    const t = setup();
    await t.rename("c1", "Orders v2", { turn: "t1" });
    await t.rename("c2", "Billing v2", { turn: "t2" });

    await t.exec("undo_change", { changeId: null }, { turn: "t3" });

    expect(t.names()).toEqual(["Orders v2", "Billing"]);
  });

  it("[success] the current turn's own changes are not touched by a no-id undo", async () => {
    const t = setup();
    await t.rename("c1", "Orders v2", { turn: "t1" });
    await t.rename("c2", "Billing v2", { turn: "t2" });

    await t.exec("undo_change", { changeId: null }, { turn: "t2" });

    expect(t.names()).toEqual(["Orders", "Billing v2"]);
  });

  it("[success][undo] with an id it reverts only that change", async () => {
    const t = setup();
    const first = await t.rename("c1", "Orders v2", { turn: "t1" });
    await t.rename("c2", "Billing v2", { turn: "t1" });

    const out = await t.exec("undo_change", { changeId: first }, { turn: "t2" });

    expect(undone(out).undone.map((u) => u.changeId)).toEqual([first]);
    expect(t.names()).toEqual(["Orders", "Billing v2"]);
  });

  it("[success] the undo shows on the change log as undone, so the Change Card reflects it", async () => {
    const t = setup();
    const id = await t.rename("c1", "Orders v2", { turn: "t1" });

    await t.exec("undo_change", { changeId: id }, { turn: "t2" });

    expect(t.log.getView(id)?.status).toBe("undone");
    const rows = listed(await t.exec("list_changes", { limit: null }, { turn: "t2" }));
    expect(rows.changes.map((c) => c.status)).toEqual(["undone"]);
  });

  it("[success] an undo records no change of its own, so it can never be undone in turn", async () => {
    const t = setup();
    await t.rename("c1", "Orders v2", { turn: "t1" });
    await t.exec("undo_change", { changeId: null }, { turn: "t2" });

    const again = await t.exec("undo_change", { changeId: null }, { turn: "t3" });

    expect(again).toEqual({ ok: false, error: expect.stringContaining("already undone") });
    expect(t.names()).toEqual(["Orders", "Billing"]);
    expect(listed(await t.exec("list_changes", { limit: null }, { turn: "t3" })).count).toBe(1);
  });

  it("[invalid] nothing to undo on an empty log changes nothing", async () => {
    const t = setup();
    const before = structuredClone(t.state);

    const out = await t.exec("undo_change", { changeId: null }, { turn: "t1" });

    expect(out).toEqual({ ok: false, error: expect.stringContaining("nothing to undo") });
    expect(t.state).toEqual(before);
  });

  it("[invalid] changes made in the current turn only count as nothing to undo", async () => {
    const t = setup();
    await t.rename("c1", "Orders v2", { turn: "t1" });

    const out = await t.exec("undo_change", { changeId: null }, { turn: "t1" });

    expect(out.ok).toBe(false);
    expect(t.names()).toEqual(["Orders v2", "Billing"]);
  });

  it("[invalid] an already undone change by id returns its reason and changes nothing", async () => {
    const t = setup();
    const id = await t.rename("c1", "Orders v2", { turn: "t1" });
    await t.exec("undo_change", { changeId: id }, { turn: "t2" });
    await t.rename("c1", "Manual rename", { turn: "t2" });

    const out = await t.exec("undo_change", { changeId: id }, { turn: "t3" });

    expect(out).toEqual({ ok: false, error: expect.stringContaining("already_undone") });
    expect(t.names()).toEqual(["Manual rename", "Billing"]);
  });

  it("[invalid] a change edited since is not overwritten and the reason is returned", async () => {
    const t = setup();
    const id = await t.rename("c1", "Orders v2", { turn: "t1" });
    t.writer.put("collection", { ...t.state.collections[0], name: "Edited by hand" });

    const out = await t.exec("undo_change", { changeId: id }, { turn: "t2" });

    expect(out).toEqual({ ok: false, error: expect.stringContaining("edited") });
    expect(t.names()).toEqual(["Edited by hand", "Billing"]);
  });

  it("[invalid] a no-id undo of a turn whose change was edited since reports the reason and writes nothing", async () => {
    const t = setup();
    await t.rename("c1", "Orders v2", { turn: "t1" });
    t.writer.put("collection", { ...t.state.collections[0], name: "Edited by hand" });

    const out = await t.exec("undo_change", { changeId: null }, { turn: "t2" });

    expect(out).toEqual({ ok: false, error: expect.stringContaining("(edited)") });
    expect(t.names()).toEqual(["Edited by hand", "Billing"]);
  });

  it("[invalid] after an undo was blocked, asking again says nothing is available rather than retrying", async () => {
    const t = setup();
    await t.rename("c1", "Orders v2", { turn: "t1" });
    t.writer.put("collection", { ...t.state.collections[0], name: "Edited by hand" });
    await t.exec("undo_change", { changeId: null }, { turn: "t2" });

    const again = await t.exec("undo_change", { changeId: null }, { turn: "t3" });

    expect(again).toEqual({ ok: false, error: expect.stringContaining("not available to undo") });
    expect(t.names()).toEqual(["Edited by hand", "Billing"]);
  });

  it("[invalid] a removed entity is reported as removed, not recreated", async () => {
    const t = setup();
    const id = await t.rename("c1", "Orders v2", { turn: "t1" });
    t.writer.remove("collection", "c1");

    const out = await t.exec("undo_change", { changeId: id }, { turn: "t2" });

    expect(out.ok).toBe(false);
    expect(t.names()).toEqual(["Billing"]);
  });

  it("[invalid] a change from another conversation cannot be undone here", async () => {
    const t = setup();
    const foreign = await t.rename("c1", "Orders v2", { turn: "t1", thread: OTHER_THREAD });

    const out = await t.exec("undo_change", { changeId: foreign }, { turn: "t2" });

    expect(out).toEqual({ ok: false, error: expect.stringContaining("another conversation") });
    expect(t.names()).toEqual(["Orders v2", "Billing"]);
  });

  it("[invalid] a no-id undo ignores other conversations' changes", async () => {
    const t = setup();
    await t.rename("c1", "Orders v2", { turn: "t1", thread: OTHER_THREAD });

    const out = await t.exec("undo_change", { changeId: null }, { turn: "t2" });

    expect(out).toEqual({ ok: false, error: expect.stringContaining("nothing to undo") });
    expect(t.names()).toEqual(["Orders v2", "Billing"]);
  });

  it("[invalid] an unknown change id is refused with a pointer to list_changes", async () => {
    const t = setup();

    const out = await t.exec("undo_change", { changeId: "does-not-exist" }, { turn: "t2" });

    expect(out).toEqual({ ok: false, error: expect.stringContaining("list_changes") });
  });

  it("[invalid] a stopped turn undoes nothing", async () => {
    const t = setup();
    await t.rename("c1", "Orders v2", { turn: "t1" });
    const controller = new AbortController();
    controller.abort();

    const out = await t.exec("undo_change", { changeId: null }, { turn: "t2", signal: controller.signal });

    expect(out).toEqual({ ok: false, error: expect.stringContaining("stopped") });
    expect(t.names()).toEqual(["Orders v2", "Billing"]);
  });

  it("[invalid] fails where changes are unavailable and rejects unknown fields", async () => {
    const t = setup();

    expect(await t.exec("undo_change", { changeId: null }, { withWrite: false })).toEqual({
      ok: false,
      error: WRITE_UNAVAILABLE,
    });
    expect((await t.exec("undo_change", { changeId: null, everything: true })).ok).toBe(false);
    expect((await t.exec("undo_change", {})).ok).toBe(false);
  });

  it("[invalid] a narrow instruction cannot widen the undo: an id undoes only itself", async () => {
    const t = setup();
    await t.rename("c1", "Orders v2", { turn: "t1" });
    const second = await t.rename("c2", "Billing v2", { turn: "t2" });

    await t.exec("undo_change", { changeId: second }, { turn: "t3" });

    expect(t.names()).toEqual(["Orders v2", "Billing"]);
  });
});

describe("undo_change approval over the bulk threshold", () => {
  async function importLike(t: ReturnType<typeof setup>, count: number) {
    for (let i = 0; i < count; i += 1) {
      await t.exec("create_collection", { name: `Imported ${i}` }, { turn: "t1" });
    }
    // Counts what undoing the previous turn would remove, from the live log.
    registerUndoCounter(() => undoRemovalCount(latestPriorTurn(t.log.cachedViews(), "t2")?.changes ?? []));
  }

  it("[success] an undo that removes more than the threshold needs Approve first and runs after it", async () => {
    const t = setup();
    await importLike(t, BULK_CONFIRM_THRESHOLD + 1);
    const created = t.names().length;

    const blocked = await t.exec("undo_change", { changeId: null }, { turn: "t2", mode: "review" });
    expect(blocked).toEqual({ ok: false, error: APPROVAL_REQUIRED });
    expect(t.names()).toHaveLength(created);

    const approved = await t.exec("undo_change", { changeId: null }, { turn: "t2", mode: "review", approve: true });
    expect(undone(approved).undone).toHaveLength(BULK_CONFIRM_THRESHOLD + 1);
    expect(t.names()).toEqual(["Orders", "Billing"]);
  });

  it("[success] an undo at the threshold runs without a card and skip mode never asks", async () => {
    const small = setup();
    await importLike(small, BULK_CONFIRM_THRESHOLD);
    expect(approvalNeeded("undo_change", { changeId: null }, "review")).toBe(false);
    expect((await small.exec("undo_change", { changeId: null }, { turn: "t2", mode: "review" })).ok).toBe(true);

    const big = setup();
    await importLike(big, BULK_CONFIRM_THRESHOLD + 1);
    expect(approvalNeeded("undo_change", { changeId: null }, "skip")).toBe(false);
    expect((await big.exec("undo_change", { changeId: null }, { turn: "t2", mode: "skip" })).ok).toBe(true);
  });

  it("[invalid] an unknown undo size asks, the safe default", () => {
    registerUndoCounter(() => Number.POSITIVE_INFINITY);
    expect(approvalNeeded("undo_change", { changeId: null }, "review")).toBe(true);
  });
});

describe("list_changes", () => {
  it("[success] lists this conversation's changes newest first with id, summary, entity and status", async () => {
    const t = setup();
    const first = await t.rename("c1", "Orders v2", { turn: "t1" });
    const second = await t.rename("c2", "Billing v2", { turn: "t2" });

    const out = listed(await t.exec("list_changes", { limit: null }, { turn: "t3" }));

    expect(out.count).toBe(2);
    expect(out.changes.map((c) => c.changeId)).toEqual([second, first]);
    expect(out.changes[0]).toMatchObject({
      summary: 'Renamed "Billing" to "Billing v2"',
      entity: "collection",
      status: "applied",
      turnId: "t2",
    });
  });

  it("[success] honours the limit and keeps the newest changes", async () => {
    const t = setup();
    await t.rename("c1", "One", { turn: "t1" });
    await t.rename("c1", "Two", { turn: "t2" });
    const third = await t.rename("c1", "Three", { turn: "t3" });

    const out = listed(await t.exec("list_changes", { limit: 2 }, { turn: "t4" }));

    expect(out.count).toBe(2);
    expect(out.changes[0].changeId).toBe(third);
  });

  it("[success] caps an unspecified limit so a long thread cannot flood the model", async () => {
    const t = setup();
    for (let i = 0; i < 25; i += 1) await t.exec("create_collection", { name: `C${i}` }, { turn: "t1" });

    const out = listed(await t.exec("list_changes", { limit: null }, { turn: "t2" }));

    expect(out.count).toBe(20);
  });

  it("[success] leaves out other conversations", async () => {
    const t = setup();
    await t.rename("c1", "Orders v2", { turn: "t1", thread: OTHER_THREAD });
    const mine = await t.rename("c2", "Billing v2", { turn: "t1" });

    const out = listed(await t.exec("list_changes", { limit: null }, { turn: "t2" }));

    expect(out.changes.map((c) => c.changeId)).toEqual([mine]);
  });

  it("[success] shows why an undo was blocked", async () => {
    const t = setup();
    const id = await t.rename("c1", "Orders v2", { turn: "t1" });
    t.writer.put("collection", { ...t.state.collections[0], name: "Edited by hand" });
    await t.exec("undo_change", { changeId: id }, { turn: "t2" });

    const out = listed(await t.exec("list_changes", { limit: null }, { turn: "t2" }));

    expect(out.changes[0]).toMatchObject({ changeId: id, reason: "edited" });
  });

  it("[success] never includes variable values", async () => {
    const t = setup();
    const written = await t.exec(
      "set_env_variables",
      { environmentId: "e1", upsert: [{ key: "region", value: SECRET_VALUE, secret: false }], remove: null },
      { turn: "t1" },
    );

    const out = await t.exec("list_changes", { limit: null }, { turn: "t2" });

    expect(written).toMatchObject({ ok: true });
    expect(listed(out).count).toBe(1);
    expect(JSON.stringify(out)).not.toContain(SECRET_VALUE);
    expect(Object.keys(listed(out).changes[0]).sort()).toEqual(["changeId", "entity", "status", "summary", "turnId"]);
  });

  it("[success] an empty log lists nothing", async () => {
    const t = setup();

    expect(await t.exec("list_changes", { limit: null })).toEqual({ ok: true, data: { count: 0, changes: [] } });
  });

  it("[invalid] fails where changes are unavailable and rejects a bad limit", async () => {
    const t = setup();

    expect(await t.exec("list_changes", { limit: null }, { withWrite: false })).toEqual({
      ok: false,
      error: WRITE_UNAVAILABLE,
    });
    for (const limit of [0, -1, 1.5, 100_000]) {
      expect((await t.exec("list_changes", { limit })).ok).toBe(false);
    }
    expect((await t.exec("list_changes", { limit: null, all: true })).ok).toBe(false);
  });
});
