export type EligibilityStaff = {
  id: string;
};

export type StaffServiceLink = {
  staff_id: string;
  service_id: string;
};

export type StaffServiceVariantLink = {
  staff_id: string;
  service_variant_id: string;
};

/**
 * Staff an appointment can go to. Someone made inactive is only kept on the
 * visits they already have (`visitStaffIds`).
 */
export function bookableStaff<T extends EligibilityStaff & { status: string | null }>(
  staffList: T[],
  visitStaffIds: string[] = [],
): T[] {
  return staffList.filter(
    (staff) => staff.status !== "Inactive" || visitStaffIds.includes(staff.id),
  );
}

/**
 * Staff who can perform a catalog selection.
 * Variant assignments win when present; otherwise service assignments.
 * With no catalog selection (or no assignments), every staff member is eligible
 * so the visit-level Personeel field can stay visible before a service is picked.
 */
export function eligibleStaffFor<T extends EligibilityStaff>(
  staffList: T[],
  serviceId: string,
  variantId: string,
  serviceLinks: StaffServiceLink[],
  variantLinks: StaffServiceVariantLink[],
): T[] {
  const variantStaff = variantLinks
    .filter((link) => link.service_variant_id === variantId)
    .map((link) => link.staff_id);
  if (variantId && variantStaff.length > 0) {
    return staffList.filter((staff) => variantStaff.includes(staff.id));
  }

  const serviceStaff = serviceLinks
    .filter((link) => link.service_id === serviceId)
    .map((link) => link.staff_id);
  if (serviceId && serviceStaff.length > 0) {
    return staffList.filter((staff) => serviceStaff.includes(staff.id));
  }

  return staffList;
}

/**
 * Keep the visit staff when they can still perform the catalog selection.
 * Otherwise return empty so the picker stays visible without blocking the service.
 */
export function staffIdIfEligible<T extends EligibilityStaff>(
  staffId: string,
  eligible: T[],
): string {
  if (!staffId) return "";
  return eligible.some((staff) => staff.id === staffId) ? staffId : "";
}

/**
 * Who does each treatment of a new visit, given who can do each. One person for
 * all of it when possible: the first preferred who can, else the first in the
 * list. When nobody can do everything the treatments are split the same way.
 */
export function assignVisitStaff(eligible: string[][], preferred: string[]): string[] {
  const choose = (ids: string[]) =>
    preferred.find((id) => ids.includes(id)) ?? ids[0] ?? "";
  const shared = staffForEvery(eligible);
  return eligible.map((ids) => choose(shared.length > 0 ? shared : ids));
}

/** Staff who can do every treatment. */
export function staffForEvery(eligible: string[][]): string[] {
  return (eligible[0] ?? []).filter((id) => eligible.every((ids) => ids.includes(id)));
}

/**
 * Radix Select needs the current value in its item list. If visit staff is
 * still selected (for example an existing appointment) but not in the filtered
 * eligible set, keep them in the options without hiding the field.
 */
export function staffOptionsForSelect<T extends EligibilityStaff>(
  eligible: T[],
  staffList: T[],
  selectedStaffId: string,
): T[] {
  if (!selectedStaffId) return eligible;
  if (eligible.some((staff) => staff.id === selectedStaffId)) return eligible;
  const selected = staffList.find((staff) => staff.id === selectedStaffId);
  return selected ? [selected, ...eligible] : eligible;
}
