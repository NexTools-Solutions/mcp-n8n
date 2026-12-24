/**
 * What the tools return from the largest answers of the n8n API. A workflow carries its whole definition (100 of them
 * are megabytes) and an execution the output of every node, plus the definition again.
 */

type Row = Record<string, unknown>;

const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);

/** One line of a workflow listing; the definition is in GET /workflows/:id. */
export function workflowSummary(workflow: unknown): Row {
  if (!isRow(workflow)) return {};
  const { id, name, active, isArchived, createdAt, updatedAt, tags } = workflow;
  return {
    id, name, active, isArchived, createdAt, updatedAt,
    tags: Array.isArray(tags) ? tags.filter(isRow).map((t) => ({ id: t.id, name: t.name })) : [],
  };
}

const DEFAULT_MAX_CHARS = 40_000;
const MAX_ERROR_CHARS = 4_000;
/** A node inside a loop may run thousands of times: only the last runs are shown. */
const MAX_RUNS = 20;

/** The value itself, or its beginning when its JSON is longer than `max`. */
function cut(value: unknown, max: number): unknown {
  const text = JSON.stringify(value);
  if (text === undefined || text.length <= max) return value;
  return { truncated: true, chars: text.length, start: text.slice(0, max) };
}

/**
 * An execution read with includeData, without the workflow definition and the internal stack: the error, the last node
 * and, per node, each run with its status, error and output. `maxChars` is shared by the runs that do not fit.
 */
export function executionView(execution: Row, opts: { node?: string; maxChars?: number } = {}): Row {
  const { data, workflowData, ...rest } = execution;
  const out: Row = { ...rest };
  if (isRow(workflowData)) out.workflowName = workflowData.name;
  const result = isRow(data) && isRow(data.resultData) ? data.resultData : undefined;
  if (!result) {
    // Not saved by the workflow settings, pruned, or over EXECUTIONS_DATA_MAX_DISPLAY_SIZE.
    out.note = "n8n returned no data for this execution.";
    return out;
  }
  if (result.error !== undefined) out.error = cut(result.error, MAX_ERROR_CHARS);
  out.lastNodeExecuted = result.lastNodeExecuted;

  const all = Object.entries(isRow(result.runData) ? result.runData : {})
    .map(([name, runs]) => [name, Array.isArray(runs) ? runs.filter(isRow) : []] as const);
  const chosen = (opts.node === undefined ? all : all.filter(([name]) => name === opts.node))
    .map(([name, runs]) => [name, runs.slice(-MAX_RUNS), runs.length] as const);
  if (opts.node !== undefined && chosen.length === 0) {
    out.note = `Node "${opts.node}" did not run in this execution. Nodes that ran: ${all.map(([name]) => name).join(", ")}.`;
    return out;
  }

  // Short outputs are kept whole; what they leave is divided among the long ones.
  const sizes = chosen.flatMap(([, runs]) => runs.map((r) => JSON.stringify(r.data)?.length ?? 0)).sort((a, b) => a - b);
  let left = opts.maxChars ?? DEFAULT_MAX_CHARS;
  let share = Infinity;
  for (const [i, size] of sizes.entries()) {
    share = Math.floor(left / (sizes.length - i));
    if (size > share) break;
    left -= size;
    share = Infinity;
  }

  const looped = chosen.filter(([, runs, total]) => total > runs.length).map(([name, , total]) => `"${name}" (${total})`);
  if (looped.length > 0) out.note = `Only the last ${MAX_RUNS} runs of each node are shown; total runs: ${looped.join(", ")}.`;

  out.nodes = Object.fromEntries(chosen.map(([name, runs]) => [name, runs.map((r) => ({
    executionStatus: r.executionStatus,
    startTime: r.startTime,
    executionTime: r.executionTime,
    ...(r.error !== undefined ? { error: cut(r.error, MAX_ERROR_CHARS) } : {}),
    output: cut(r.data, share),
  }))]));
  return out;
}
