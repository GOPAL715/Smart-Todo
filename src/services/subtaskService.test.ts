import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Subtask ordering: the pure move computation plus the persistence shape
 * (dense positions, task-scoped updates, append-on-create). The Supabase
 * client is mocked with an in-memory table, following the pattern of the
 * other service suites.
 */

const TASK_ID = "task-1";

interface Row {
  id: string;
  task_id: string;
  title: string;
  is_completed: boolean;
  position: number;
}

let rows: Row[] = [];
let failUpdateForId: string | null = null;
const updateCalls: Array<{ id: string; taskId: string; position: number }> = [];

function makeBuilder() {
  const filters = new Map<string, string>();
  let mode: "select" | "insert" | "update" = "select";
  let payload: Record<string, unknown> | null = null;

  const builder: Record<string, unknown> = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn((column: string, value: string) => {
    filters.set(column, value);
    return builder;
  });
  builder.order = vi.fn(() => builder);
  builder.limit = vi.fn(() => builder);
  builder.insert = vi.fn((values: Record<string, unknown>) => {
    mode = "insert";
    payload = values;
    return builder;
  });
  builder.update = vi.fn((patch: Record<string, unknown>) => {
    mode = "update";
    payload = patch;
    return builder;
  });
  builder.maybeSingle = vi.fn(async () => {
    const taskId = filters.get("task_id");
    const own = rows
      .filter((r) => r.task_id === taskId)
      .sort((a, b) => b.position - a.position);
    return { data: own[0] ?? null, error: null };
  });
  builder.single = vi.fn(async () => {
    if (mode === "insert") {
      const row: Row = {
        id: `sub-${rows.length + 1}`,
        task_id: payload?.task_id as string,
        title: payload?.title as string,
        is_completed: false,
        position: payload?.position as number,
      };
      rows.push(row);
      return { data: row, error: null };
    }
    const id = filters.get("id") as string;
    const taskId = filters.get("task_id") as string;
    const position = payload?.position as number;
    updateCalls.push({ id, taskId, position });
    if (id === failUpdateForId) {
      return { data: null, error: { code: "PGRST", message: "boom" } };
    }
    const row = rows.find((r) => r.id === id && r.task_id === taskId);
    if (!row) return { data: null, error: { code: "PGRST", message: "no rows" } };
    row.position = position;
    return { data: row, error: null };
  });
  return builder;
}

vi.mock("@/services/supabase", () => ({
  supabase: {
    from: () => makeBuilder(),
  },
}));

import { computeReorderedIds, createSubtask, reorderSubtasks } from "./subtaskService";

function seedSubtasks(): void {
  rows = [
    { id: "s1", task_id: TASK_ID, title: "One", is_completed: false, position: 0 },
    { id: "s2", task_id: TASK_ID, title: "Two", is_completed: false, position: 1 },
    { id: "s3", task_id: TASK_ID, title: "Three", is_completed: false, position: 2 },
  ];
}

beforeEach(() => {
  rows = [];
  failUpdateForId = null;
  updateCalls.length = 0;
});

describe("computeReorderedIds", () => {
  it("moves an item down and up", () => {
    expect(computeReorderedIds(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(computeReorderedIds(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
  });

  it("returns an unchanged copy for no-op or out-of-range moves", () => {
    const ids = ["a", "b"];
    expect(computeReorderedIds(ids, 0, 0)).toEqual(ids);
    expect(computeReorderedIds(ids, -1, 1)).toEqual(ids);
    expect(computeReorderedIds(ids, 0, 5)).toEqual(ids);
    expect(computeReorderedIds(ids, 0, 1)).not.toBe(ids);
  });
});

describe("reorderSubtasks", () => {
  it("writes dense positions scoped to the task in the requested order", async () => {
    seedSubtasks();
    const result = await reorderSubtasks(TASK_ID, ["s3", "s1", "s2"]);
    expect(result.map((r) => r.id)).toEqual(["s3", "s1", "s2"]);
    expect(result.map((r) => r.position)).toEqual([0, 1, 2]);
    expect(updateCalls).toEqual([
      { id: "s3", taskId: TASK_ID, position: 0 },
      { id: "s1", taskId: TASK_ID, position: 1 },
      { id: "s2", taskId: TASK_ID, position: 2 },
    ]);
  });

  it("throws when a position update fails", async () => {
    seedSubtasks();
    failUpdateForId = "s2";
    await expect(reorderSubtasks(TASK_ID, ["s2", "s1", "s3"])).rejects.toThrow();
  });
});

describe("createSubtask", () => {
  it("appends after the current maximum position", async () => {
    rows = [
      { id: "s1", task_id: TASK_ID, title: "One", is_completed: false, position: 0 },
      { id: "s3", task_id: TASK_ID, title: "Three", is_completed: false, position: 2 },
    ];
    const created = await createSubtask(TASK_ID, "Four");
    expect(created.position).toBe(3);
  });

  it("starts at position 0 for the first subtask", async () => {
    const created = await createSubtask(TASK_ID, "First");
    expect(created.position).toBe(0);
  });
});
