/**
 * Map-click tool handlers (extracted from App.onMapEdit, 2026-07-10): one
 * function per drawing tool, dispatched via `editTools`. Handlers receive
 * everything they touch through `ToolCtx` — the grid state, the street
 * graph, the active cable choices and the App callbacks — so App.tsx only
 * assembles the context and picks the handler for the active tool.
 */
import type { LonLat } from "./types";
import { routeOnStreets, snapToStreets, type Snap, type StreetGraph } from "./graph";
import {
  lvEndpoint, mvEndpoint, nearestNode, newId, polyLen, snapToGridLines,
  sourceOf, stationOf,
  type GridAction, type GridLine, type GridNode, type GridState,
  type Selection, type Tool,
} from "./model";

const NODE_JOIN_M = 15;   // clicks this close to an existing node connect to it
const CABINET_SNAP_M = 20;

export interface ToolCtx {
  graph: StreetGraph;
  grid: GridState;
  stations: GridNode[];
  hvStations: GridNode[];
  drawFrom: string | null;
  drawCable: string;
  mvCable: string;
  dispatch: (a: GridAction) => void;
  hint: (key: string) => void;          // i18n key -> transient hint
  setTool: (t: Tool) => void;
  setSelection: (s: Selection | null) => void;
  setDrawFrom: (id: string | null) => void;
}

export type ToolHandler = (ctx: ToolCtx, p: LonLat, sn: Snap | null, free: boolean) => void;

const distM = (ctx: ToolCtx, a: LonLat, b: LonLat) => {
  const am = ctx.graph.toM(a);
  const bm = ctx.graph.toM(b);
  return Math.hypot(bm[0] - am[0], bm[1] - am[1]);
};

/** Split an existing line at a grid-snap point and return the new node id —
 *  the shared "tap into a drawn cable" move of the line/cabinet/mvline tools. */
const splitAt = (
  ctx: ToolCtx,
  gs: NonNullable<ReturnType<typeof snapToGridLines>>,
  line: GridLine,
  kind?: "cabinet" | "junction",
): string => {
  const geomA = [...line.geometry.slice(0, gs.vi + 1), gs.point];
  const geomB = [gs.point, ...line.geometry.slice(gs.vi + 1)];
  const nodeId = newId(kind === "junction" ? "n" : "c");
  ctx.dispatch({
    type: "splitLine", lineId: line.id, nodeId, pos: gs.point,
    geomA, geomB,
    lenA: polyLen(geomA, ctx.graph.toM), lenB: polyLen(geomB, ctx.graph.toM),
    kind,
  });
  return nodeId;
};

// ----- LV layer ----------------------------------------------------------- //

const station: ToolHandler = (ctx, p, sn, free) => {
  const pos = free ? p : sn?.point;   // Ctrl -> exactly where clicked
  if (!pos) {
    ctx.hint("hint.offStreet");
    return;
  }
  const id = newId("s");
  ctx.dispatch({ type: "placeStation", id, pos });
  ctx.setTool("pan");
  ctx.setSelection({ kind: "station", id });
};

const line: ToolHandler = (ctx, p, sn, free) => {
  const { grid, graph, drawFrom } = ctx;
  if (!ctx.stations.length) {
    ctx.hint("hint.needStation");
    return;
  }
  // node lookup: what's under the cursor wins; only then the snapped street
  // point (a free-placed node can sit just off a street — the raw position
  // must find it even when the click would snap away from it)
  const near = nearestNode(grid, p, graph.toM, NODE_JOIN_M, lvEndpoint)
    ?? (!free && sn ? nearestNode(grid, sn.point, graph.toM, NODE_JOIN_M, lvEndpoint) : null);
  if (!drawFrom) {
    if (near) {
      ctx.setDrawFrom(near.id);
      return;
    }
    // tap an existing main cable: split it at the click point (junction)
    // and start the chain there — e.g. tying a free-placed station into
    // an already drawn line
    const gs = snapToGridLines(grid.lines, p, graph.toM, CABINET_SNAP_M);
    const tapped = gs ? grid.lines.find((l) => l.id === gs.lineId) : undefined;
    if (gs && tapped) {
      ctx.setDrawFrom(splitAt(ctx, gs, tapped, "junction"));
      return;
    }
    ctx.hint("hint.lineStart");
    return;
  }
  const fromNode = grid.nodes[drawFrom];
  if (!fromNode) {
    ctx.setDrawFrom(null);
    return;
  }
  let target: { id: string; pos: LonLat } | null =
    near && near.id !== drawFrom ? near : null;
  if (target) {
    // the one hard rule: grids of different substations stay separate
    const sa = stationOf(grid, drawFrom);
    const sb = stationOf(grid, target.id);
    if (sa && sb && sa !== sb) {
      ctx.hint("hint.crossStation");
      return;
    }
  }
  if (!target && !free) {
    // ending on an existing main cable taps it: split at the click point
    // and connect there (Ctrl skips this for deliberately parallel runs)
    const taps = grid.lines.filter((l) => l.from !== drawFrom && l.to !== drawFrom);
    const gs = snapToGridLines(taps, p, graph.toM, NODE_JOIN_M);
    const tapped = gs ? grid.lines.find((l) => l.id === gs.lineId) : undefined;
    if (gs && tapped) {
      const sa = stationOf(grid, drawFrom);
      const sb = stationOf(grid, tapped.from);
      if (sa && sb && sa !== sb) {
        ctx.hint("hint.crossStation");
        return;
      }
      target = { id: splitAt(ctx, gs, tapped, "junction"), pos: gs.point };
    }
  }
  let geometry: LonLat[];
  let lengthM: number;
  let newPos: LonLat | undefined;
  if (free) {
    // Ctrl held: straight segment to exactly where clicked (or the node hit)
    const toPos = target ? target.pos : p;
    geometry = [fromNode.pos, toPos];
    lengthM = distM(ctx, fromNode.pos, toPos);
    newPos = target ? undefined : p;
  } else {
    if (!sn && !target) {
      ctx.hint("hint.offStreet");
      return;
    }
    const fromSnap = snapToStreets(graph, fromNode.pos, 30);
    const toSnap = target ? snapToStreets(graph, target.pos, 30) : sn;
    const route = fromSnap && toSnap ? routeOnStreets(graph, fromSnap, toSnap) : null;
    if (route) {
      geometry = route.geometry;
      lengthM = route.lengthM;
    } else if (fromSnap && toSnap) {
      ctx.hint("hint.noRoute");         // both on streets but unreachable
      return;
    } else {
      // one endpoint sits off-street (Ctrl-placed earlier): straight segment
      const toPos = target ? target.pos : toSnap!.point;
      geometry = [fromNode.pos, toPos];
      lengthM = distM(ctx, fromNode.pos, toPos);
    }
    newPos = target ? undefined : (toSnap ?? sn)!.point;
  }
  if (lengthM < 0.5) return;
  const toId = target ? target.id : newId("n");
  ctx.dispatch({
    type: "addLine", from: drawFrom, toId,
    toPos: target ? undefined : newPos,
    geometry, lengthM, cable: ctx.drawCable,
  });
  ctx.setDrawFrom(toId);                                    // keep chaining
};

const cabinet: ToolHandler = (ctx, p) => {
  const { grid, graph } = ctx;
  const near = nearestNode(grid, p, graph.toM, NODE_JOIN_M, lvEndpoint);
  if (near?.kind === "junction") {
    ctx.dispatch({ type: "cabinetAtNode", nodeId: near.id });
    ctx.setSelection({ kind: "cabinet", id: near.id });
    return;
  }
  const gs = snapToGridLines(grid.lines, p, graph.toM, CABINET_SNAP_M);
  const tapped = gs ? grid.lines.find((l) => l.id === gs.lineId) : undefined;
  if (!gs || !tapped) {
    ctx.hint("hint.cabinetMiss");
    return;
  }
  const nodeId = splitAt(ctx, gs, tapped);   // no kind -> the split makes a cabinet
  ctx.setSelection({ kind: "cabinet", id: nodeId });
};

// ----- MV layer tools: everything places FREELY (no street snapping) ------ //

const hvstation: ToolHandler = (ctx, p) => {
  const id = newId("u");
  ctx.dispatch({ type: "placeHvStation", id, pos: p });
  ctx.setTool("pan");
  ctx.setSelection({ kind: "node", id });
};

const consumer: ToolHandler = (ctx, p) => {
  const id = newId("v");
  ctx.dispatch({ type: "placeConsumer", id, pos: p, ctype: "charge" });
  ctx.setTool("pan");
  ctx.setSelection({ kind: "node", id });
};

const gen: ToolHandler = (ctx, p) => {
  const id = newId("g");
  ctx.dispatch({ type: "placeGen", id, pos: p, gtype: "wind" });
  ctx.setTool("pan");
  ctx.setSelection({ kind: "node", id });
};

const mvline: ToolHandler = (ctx, p) => {
  const { grid, graph, drawFrom } = ctx;
  if (!ctx.hvStations.length) {
    ctx.hint("hint.needHv");
    return;
  }
  const near = nearestNode(grid, p, graph.toM, NODE_JOIN_M, mvEndpoint);
  if (!drawFrom) {
    if (near) {
      ctx.setDrawFrom(near.id);
      return;
    }
    const gs = snapToGridLines(grid.lines, p, graph.toM, CABINET_SNAP_M, "mv");
    const tapped = gs ? grid.lines.find((l) => l.id === gs.lineId) : undefined;
    if (gs && tapped) {
      ctx.setDrawFrom(splitAt(ctx, gs, tapped, "junction"));
      return;
    }
    ctx.hint("hint.mvlineStart");
    return;
  }
  const fromNode = grid.nodes[drawFrom];
  if (!fromNode) {
    ctx.setDrawFrom(null);
    return;
  }
  let target: { id: string; pos: LonLat } | null =
    near && near.id !== drawFrom ? near : null;
  if (target) {
    const sa = sourceOf(grid, drawFrom, "mv");
    const sb = sourceOf(grid, target.id, "mv");
    if (sa && sb && sa !== sb) {
      ctx.hint("hint.crossHv");
      return;
    }
  }
  if (!target) {
    // ending on an existing MV line taps it (straight split)
    const taps = grid.lines.filter((l) => l.from !== drawFrom && l.to !== drawFrom);
    const gs = snapToGridLines(taps, p, graph.toM, NODE_JOIN_M, "mv");
    const tapped = gs ? grid.lines.find((l) => l.id === gs.lineId) : undefined;
    if (gs && tapped) {
      const sa = sourceOf(grid, drawFrom, "mv");
      const sb = sourceOf(grid, tapped.from, "mv");
      if (sa && sb && sa !== sb) {
        ctx.hint("hint.crossHv");
        return;
      }
      target = { id: splitAt(ctx, gs, tapped, "junction"), pos: gs.point };
    }
  }
  const toPos = target ? target.pos : p;
  const lengthM = distM(ctx, fromNode.pos, toPos);
  if (lengthM < 0.5) return;
  const toId = target ? target.id : newId("n");
  ctx.dispatch({
    type: "addLine", from: drawFrom, toId,
    toPos: target ? undefined : p,
    geometry: [fromNode.pos, toPos], lengthM, cable: ctx.mvCable, layer: "mv",
  });
  ctx.setDrawFrom(toId);
};

/** Tools that edit on a plain map click; pan/select/house are handled elsewhere. */
export const editTools: Partial<Record<Tool, ToolHandler>> = {
  station, line, cabinet, hvstation, consumer, gen, mvline,
};
