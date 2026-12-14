import { describe, expect, it } from "vitest";
import { inspectorPlace, pictureRoom, roomRight } from "./inspectorPlace.ts";

describe("where the Inspector is in the focused view", () => {
  it("is beside the picture from a view of 832, and aside under it", () => {
    expect(inspectorPlace(1280, false)).toBe("beside");
    expect(inspectorPlace(832, false)).toBe("beside");
    expect(inspectorPlace(831.5, false)).toBe("aside");
    expect(inspectorPlace(831, false)).toBe("aside");
    expect(inspectorPlace(720, false)).toBe("aside");
  });

  it("is over the picture under 832 only once brought over", () => {
    expect(inspectorPlace(831, true)).toBe("over");
    expect(inspectorPlace(720, true)).toBe("over");
    // At 832 and wider there is nothing to bring over: it is beside.
    expect(inspectorPlace(832, true)).toBe("beside");
  });

  it("leaves the Inspector's 392 to the picture only while beside", () => {
    expect(pictureRoom("beside")).toBe(392);
    expect(pictureRoom("aside")).toBe(0);
    expect(pictureRoom("over")).toBe(0);
  });

  it("ends the video's room at the Inspector's left edge while it is over", () => {
    expect(roomRight(720, "over")).toBe(340);
    expect(roomRight(831, "over")).toBe(451);
    expect(roomRight(720, "aside")).toBe(720);
    // Beside, the stage already ends at the Inspector.
    expect(roomRight(888, "beside")).toBe(888);
  });
});
