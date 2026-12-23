import { describe, expect, it } from "vitest";
import { inventoryEventLabel, inventoryStatusLabel, inventoryStatusVariant } from "@/features/inventaris/utils";

describe("inventory unit status presentation", () => {
  it("keeps sold and inactive as separate operator-facing states", () => {
    expect(inventoryStatusLabel("sold")).toBe("Terjual");
    expect(inventoryStatusLabel("inactive")).toBe("Dinonaktifkan");
    expect(inventoryStatusVariant("sold")).toBe("secondary");
    expect(inventoryStatusVariant("inactive")).toBe("outline");
  });

  it("translates persisted lower-case unit events into operator-friendly Indonesian", () => {
    expect(inventoryEventLabel("unit_deactivated")).toBe("Unit dinonaktifkan");
    expect(inventoryEventLabel("unit_sold")).toBe("Unit terjual");
    expect(inventoryEventLabel("location_changed")).toBe("Lokasi dipindahkan");
  });
});
