import { supabase } from "@/services/supabase";
import { getServiceErrorMessage } from "@/utils/serviceErrors";
import type { Subtask } from "@/types";

export async function getSubtasks(taskId: string): Promise<Subtask[]> {
  const { data, error } = await supabase
    .from("subtasks")
    .select("*")
    .eq("task_id", taskId)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw new Error(getServiceErrorMessage(error));
  return (data ?? []) as Subtask[];
}

export async function createSubtask(taskId: string, title: string): Promise<Subtask> {
  // Append after the current maximum position. The column default is 0 for
  // every row, so without this a new subtask would jump to the top as soon
  // as any reorder assigned dense positions.
  const { data: maxRow, error: maxError } = await supabase
    .from("subtasks")
    .select("position")
    .eq("task_id", taskId)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (maxError) throw new Error(getServiceErrorMessage(maxError));
  const position = ((maxRow as { position: number } | null)?.position ?? -1) + 1;

  const { data, error } = await supabase
    .from("subtasks")
    .insert({ task_id: taskId, title, position })
    .select("*")
    .single();
  if (error) throw new Error(getServiceErrorMessage(error));
  return data as Subtask;
}

export async function updateSubtask(subtaskId: string, updates: { title?: string; is_completed?: boolean }): Promise<Subtask> {
  const { data, error } = await supabase.from("subtasks").update(updates).eq("id", subtaskId).select("*").single();
  if (error) throw new Error(getServiceErrorMessage(error));
  return data as Subtask;
}

export async function deleteSubtask(subtaskId: string): Promise<void> {
  const { error } = await supabase.from("subtasks").delete().eq("id", subtaskId);
  if (error) throw new Error(getServiceErrorMessage(error));
}

/**
 * Move the item at `fromIndex` to `toIndex` in a copy of `ids`.
 * Out-of-range or no-op moves return an unchanged copy. Pure and exported
 * so the ordering rule is unit-testable without a DOM or a network call.
 */
export function computeReorderedIds(ids: string[], fromIndex: number, toIndex: number): string[] {
  if (
    fromIndex < 0 ||
    fromIndex >= ids.length ||
    toIndex < 0 ||
    toIndex >= ids.length ||
    fromIndex === toIndex
  ) {
    return [...ids];
  }
  const next = [...ids];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

/**
 * Persist a new subtask order as dense positions (0..n-1), restricted to
 * rows of this task. Updates only — never upserts — so a stale id matches
 * zero rows instead of attempting an insert against the NOT NULL task_id.
 * RLS remains the enforcement boundary (owner or EDIT share).
 */
export async function reorderSubtasks(taskId: string, orderedIds: string[]): Promise<Subtask[]> {
  const results = await Promise.all(
    orderedIds.map((subtaskId, index) =>
      supabase
        .from("subtasks")
        .update({ position: index })
        .eq("id", subtaskId)
        .eq("task_id", taskId)
        .select("*")
        .single(),
    ),
  );
  for (const { error } of results) {
    if (error) throw new Error(getServiceErrorMessage(error));
  }
  return results.map((r) => r.data as Subtask);
}
