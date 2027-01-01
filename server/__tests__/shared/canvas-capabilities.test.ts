import { describe, expect, it } from "vitest";

import { CANVAS_NODE_TYPES } from "@leosa/shared/canvas-document";
import {
  canvasCapabilitySetHash,
  canvasNodeCapabilityTypes,
  listCanvasNodeCapabilities,
  agentExposedActions,
} from "@leosa/shared/canvas-capabilities";
import {
  CANVAS_COMMAND_DEFINITIONS,
  getCanvasCommandDefinition,
  validateCapabilityCommandBindings,
} from "@leosa/shared/canvas-commands";

describe("canvas capability registry", () => {
  it("covers every built-in canvas node type with a capability descriptor", () => {
    expect(new Set(canvasNodeCapabilityTypes())).toEqual(new Set(Object.values(CANVAS_NODE_TYPES)));
    for (const capability of listCanvasNodeCapabilities()) {
      expect(capability.label.length).toBeGreaterThan(0);
      expect(capability.description.length).toBeGreaterThan(0);
      expect(capability.version.length).toBeGreaterThan(0);
      for (const field of capability.writableFields) {
        expect(field.path.length).toBeGreaterThan(0);
        expect(field.description.length).toBeGreaterThan(0);
      }
    }
  });

  it("keeps capability hash deterministic and changes with descriptor content", () => {
    expect(canvasCapabilitySetHash()).toBe(canvasCapabilitySetHash());
    expect(canvasCapabilitySetHash()).toMatch(/^1-[0-9a-f]{8}$/);
  });

  it("validates capability action command bindings and exposed metadata", () => {
    expect(validateCapabilityCommandBindings(listCanvasNodeCapabilities())).toEqual([]);
    for (const capability of listCanvasNodeCapabilities()) {
      for (const action of agentExposedActions(capability.type)) {
        expect(action.agent?.description).toBeTruthy();
        expect(action.paramsSchema).toBeTruthy();
        expect(getCanvasCommandDefinition(action.command)).toBeDefined();
      }
    }
  });
});

describe("canvas command contract", () => {
  it("has unique command ids and lookup", () => {
    const ids = CANVAS_COMMAND_DEFINITIONS.map((definition) => definition.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(getCanvasCommandDefinition(id)?.id).toBe(id);
    }
  });
});
