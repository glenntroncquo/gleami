import { supabase } from '@/lib/supabase';

/** Live tables/RPCs exist; generated types in this repo predate memberships. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const live = supabase as any;

/**
 * System `role` rows (scope=location). Live `role` has RLS and no SELECT policy,
 * so the client cannot look these up — these IDs are the catalog rows from
 * `kvhinnhnwgvdpzggdnxs` (never mutate system roles).
 */
const SYSTEM_LOCATION_ROLE_STYLIST = '09ea05b0-3ec1-4481-a6b8-21bc4bfa2a44';

export type Staff = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string;
  phone: string | null;
  status: string | null;
  image_path: string | null;
  user_id?: string | null;
};

export type StaffFields = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  status: string;
};

const STAFF_SELECT = 'id, first_name, last_name, email, phone, status, image_path, user_id';

export function requireLocationId(locationId: string | null | undefined): string {
  if (!locationId) {
    throw new Error('locationId is required');
  }
  return locationId;
}

async function resolveNewStaffRoleId(): Promise<string> {
  const { data } = await live
    .from('role')
    .select('id, name')
    .eq('is_system', true)
    .eq('scope', 'location')
    .eq('name', 'stylist');

  const rows = (Array.isArray(data) ? data : []) as { id?: string; name?: string }[];
  const stylist = rows.find((row) => row.name === 'stylist' && typeof row.id === 'string');
  if (stylist?.id) return stylist.id;
  return SYSTEM_LOCATION_ROLE_STYLIST;
}

function isMissingMembershipUserIdError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { code?: string; message?: string };
  const message = (record.message ?? '').toLowerCase();
  return (
    record.code === '23502' ||
    (message.includes('user_id') && (message.includes('null') || message.includes('not-null') || message.includes('not null')))
  );
}

async function insertLocationMembershipForStaff(
  staffId: string,
  locationId: string,
  userId: string | null | undefined
): Promise<void> {
  const roleId = await resolveNewStaffRoleId();
  const row: Record<string, unknown> = {
    location_id: locationId,
    role_id: roleId,
    is_active: true,
    staff_id: staffId,
  };
  if (userId) {
    row.user_id = userId;
  }

  const { error } = await live.from('location_membership').insert(row);
  if (error) throw error;
}

export async function fetchAllStaff(companyId: string): Promise<Staff[]> {
  const { data, error } = await supabase
    .from('staff')
    .select(STAFF_SELECT)
    .eq('company_id', companyId)
    .order('first_name', { ascending: true });

  if (error) throw error;
  return data ?? [];
}

export async function fetchStaffMember(staffId: string): Promise<Staff | null> {
  const { data, error } = await supabase.from('staff').select(STAFF_SELECT).eq('id', staffId).maybeSingle();
  if (error) throw error;
  return data;
}

export async function createStaff(companyId: string, fields: StaffFields, locationId: string): Promise<Staff> {
  const shopId = requireLocationId(locationId);
  const { data, error } = await supabase
    .from('staff')
    .insert({
      company_id: companyId,
      first_name: fields.firstName || null,
      last_name: fields.lastName || null,
      email: fields.email,
      phone: fields.phone || null,
      status: fields.status || null,
    })
    .select(STAFF_SELECT)
    .single();

  if (error) throw error;

  try {
    await insertLocationMembershipForStaff(data.id, shopId, data.user_id);
  } catch (membershipError) {
    // Live location_membership.user_id is NOT NULL + FK to auth.users.
    // Bookable staff created from this screen usually have no login yet —
    // keep the staff row so the company directory still works.
    if (!data.user_id && isMissingMembershipUserIdError(membershipError)) {
      return data;
    }
    await supabase.from('staff').delete().eq('id', data.id);
    throw membershipError;
  }

  return data;
}

export async function updateStaff(staffId: string, fields: Partial<StaffFields>): Promise<void> {
  const patch: {
    first_name?: string | null;
    last_name?: string | null;
    email?: string;
    phone?: string | null;
    status?: string | null;
  } = {};
  if (fields.firstName !== undefined) patch.first_name = fields.firstName || null;
  if (fields.lastName !== undefined) patch.last_name = fields.lastName || null;
  if (fields.email !== undefined) patch.email = fields.email;
  if (fields.phone !== undefined) patch.phone = fields.phone || null;
  if (fields.status !== undefined) patch.status = fields.status || null;

  const { error } = await supabase.from('staff').update(patch).eq('id', staffId);
  if (error) throw error;
}

export async function updateStaffImagePath(staffId: string, companyId: string, imagePath: string): Promise<void> {
  const { error } = await supabase.from('staff').update({ image_path: imagePath }).eq('id', staffId).eq('company_id', companyId).select('id').single();
  if (error) throw error;
}

/** Services this person can be booked for at one location. */
export async function fetchStaffServiceIds(staffId: string, locationId: string): Promise<string[]> {
  const { data, error } = await live
    .from('staff_service')
    .select('service_id')
    .eq('staff_id', staffId)
    .eq('location_id', locationId);
  if (error) throw error;
  return ((data ?? []) as { service_id: string }[]).map((row) => row.service_id);
}

export async function updateStaffServices(input: {
  staffId: string;
  companyId: string;
  locationId: string;
  added: string[];
  removed: string[];
}): Promise<void> {
  const { staffId, companyId, locationId, added, removed } = input;
  if (added.length > 0) {
    const { error } = await live.from('staff_service').upsert(
      added.map((serviceId) => ({ staff_id: staffId, service_id: serviceId, company_id: companyId, location_id: locationId })),
      { onConflict: 'staff_id,location_id,service_id', ignoreDuplicates: true }
    );
    if (error) throw error;
  }
  if (removed.length > 0) {
    const { error } = await live
      .from('staff_service')
      .delete()
      .eq('staff_id', staffId)
      .eq('location_id', locationId)
      .in('service_id', removed);
    if (error) throw error;
  }
}

export type ScheduleRule = {
  id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
};

function padTime(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatTimeOfDay(hours: number, minutes: number): string {
  return `${padTime(hours)}:${padTime(minutes)}:00`;
}

export function parseTimeOfDay(value: string): { hours: number; minutes: number } {
  const timePart = value.includes('T') ? (value.split('T')[1] ?? '00:00:00') : value;
  const [hh, mm] = timePart.split(':');
  return { hours: Number(hh) || 0, minutes: Number(mm) || 0 };
}

export async function fetchScheduleRules(staffId: string, companyId: string, locationId?: string): Promise<ScheduleRule[]> {
  let query = supabase
    .from('staff_schedule_rule')
    .select('id, day_of_week, start_time, end_time')
    .eq('staff_id', staffId)
    .eq('company_id', companyId)
    .eq('is_active', true)
    .order('day_of_week', { ascending: true });
  if (locationId) query = query.eq('location_id', locationId);
  const { data, error } = await query;

  if (error) throw error;
  return (data as ScheduleRule[]) ?? [];
}

export async function createScheduleRule(
  staffId: string,
  companyId: string,
  dayOfWeek: number,
  startHours: number,
  startMinutes: number,
  endHours: number,
  endMinutes: number,
  locationId: string
): Promise<void> {
  const shopId = requireLocationId(locationId);
  const { error } = await supabase.from('staff_schedule_rule').insert({
    staff_id: staffId,
    company_id: companyId,
    location_id: shopId,
    day_of_week: dayOfWeek,
    start_time: formatTimeOfDay(startHours, startMinutes),
    end_time: formatTimeOfDay(endHours, endMinutes),
    is_active: true,
  });
  if (error) throw error;
}

export async function updateScheduleRule(
  id: string,
  startHours: number,
  startMinutes: number,
  endHours: number,
  endMinutes: number
): Promise<void> {
  const { error } = await supabase
    .from('staff_schedule_rule')
    .update({
      start_time: formatTimeOfDay(startHours, startMinutes),
      end_time: formatTimeOfDay(endHours, endMinutes),
    })
    .eq('id', id);
  if (error) throw error;
}

export async function deleteScheduleRule(id: string): Promise<void> {
  const { error } = await supabase.from('staff_schedule_rule').delete().eq('id', id);
  if (error) throw error;
}

/** Writes one weekday as an ordered list of shifts. Extra existing rows are removed after the new ones succeed. */
export async function replaceDayScheduleRules(
  staffId: string,
  companyId: string,
  locationId: string,
  dayOfWeek: number,
  existingIds: string[],
  slots: { id: string | null; startHours: number; startMinutes: number; endHours: number; endMinutes: number }[]
): Promise<void> {
  const kept = new Set<string>();
  for (const slot of slots) {
    if (slot.id && existingIds.includes(slot.id) && !kept.has(slot.id)) {
      kept.add(slot.id);
      await updateScheduleRule(slot.id, slot.startHours, slot.startMinutes, slot.endHours, slot.endMinutes);
    } else {
      await createScheduleRule(
        staffId,
        companyId,
        dayOfWeek,
        slot.startHours,
        slot.startMinutes,
        slot.endHours,
        slot.endMinutes,
        locationId
      );
    }
  }
  await Promise.all(existingIds.filter((id) => !kept.has(id)).map((id) => deleteScheduleRule(id)));
}

export type ScheduleException = {
  id: string;
  starts_at: string;
  ends_at: string;
  kind: 'unavailable' | 'available_addition';
};

export async function fetchTimeOff(staffId: string, companyId: string, locationId?: string): Promise<ScheduleException[]> {
  let query = supabase
    .from('staff_schedule_exception')
    .select('id, starts_at, ends_at, kind')
    .eq('staff_id', staffId)
    .eq('company_id', companyId)
    .eq('kind', 'unavailable')
    .order('starts_at', { ascending: false });
  if (locationId) query = query.eq('location_id', locationId);
  const { data, error } = await query;

  if (error) throw error;
  return (data as ScheduleException[]) ?? [];
}

function startOfLocalDay(date: Date) {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return day;
}

function eachLocalDay(start: Date, end: Date) {
  const days: Date[] = [];
  const cursor = startOfLocalDay(start);
  const last = startOfLocalDay(end);
  while (cursor.getTime() <= last.getTime()) {
    days.push(new Date(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

/** Inserts one single-day absence per calendar day in [date, endDate]. */
export async function createTimeOff(
  staffId: string,
  companyId: string,
  date: Date,
  startHours: number,
  startMinutes: number,
  endHours: number,
  endMinutes: number,
  locationId: string,
  endDate: Date = date
): Promise<void> {
  const shopId = requireLocationId(locationId);
  const isEndOfDay = endHours === 23 && endMinutes === 59;
  const rows = eachLocalDay(date, endDate).map((day) => {
    const start = new Date(day);
    start.setHours(startHours, startMinutes, 0, 0);
    const end = new Date(day);
    end.setHours(endHours, endMinutes, isEndOfDay ? 59 : 0, 0);
    return {
      staff_id: staffId,
      company_id: companyId,
      location_id: shopId,
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      kind: 'unavailable' as const,
    };
  });

  const { error } = await supabase.from('staff_schedule_exception').insert(rows);
  if (error) throw error;
}

export async function deleteTimeOff(id: string): Promise<void> {
  const { error } = await supabase.from('staff_schedule_exception').delete().eq('id', id);
  if (error) throw error;
}

export type TimeOffEntry = { id: string; staff_id: string; starts_at: string; ends_at: string };

export async function fetchTimeOffById(id: string): Promise<TimeOffEntry | null> {
  const { data, error } = await supabase
    .from('staff_schedule_exception')
    .select('id, staff_id, starts_at, ends_at')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Absences overlapping [start, end) at one location, for calendar overviews. */
export async function fetchAbsences(companyId: string, locationId: string, start: Date, end: Date): Promise<TimeOffEntry[]> {
  const { data, error } = await supabase
    .from('staff_schedule_exception')
    .select('id, staff_id, starts_at, ends_at')
    .eq('company_id', companyId)
    .eq('location_id', locationId)
    .eq('kind', 'unavailable')
    .lt('starts_at', end.toISOString())
    .gt('ends_at', start.toISOString())
    .order('starts_at', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function updateTimeOff(
  id: string,
  staffId: string,
  date: Date,
  startHours: number,
  startMinutes: number,
  endHours: number,
  endMinutes: number
): Promise<void> {
  const start = new Date(date);
  start.setHours(startHours, startMinutes, 0, 0);
  const end = new Date(date);
  const isEndOfDay = endHours === 23 && endMinutes === 59;
  end.setHours(endHours, endMinutes, isEndOfDay ? 59 : 0, 0);

  const { error } = await supabase
    .from('staff_schedule_exception')
    .update({ staff_id: staffId, starts_at: start.toISOString(), ends_at: end.toISOString() })
    .eq('id', id);
  if (error) throw error;
}
