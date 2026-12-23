import { beforeEach, describe, expect, it, vi } from "vitest";

const companyId = "11111111-1111-4111-8111-111111111111";
const serviceId = "22222222-2222-4222-8222-222222222222";
const variantId = "33333333-3333-4333-8333-333333333333";
const activeId = "44444444-4444-4444-8444-444444444444";
const inactiveId = "55555555-5555-4555-8555-555555555555";

const state = vi.hoisted(() => ({ inactive: new Set<string>() }));
const shared = "../../supabase/functions/_shared";

vi.mock("../../supabase/functions/_shared/location/resolve.ts", () => ({
  resolveBookingLocation: async () => ({ locationId: null, timezone: "Europe/Brussels" }),
}));
vi.mock("../../supabase/functions/_shared/location/repository.ts", () => ({ locationRepository: {} }));
vi.mock("../../supabase/functions/_shared/service/repository.ts", () => {
  const info = (name: string) => ({ firstName: name, lastName: null, imagePath: null });
  return {
    serviceRepository: {
      findVariantsWithPhasesByIds: async () => [{ id: variantId, clientDurationMinutes: 60, phases: [] }],
      findEligibleStaffForServices: async () => [
        { serviceId, staffId: activeId, staffInfo: info("Active") },
        { serviceId, staffId: inactiveId, staffInfo: info("Inactive") },
      ],
      findEligibleStaffForVariants: async () => [],
      findServicesByIds: async () => [{ bookingIntervalMinutes: 60 }],
    },
  };
});
vi.mock("../../supabase/functions/_shared/appointment/repository.ts", () => ({
  appointmentRepository: {
    findScheduleRulesForStaff: async ({ staffIds }: { staffIds: string[] }) =>
      staffIds.flatMap((staffId) =>
        [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
          staffId,
          dayOfWeek,
          startTime: "09:00:00",
          endTime: "12:00:00",
          effectiveFrom: null,
          effectiveTo: null,
          isActive: true,
        })),
      ),
    findScheduleExceptionsForStaff: async () => [],
    findBusyPhasesForStaff: async () => [],
  },
}));
vi.mock("../../supabase/functions/_shared/staff/repository.ts", () => ({
  staffRepository: {
    findInactiveIds: async (ids: string[]) => new Set(ids.filter((id) => state.inactive.has(id))),
    findManyByCompanyId: async () =>
      [null, "Active", "On Leave", "Inactive"].map((status) => ({ id: String(status), status })),
  },
}));

const start = new Date(Date.now() + 2 * 86_400_000);
const end = new Date(Date.now() + 4 * 86_400_000);

async function availability(staffId?: string) {
  const { getAvailabilityHandler } = await import(
    `${shared}/appointment/queries/availability/handler.ts`
  );
  return JSON.stringify(
    await getAvailabilityHandler({
      companyId,
      services: [{ serviceId, serviceVariantId: variantId, staffId }],
      startDate: start.toISOString(),
      endDate: end.toISOString(),
    }),
  );
}

describe("inactive staff", () => {
  beforeEach(() => {
    state.inactive = new Set();
  });

  it("offers everyone who is active", async () => {
    const result = await availability();
    expect(result).toContain(activeId);
    expect(result).toContain(inactiveId);
  });

  it("offers no slots of inactive staff", async () => {
    state.inactive = new Set([inactiveId]);
    const result = await availability();
    expect(result).toContain(activeId);
    expect(result).not.toContain(inactiveId);
  });

  it("offers nothing when inactive staff is asked for by id", async () => {
    expect(await availability(inactiveId)).toContain(inactiveId);
    state.inactive = new Set([inactiveId]);
    expect(await availability(inactiveId)).toBe("{}");
  });

  it("leaves inactive staff out of the public staff list", async () => {
    const { listStaffHandler } = await import(`${shared}/staff/queries/list/handler.ts`);
    const list = await listStaffHandler({ companyId });
    expect(list.map((staff: { id: string }) => staff.id)).toEqual(["null", "Active", "On Leave"]);
  });
});
