import {
  boardSheetFingerprint,
  buildBoardSheet,
  describeBoardKey,
  isBoardSheetPublishable,
} from "../boardSheet";
import {
  BOARD_STATE_KEY,
  createBoardConfig,
  formatLinkCode,
  loadBoardConfig,
  parseLinkCode,
  publishBoardSheet,
  saveBoardConfig,
  type StorageLike,
} from "../boardPublisher";

const HID = (code: number) => (0x07 << 16) | code;
const KEY_A = HID(0x04);
const KEY_D = HID(0x07);
const LCTRL = HID(0xe0);

const kp = {
  displayName: "Key Press",
  metadata: [
    { param1: [{ hidUsage: { keyboardMax: 0, consumerMax: 0 } }], param2: [] },
  ],
};
const layerTap = {
  displayName: "Alpha Layer-Tap",
  metadata: [
    {
      param1: [{ layerId: {} }],
      param2: [{ hidUsage: { keyboardMax: 0, consumerMax: 0 } }],
    },
  ],
};
const modTap = {
  displayName: "Alpha Mod-Tap",
  metadata: [
    {
      param1: [{ hidUsage: { keyboardMax: 0, consumerMax: 0 } }],
      param2: [{ hidUsage: { keyboardMax: 0, consumerMax: 0 } }],
    },
  ],
};
const trans = { displayName: "Transparent", metadata: [] };

const layers = [
  { id: 0, name: "Default" },
  { id: 3, name: "Function" },
];

class MemoryStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}

describe("describeBoardKey", () => {
  it("labels key presses", () => {
    expect(
      describeBoardKey({ behaviorId: 1, param1: KEY_A, param2: 0 }, kp, {
        layers,
      }),
    ).toEqual({ t: "A" });
  });

  it("splits layer-tap into tap key and hold layer name by layer id", () => {
    expect(
      describeBoardKey({ behaviorId: 2, param1: 3, param2: KEY_D }, layerTap, {
        layers,
      }),
    ).toEqual({ t: "D", h: "Function" });
  });

  it("splits mod-tap into tap key and hold modifier", () => {
    const key = describeBoardKey(
      { behaviorId: 3, param1: LCTRL, param2: KEY_A },
      modTap,
      { layers },
    );
    expect(key.t).toBe("A");
    expect(key.h).toMatch(/ctrl/i);
  });

  it("marks transparent keys and unknown behaviors", () => {
    expect(
      describeBoardKey({ behaviorId: 4, param1: 0, param2: 0 }, trans, {
        layers,
      }),
    ).toEqual({ t: "", k: "trans" });
    expect(
      describeBoardKey({ behaviorId: 9, param1: 0, param2: 0 }, undefined, {
        layers,
      }),
    ).toEqual({ t: "?" });
  });
});

function sampleSheet(notes = "") {
  return buildBoardSheet({
    title: "Aerogu34",
    keymap: {
      layers: [
        {
          id: 0,
          name: "Default",
          bindings: [
            { behaviorId: 1, param1: KEY_A, param2: 0 },
            { behaviorId: 4, param1: 0, param2: 0 },
          ],
        },
      ],
      availableLayers: 0,
      maxLayerNameLength: 20,
    },
    layout: {
      name: "default",
      keys: [
        { x: 0, y: 0, width: 100, height: 100, r: 0, rx: 0, ry: 0 },
        { x: 100, y: 0, width: 150, height: 100, r: 1500, rx: 100, ry: 0 },
      ],
    },
    behaviors: new Map([
      [1, kp],
      [4, trans],
    ]),
    notes,
    now: new Date("2026-12-01T00:00:00Z"),
  });
}

describe("buildBoardSheet", () => {
  it("builds geometry in key units and resolved labels", () => {
    const sheet = sampleSheet("Q+W = Esc");
    expect(sheet.geometry).toEqual([
      { x: 0, y: 0, w: 1, h: 1 },
      { x: 1, y: 0, w: 1.5, h: 1, r: 15, rx: 1, ry: 0 },
    ]);
    expect(sheet.layers[0].keys).toEqual([{ t: "A" }, { t: "", k: "trans" }]);
    expect(sheet.notes).toBe("Q+W = Esc");
    expect(isBoardSheetPublishable(sheet)).toBe(true);
  });

  it("fingerprint ignores the timestamp but not the content", () => {
    const a = sampleSheet();
    const b = { ...sampleSheet(), updatedAt: "2030-01-01T00:00:00Z" };
    expect(boardSheetFingerprint(a)).toBe(boardSheetFingerprint(b));
    expect(boardSheetFingerprint(sampleSheet("x"))).not.toBe(
      boardSheetFingerprint(a),
    );
  });
});

describe("board config and publishing", () => {
  it("round-trips config and link codes", () => {
    const storage = new MemoryStorage();
    const config = createBoardConfig();
    saveBoardConfig(storage, config);
    expect(loadBoardConfig(storage)).toEqual(config);
    expect(parseLinkCode(formatLinkCode(config))).toEqual({
      id: config.id,
      token: config.token,
    });
    expect(parseLinkCode("nope")).toBeNull();
  });

  it("uploads once and skips unchanged content", async () => {
    const storage = new MemoryStorage();
    const config = createBoardConfig();
    const fetchImpl = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    }));
    const sheet = sampleSheet();
    const first = await publishBoardSheet(storage, config, sheet, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(first.status).toBe("published");
    expect(fetchImpl).toHaveBeenCalledWith(
      `/api/board/${config.id}`,
      expect.objectContaining({
        method: "PUT",
        headers: expect.objectContaining({
          Authorization: `Bearer ${config.token}`,
        }),
      }),
    );
    expect(storage.getItem(BOARD_STATE_KEY)).not.toBeNull();
    const second = await publishBoardSheet(storage, config, sampleSheet(), {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(second.status).toBe("unchanged");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reports server errors", async () => {
    const storage = new MemoryStorage();
    const fetchImpl = jest.fn(async () => ({
      ok: false,
      status: 403,
      json: async () => ({ error: "forbidden" }),
    }));
    const result = await publishBoardSheet(
      storage,
      createBoardConfig(),
      sampleSheet(),
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    );
    expect(result).toEqual({ status: "error", message: "forbidden" });
  });
});
