"use client";

import {
  useEffect,
  useMemo,
  useState,
  useCallback,
  useRef,
  type KeyboardEvent,
} from "react";
import {
  RiCalendarLine,
  RiDeleteBinLine,
  RiCloseLargeLine,
  RiLoader4Line,
  RiAddLine,
  RiEditLine,
  RiUserLine,
  RiWalkLine,
  RiPhoneLine,
  RiMailLine,
  RiCashLine,
  RiArrowDownSLine,
  RiArrowRightSLine,
  RiCalendarScheduleLine,
} from "@remixicon/react";
import {
  addMinutes,
  differenceInMinutes,
  format,
  isBefore,
  parseISO,
} from "date-fns";
import { createClient } from "@/lib/supabase/client";
import { inventoryClient } from "@/lib/inventory";
import type { TablesInsert } from "@/lib/types/supabase-types";
import { loadResolvedOrderItems } from "@/lib/api/orders/load-resolved-order-items";
import { toast } from "sonner";
import { useCompanyId, useLocationId } from "@/lib/company-util";
import { useAuth } from "@/providers/auth-provider";
import {
  asLocationClient,
  fetchServiceIdsForLocation,
  fetchStaffIdsForLocation,
  offeredServiceIdsForLocation,
  withLocationId,
} from "@/lib/location";
import { resolveLocationScopeIds } from "@/lib/async/fail-closed";
import { useTranslations } from "next-intl";
import { useIsMobile } from "@/hooks/use-mobile";
import { useFileUpload } from "@/hooks/use-file-upload";
import { useClientSearch, type ClientSearchResult } from "@/hooks/use-client-search";
import { ClientSearchListbox } from "@/components/client-search-listbox";
import { FicheCountBadge, FichePanel } from "@/components/fiche/fiche-panel";
import { useVisitFiche } from "@/hooks/use-fiche-session";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { FollowUpPanel } from "@/components/appointment/follow-up-panel";
import {
  StaffSelectAvatar,
  staffFullName,
} from "@/components/appointment/staff-select-avatar";
import { MomentPicker } from "@/components/appointment/moment-picker";
import { TreatmentPicker } from "@/components/appointment/treatment-picker";
import { useClientVisits } from "@/components/appointment/use-client-visits";

import type { CalendarEvent } from "@/components/event-calendar";
import { DefaultStartHour } from "@/components/event-calendar/constants";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useDateFnsLocale } from "@/lib/date-utils";
import { Input } from "@/components/ui/input";
import { TimeField } from "@/components/time-field";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "@/components/ui/sheet";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  ImagePlusIcon,
  XIcon,
} from "lucide-react";
import { ChevronDownIcon, SearchIcon } from "lucide-react";
import { CartItem as CartItemComponent } from "@/app/[locale]/pos/components/cart-item";
import {
  PaymentSection,
  getDefaultOrderDateTime,
  type SplitPayment,
} from "@/app/[locale]/pos/components/payment-section";
import { buildOrderCreatePayments } from "@/app/[locale]/pos/components/payment-methods";
import type {
  CartItem as CartItemType,
  Product as POSProduct,
  Service as POSService,
} from "@/app/[locale]/pos/components/types";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getSubtotal as calculateSubtotal,
  getTax as calculateTax,
  getDiscount as calculateDiscount,
  getTotal as calculateTotal,
} from "@/app/[locale]/pos/components/utils";
import type { CreateOrderWithPaymentV3Response } from "@/lib/api/pos/mutations/create-order";
import {
  EmbeddedPosSession,
  mapAppointmentSegmentsToInput,
  useAppointmentOrderStatus,
} from "@/components/embedded-pos";
import type { EmbeddedPosServiceInput } from "@/components/embedded-pos";
import {
  fetchClientHistory as fetchClientHistoryById,
  mergeClientHistory,
  type ClientHistory,
} from "@/lib/api/client/queries/fetch-client-history";

const HISTORY_PAGE_SIZE = 10;
import {
  formatBookedAsName,
  formatHistoryAppointmentTitle,
  formatHistoryOrderItemName,
  getHistoryPaymentVisualState as getHistoryOrderPaymentVisualState,
} from "@/lib/client-history/history-display-utils";
import { saveStaffAppointment } from "@/lib/api/calendar/mutations/save-staff-appointment";
import { staffEditErrorKey } from "@/lib/api/calendar/mutations/save-staff-appointment-payload";
import {
  customMinutes,
  minutesBetween,
  visitLength,
  visitMinutes,
  type VisitLength,
} from "@/lib/api/calendar/visit-length";
import { cancelStaffAppointment } from "@/lib/api/calendar/mutations/cancel-staff-appointment";
import {
  createStaffAppointment,
  fileToImageData,
  pickedClientId,
} from "@/lib/api/calendar/mutations/create-staff-appointment";
import {
  assignVisitStaff,
  bookableStaff,
  eligibleStaffFor,
  staffForEvery,
  staffOptionsForSelect,
  type StaffServiceLink,
  type StaffServiceVariantLink,
} from "@/lib/api/calendar/staff-eligibility";
import type {
  FollowUpDraft,
  PickInCalendarDone,
  VisitCatalog,
} from "@/lib/api/calendar/follow-up-placement";

interface AppointmentSheetProps {
  event: CalendarEvent | null;
  isOpen: boolean;
  onClose: () => void;
  onSave: (event: CalendarEvent) => void;
  onDelete: (eventId: string) => void;
  onRefresh?: () => void;
  /** Opens on the next appointment, as it was before going to the calendar. */
  followUpDraft?: FollowUpDraft | null;
  /** Only where there is a calendar to pick in. */
  /** Out of sight while its appointment is placed in the calendar; keeps what is filled in. */
  isHidden?: boolean;
  /** With `onDone` the sheet stays as it is; without, it is opened again with the draft. */
  onPickInCalendar?: (draft: FollowUpDraft, onDone?: PickInCalendarDone) => void;
}

interface Staff {
  id: string;
  first_name: string | null;
  last_name: string | null;
  image_path: string | null;
  user_id: string | null;
  status: string | null;
}

function activateWithKeyboard(event: KeyboardEvent<HTMLElement>) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    event.currentTarget.click();
  }
}

interface ServiceVariant {
  id: string;
  name: string;
  price: number;
  duration_in_minutes: number;
  actual_duration_in_minutes?: number | null;
  vat_rate?: number | null;
}

interface SelectedService {
  id: string;
  serviceId: string;
  serviceVariantId: string;
  staffId: string;
  service: Service;
  serviceVariant: ServiceVariant;
}

interface Service {
  id: string;
  name: string;
  description: string | null;
  company_id: string;
  service_variant: ServiceVariant[];
}

function variantFromEvent(
  variant:
    | NonNullable<CalendarEvent["service"]>["serviceVariant"]
    | undefined,
): ServiceVariant | null {
  if (!variant) return null;
  return {
    id: variant.id,
    name: variant.name,
    price: variant.price,
    duration_in_minutes: variant.durationInMinutes,
  };
}

/** The treatments as `visit-length` takes them. */
function treatmentsOfServices(services: SelectedService[]) {
  return services.map((item) => ({
    variantId: item.serviceVariantId,
    minutes: item.serviceVariant.duration_in_minutes || 0,
  }));
}

function selectedServicesFromEvent(
  event: CalendarEvent,
  catalog: Service[],
): SelectedService[] {
  const source =
    event.services && event.services.length > 0
      ? event.services
      : event.service
        ? [event.service]
        : [];

  return source.flatMap((eventTreatment, index) => {
    const catalogService = catalog.find((item) => item.id === eventTreatment.id);
    const catalogVariant = catalogService?.service_variant.find(
      (item) => item.id === eventTreatment.serviceVariant?.id,
    );
    const fallbackVariant = variantFromEvent(eventTreatment.serviceVariant);
    const serviceVariant = catalogVariant ?? fallbackVariant;
    if (!serviceVariant) return [];

    const service =
      catalogService ??
      ({
        id: eventTreatment.id,
        name: eventTreatment.name,
        description: null,
        company_id: "",
        service_variant: [serviceVariant],
      } satisfies Service);

    return [
      {
        id: `existing-${eventTreatment.id}-${serviceVariant.id}-${index}`,
        serviceId: eventTreatment.id,
        serviceVariantId: serviceVariant.id,
        staffId: eventTreatment.staffId || event.staff?.id || "",
        service,
        serviceVariant,
      },
    ];
  });
}

interface OrderPaymentEntry {
  id: string;
  payment_method: "cash" | "card" | "invoice" | "bank_transfer" | null;
  amount: number | null;
  amount_gross: number | null;
  status: string | null;
  payment_status: string | null;
  locked_at?: string | null;
  created_at: string | null;
}

interface OrderDialogData {
  id: string;
  order_number: string | null;
  total_amount: number | null;
  payment_status: string | null;
  fallback_item_labels?: string[];
  items: Array<{
    id: string;
    quantity: number | null;
    unit_price: number | null;
    total: number | null;
    discount_amount: number | null;
    product: { id: string; name: string | null } | null;
    service: { id: string; name: string | null } | null;
    service_variant:
      | {
          id: string;
          name: string | null;
          service: { id: string; name: string | null } | null;
        }
      | null;
  }>;
}

type AppointmentPickerProduct = POSProduct & {
  barcode?: string | null;
  product_line_id?: string | null;
  product_category_id?: string | null;
  product_line?: { id: string; name: string | null } | null;
  product_category?: { id: string; name: string | null } | null;
};

function formatClockTime(date: Date): string {
  const hours = date.getHours().toString().padStart(2, "0");
  const minutes = date.getMinutes().toString().padStart(2, "0");
  return `${hours}:${minutes}`;
}

export function AppointmentSheet({
  event,
  isOpen,
  onClose,
  onSave,
  onDelete,
  onRefresh,
  followUpDraft,
  isHidden = false,
  onPickInCalendar,
}: AppointmentSheetProps) {
  const t = useTranslations("appointments");
  const tPos = useTranslations();
  const isMobile = useIsMobile();
  const companyId = useCompanyId();
  const locationId = useLocationId();
  const { user } = useAuth();
  const appointmentRecordId = event?.appointmentId || "";

  const [startDate, setStartDate] = useState<Date>(new Date());
  const [endDate, setEndDate] = useState<Date>(new Date());
  const [startTime, setStartTime] = useState(`${DefaultStartHour}:00`);
  const [endTime, setEndTime] = useState("");
  // Set when the end time was chosen instead of following from the treatments.
  const [customLength, setCustomLength] = useState<VisitLength | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    treatment?: string;
    variant?: string;
    staff?: string;
    client?: string;
    startTime?: string;
    endTime?: string;
  }>({});
  const [startDateOpen, setStartDateOpen] = useState(false);
  const dateFnsLocale = useDateFnsLocale();
  const [staffList, setStaffList] = useState<Staff[]>([]);
  const [staffServiceLinks, setStaffServiceLinks] = useState<StaffServiceLink[]>(
    [],
  );
  const [staffServiceVariantLinks, setStaffServiceVariantLinks] = useState<
    StaffServiceVariantLink[]
  >([]);
  const [selectedStaffId, setSelectedStaffId] = useState<string>("");
  // Staff chosen by hand on a new visit goes before the signed-in one.
  const isStaffPickedRef = useRef(false);
  const [services, setServices] = useState<Service[]>([]);
  const [appointmentServices, setAppointmentServices] = useState<
    SelectedService[]
  >([]);
  const [editingIndex, setEditingIndex] = useState<number>(0);
  // A completed treatment row collapses into a summary card unless the user
  // explicitly reopens it; incomplete rows always show the pickers.
  const [isTreatmentEditorOpen, setIsTreatmentEditorOpen] = useState(false);
  const [clientEmail, setClientEmail] = useState<string>("");
  const [clientFirstName, setClientFirstName] = useState<string>("");
  const [clientLastName, setClientLastName] = useState<string>("");
  const [clientPhone, setClientPhone] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [staffNotes, setStaffNotes] = useState<string>("");
  // The note fields are hidden for now, except for a note the visit already has.
  const [savedNotes, setSavedNotes] = useState({ client: false, staff: false });
  const [staffImagePath, setStaffImagePath] = useState<string | null>(null);
  const [clientImagePath, setClientImagePath] = useState<string | null>(null);
  const [isStaffImageOpen, setIsStaffImageOpen] = useState<boolean>(false);
  const [isClientImageOpen, setIsClientImageOpen] = useState<boolean>(false);
  const [expandedHistoryImages, setExpandedHistoryImages] = useState<
    Set<string>
  >(new Set());
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [lastSaveTime, setLastSaveTime] = useState<number>(0);
  const [lastFormData, setLastFormData] = useState<string>("");

  // File upload configuration
  const maxSizeMB = 5;
  const maxSize = maxSizeMB * 1024 * 1024; // 5MB

  const [
    { files, isDragging, errors: uploadErrors },
    {
      handleDragEnter,
      handleDragLeave,
      handleDragOver,
      handleDrop,
      openFileDialog,
      removeFile,
      getInputProps,
    },
  ] = useFileUpload({
    accept: "image/*",
    maxSize,
  });

  const clientSearch = useClientSearch({ companyId });

  // View/Edit mode state
  const [isEditMode, setIsEditMode] = useState(false);
  const [detailTab, setDetailTab] = useState<
    "overview" | "history" | "fiche" | "payment"
  >("overview");
  const fiche = useVisitFiche(
    isOpen && !isEditMode && appointmentRecordId ? appointmentRecordId : null,
  );

  // History panel states
  const [clientHistory, setClientHistory] = useState<ClientHistory | null>(null);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [historyReady, setHistoryReady] = useState(false);
  const [clientPhoneReady, setClientPhoneReady] = useState(false);
  const phoneFetchedForClientIdRef = useRef<string | null>(null);
  const [historyPage, setHistoryPage] = useState(0);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [isLoadingMoreHistory, setIsLoadingMoreHistory] = useState(false);
  const historyClientIdRef = useRef<string | null>(null);
  const [pickedClient, setPickedClient] = useState<{
    id: string;
    email: string | null;
  } | null>(null);
  // A walk-in is a visit without a client record: the typed name is kept on
  // the visit, and no email, phone or reminder is involved.
  const [isWalkIn, setIsWalkIn] = useState(false);
  const [phoneMatch, setPhoneMatch] = useState<ClientSearchResult | null>(null);
  // Existing clients keep the name on the client record. Booking never
  // overwrites it; staff edit the name on the client page. A walk-in's name
  // lives on the visit, so it stays editable.
  const clientNamesLocked =
    !isWalkIn &&
    (Boolean(appointmentRecordId) ||
      Boolean(pickedClientId(pickedClient, clientEmail)));

  type PosSessionState =
    | { mode: "checkout"; services: EmbeddedPosServiceInput[] }
    | { mode: "order"; order: OrderDialogData };

  const [posSession, setPosSession] = useState<PosSessionState | null>(null);

  const orderStatus = useAppointmentOrderStatus(appointmentRecordId || undefined);

  // The next visit is booked in the panel the checkout also uses.
  const [isFollowUpOpen, setIsFollowUpOpen] = useState(Boolean(followUpDraft));
  // Only for coming back from the calendar; closing the panel starts over.
  const [resumedDraft, setResumedDraft] = useState(followUpDraft ?? null);
  const followUpButtonRef = useRef<HTMLButtonElement>(null);
  const thisVisitStart = new Date(event?.visitStart ?? event?.start ?? 0);
  const { visits: clientVisits, refresh: refreshClientVisits } = useClientVisits(
    isOpen && appointmentRecordId ? event?.client?.id : null,
    companyId,
  );
  // Newest first, so the last one after this visit is the first to come.
  const nextVisit = clientVisits.findLast(
    (visit) => visit.id !== appointmentRecordId && visit.start > thisVisitStart,
  );
  const showFollowUp =
    isFollowUpOpen && Boolean(appointmentRecordId) && !isEditMode && !posSession;
  const closeFollowUp = () => {
    setResumedDraft(null);
    setIsFollowUpOpen(false);
    requestAnimationFrame(() => followUpButtonRef.current?.focus({ preventScroll: true }));
  };

  // Cart panel states (legacy; POS UI uses EmbeddedPosSession)
  const [showCart, setShowCart] = useState(false);
  const [cart, setCart] = useState<CartItemType[]>([]);
  const [editingPriceIndex, setEditingPriceIndex] = useState<number | null>(
    null,
  );
  const [editingDiscountIndex, setEditingDiscountIndex] = useState<
    number | null
  >(null);
  const [priceInputWidths, setPriceInputWidths] = useState<
    Record<number, number>
  >({});
  const [discountInputWidths, setDiscountInputWidths] = useState<
    Record<number, number>
  >({});
  const priceSpanRefs = useRef<Map<number, HTMLSpanElement>>(new Map());
  const discountSpanRefs = useRef<Map<number, HTMLSpanElement>>(new Map());
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<
    "cash" | "card" | "invoice" | "bank_transfer"
  >("bank_transfer");
  const [splitPayments, setSplitPayments] = useState<SplitPayment[]>([
    { id: "payment-1", method: "bank_transfer", amount: 0 },
  ]);
  const [processing, setProcessing] = useState(false);
  const [showProcessButton, setShowProcessButton] = useState(false);
  const [showSimulateButton, setShowSimulateButton] = useState(false);
  const [orderResult, setOrderResult] =
    useState<CreateOrderWithPaymentV3Response | null>(null);
  const [pendingCardIntentIds, setPendingCardIntentIds] = useState<string[]>(
    [],
  );
  const companyReaderId: string | null = null;
  const [readerId, setReaderId] = useState<string>("");
  const [hasOrder, setHasOrder] = useState<boolean>(false);
  const [currentAppointmentOrder, setCurrentAppointmentOrder] =
    useState<OrderDialogData | null>(null);
  const [rightPanelMode, setRightPanelMode] = useState<"cart" | "order">(
    "cart",
  );
  const [selectedOrderDetail, setSelectedOrderDetail] =
    useState<OrderDialogData | null>(null);
  const [orderPayments, setOrderPayments] = useState<OrderPaymentEntry[]>([]);
  const [isLoadingOrderPayments, setIsLoadingOrderPayments] =
    useState<boolean>(false);
  const [isSavingOrderPayment, setIsSavingOrderPayment] =
    useState<boolean>(false);
  const [isDeletingOrder, setIsDeletingOrder] = useState<boolean>(false);
  const [deletingPaymentId, setDeletingPaymentId] = useState<string | null>(
    null,
  );
  const [pendingDeleteTarget, setPendingDeleteTarget] = useState<
    { type: "order" } | { type: "payment"; paymentId: string } | null
  >(null);
  const [editingPaymentId, setEditingPaymentId] = useState<string | null>(null);
  const [editingPaymentAmount, setEditingPaymentAmount] = useState<string>("");
  const [newPaymentMethod, setNewPaymentMethod] = useState<
    "cash" | "card" | "invoice" | "bank_transfer"
  >("cash");
  const [newPaymentAmount, setNewPaymentAmount] = useState<string>("");

  // Add Items Dialog states
  const [showAddItemsDialog, setShowAddItemsDialog] = useState(false);
  const [posProducts, setPosProducts] = useState<AppointmentPickerProduct[]>([]);
  const [posServices, setPosServices] = useState<POSService[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [selectedItemCategory, setSelectedItemCategory] = useState<
    "products" | "treatments"
  >("products");
  const [selectedServiceNav, setSelectedServiceNav] = useState<
    string | null
  >(null);
  const treatmentScrollRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const editingPaymentInputRef = useRef<HTMLInputElement | null>(null);

  // Get the currently editing treatment
  const currentService = appointmentServices[editingIndex];
  const selectedServiceId = currentService?.serviceId || "";
  const selectedServiceVariantId = currentService?.serviceVariantId || "";

  const completedServices = appointmentServices.filter(
    (s) => s.serviceId && s.serviceVariantId && s.serviceVariant,
  );
  const canAddTreatment =
    appointmentServices.length > 0 &&
    completedServices.length === appointmentServices.length;
  const treatmentSummary =
    completedServices.length > 0
      ? (() => {
          const price = completedServices.reduce(
            (sum, s) => sum + Number(s.serviceVariant.price || 0),
            0,
          );
          return {
            count: completedServices.length,
            minutes: completedServices.reduce(
              (sum, s) => sum + (s.serviceVariant.duration_in_minutes || 0),
              0,
            ),
            price: Number.isInteger(price) ? String(price) : price.toFixed(2),
          };
        })()
      : null;

  const pickableStaff = bookableStaff(
    staffList,
    appointmentRecordId && event
      ? [event.staff?.id, ...(event.services ?? []).map((s) => s.staffId)].filter(
          (id): id is string => Boolean(id),
        )
      : [],
  );
  const eligibleStaffIds = (item?: Pick<SelectedService, "serviceId" | "serviceVariantId">) =>
    eligibleStaffFor(
      pickableStaff,
      item?.serviceId ?? "",
      item?.serviceVariantId ?? "",
      staffServiceLinks,
      staffServiceVariantLinks,
    ).map((staff) => staff.id);
  const staffForAll = appointmentRecordId
    ? []
    : staffForEvery(appointmentServices.map(eligibleStaffIds));
  const selectableStaffIds =
    staffForAll.length > 0 ? staffForAll : eligibleStaffIds(currentService);
  const visitStaffOptions = staffOptionsForSelect(
    pickableStaff.filter((staff) => selectableStaffIds.includes(staff.id)),
    staffList,
    selectedStaffId,
  );

  // What the free times of a new visit are for.
  const slotSearch = {
    companyId,
    locationId,
    treatments:
      isOpen && !appointmentRecordId
        ? completedServices.map((item) => ({
            serviceId: item.serviceId,
            serviceVariantId: item.serviceVariantId,
            staffId: item.staffId || selectedStaffId,
            minutes: item.serviceVariant.duration_in_minutes,
          }))
        : [],
  };
  const changeStartDate = (date: Date) => {
    setStartDate(date);
    if (isBefore(endDate, date)) setEndDate(date);
    setError(null);
  };

  // Keeps a new visit on the signed-in staff member, or whoever can do it.
  const assignNewVisitStaff = (rows: SelectedService[], index: number) => {
    const mineId =
      bookableStaff(staffList).find((staff) => user?.id && staff.user_id === user.id)?.id ??
      "";
    const assigned = assignVisitStaff(
      rows.map(eligibleStaffIds),
      isStaffPickedRef.current ? [selectedStaffId, mineId] : [mineId, selectedStaffId],
    );
    setSelectedStaffId(assigned[index] ?? "");
    if (assigned.every(Boolean)) clearFieldError("staff");
    return rows.map((row, position) => ({ ...row, staffId: assigned[position] }));
  };

  const staffDisplayName = (staffId: string) => {
    const staff = staffList.find((s) => s.id === staffId);
    if (staff) return staffFullName(staff);
    return event?.services?.find((s) => s.staffId === staffId)?.staffName || "";
  };

  // A visit can have a different staff member per treatment.
  const eventTreatments = event
    ? selectedServicesFromEvent(event, services)
    : [];
  const storedTreatments = appointmentServices.filter((item) => item.serviceId);
  const viewTreatments =
    storedTreatments.length > 0 &&
    (eventTreatments.length === 0 ||
      (storedTreatments.length === eventTreatments.length &&
        storedTreatments.every(
          (item, index) => item.serviceId === eventTreatments[index]?.serviceId,
        )))
      ? storedTreatments
      : eventTreatments.length > 0
        ? eventTreatments
        : storedTreatments;
  const assignedStaffIds = [
    ...new Set(
      (appointmentRecordId && !isEditMode ? viewTreatments : appointmentServices)
        .map((item) => item.staffId || selectedStaffId)
        .filter(Boolean),
    ),
  ];
  const isMultiStaffVisit = assignedStaffIds.length > 1;

  const clearFieldError = (
    field: "treatment" | "variant" | "staff" | "startTime" | "endTime",
  ) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  // Debug log to check what event is being passed
  useEffect(() => {
    console.log("AppointmentSheet received event:", event);
    if (event) {
      console.log("Event details:", {
        id: event.id,
        title: event.title,
        serviceId: event.serviceId,
        staff: event.staff,
        client: event.client,
        service: event.service,
        start: event.start,
        end: event.end,
      });
      console.log("Event ID type:", typeof event.id, "Value:", event.id);
      console.log("Is this an edit operation?", !!event.id);
    } else {
      console.log("No event provided - this is a create operation");
    }
  }, [event]);


  useEffect(() => {
    console.log("here", event);
    if (event) {
      const start = new Date(event.visitStart ?? event.start);
      const end = new Date(event.visitEnd ?? event.end);
      setStartDate(start);
      setEndDate(end);
      setStartTime(formatClockTime(start));
      setEndTime(formatClockTime(end));
      // A visit keeps its length when it is edited.
      setCustomLength(
        event.appointmentId
          ? visitLength(
              (event.services ?? []).map((service) => ({
                variantId: service.serviceVariant?.id ?? "",
                minutes: service.serviceVariant?.durationInMinutes ?? 0,
              })),
              differenceInMinutes(end, start),
            )
          : null,
      );
      setError(null); // Reset error when opening sheet
    } else {
      resetForm();
    }
  }, [event]);

  // Reset edit mode and cart when sheet closes
  useEffect(() => {
    if (!isOpen) {
      setIsEditMode(false); // Reset to view mode when closing
      setShowCart(false); // Close cart panel when sheet closes
      setDetailTab("overview");
    } else if (appointmentRecordId) {
      // For existing appointments, start in view mode
      setIsEditMode(false);
      setDetailTab("overview");
    } else {
      // For new appointments, start in edit mode
      setIsEditMode(true);
    }
  }, [isOpen, appointmentRecordId]);

  // Fetch client history
  const fetchClientHistory = useCallback(async (email: string) => {
    if (!email || !email.trim() || !companyId) {
      setClientHistory(null);
      setHistoryReady(true);
      return;
    }

    setIsLoadingHistory(true);
    setHistoryReady(false);
    historyClientIdRef.current = null;
    setHistoryPage(0);
    setHistoryHasMore(false);
    try {
      const supabase = createClient();
      const { data: clientData, error: clientError } = await supabase
        .from("client")
        .select("id")
        .eq("company_id", companyId)
        .eq("email", email.trim().toLowerCase())
        .maybeSingle();

      if (clientError || !clientData) {
        setClientHistory(null);
        return;
      }

      historyClientIdRef.current = clientData.id;
      const { data, error, hasMore } = await fetchClientHistoryById(
        clientData.id,
        companyId ?? undefined,
        locationId,
        { limit: HISTORY_PAGE_SIZE, offset: 0 },
      );

      if (error || !data) {
        setClientHistory(null);
        return;
      }

      setClientHistory(data);
      setHistoryHasMore(hasMore);
    } catch (error) {
      console.error("Error fetching client history:", error);
      setClientHistory(null);
    } finally {
      setIsLoadingHistory(false);
      setHistoryReady(true);
    }
  }, [companyId, locationId]);

  const loadMoreHistory = useCallback(async () => {
    const clientId = historyClientIdRef.current;
    if (!clientId || isLoadingMoreHistory) return;

    setIsLoadingMoreHistory(true);
    try {
      const nextPage = historyPage + 1;
      const { data, error, hasMore } = await fetchClientHistoryById(
        clientId,
        companyId ?? undefined,
        locationId,
        { limit: HISTORY_PAGE_SIZE, offset: nextPage * HISTORY_PAGE_SIZE },
      );

      if (error || !data) return;

      setClientHistory((prev) => mergeClientHistory(prev, data));
      setHistoryPage(nextPage);
      setHistoryHasMore(hasMore);
    } catch (error) {
      console.error("Error loading more client history:", error);
    } finally {
      setIsLoadingMoreHistory(false);
    }
  }, [companyId, locationId, historyPage, isLoadingMoreHistory]);

  // Fetch history when clientEmail is available
  useEffect(() => {
    if (clientEmail.trim()) {
      fetchClientHistory(clientEmail);
    } else {
      setClientHistory(null);
      setHistoryReady(true);
    }
  }, [clientEmail, fetchClientHistory]);

  const getHistoryPaymentVisualState = useCallback(
    (
      appointment: {
        is_canceled: boolean | null;
        order: {
          payment_status: string | null;
        } | null;
      },
    ) => {
      if (appointment.is_canceled) {
        return {
          dotContainer: "bg-red-100 border-red-500",
          dot: "bg-red-500",
          label: tPos("appointments.cancel"),
          labelClass: "text-red-600",
        };
      }

      if (appointment.order?.payment_status === "paid") {
        return {
          dotContainer: "bg-green-100 border-green-500",
          dot: "bg-green-500",
          label: tPos("orders.statusLabels.paid"),
          labelClass: "text-green-600",
        };
      }

      if (appointment.order) {
        return {
          dotContainer: "bg-yellow-100 border-yellow-500",
          dot: "bg-yellow-500",
          label: tPos("orders.statusLabels.partial"),
          labelClass: "text-yellow-600",
        };
      }

      return {
        dotContainer: "bg-blue-100 border-blue-500",
        dot: "bg-blue-500",
        label: tPos("common.notAvailable"),
        labelClass: "text-gray-600",
      };
    },
    [tPos],
  );

  const clientDisplayName =
    clientFirstName && clientLastName
      ? { first_name: clientFirstName, last_name: clientLastName }
      : null;

  useEffect(() => {
    setPosSession(null);
  }, [event?.id]);

  const loadOrderPayments = useCallback(async (orderId: string) => {
    setIsLoadingOrderPayments(true);
    try {
      const supabase = inventoryClient();
      const { data, error } = await supabase
        .from("payment")
        .select(
          "id, payment_method, amount, amount_gross, status, payment_status, locked_at, created_at",
        )
        .eq("order_id", orderId)
        .order("created_at", { ascending: false });

      if (error) {
        toast.error(t("orderPanel.errors.loadPaymentsFailed"));
        setOrderPayments([]);
        return;
      }

      setOrderPayments((data || []) as OrderPaymentEntry[]);
    } catch (error) {
      console.error("Error loading order payments:", error);
      toast.error(t("orderPanel.errors.loadPaymentsFailed"));
      setOrderPayments([]);
    } finally {
      setIsLoadingOrderPayments(false);
    }
  }, [t]);

  const resetOrderPaymentForm = useCallback(() => {
    setEditingPaymentId(null);
    setEditingPaymentAmount("");
    setNewPaymentMethod("cash");
    setNewPaymentAmount("");
  }, []);

  const loadOrderItems = useCallback(async (orderId: string) => {
    return loadResolvedOrderItems(orderId);
  }, []);

  const openOrderDetailPanel = useCallback(
    async (order: OrderDialogData) => {
      const fullItems = await loadOrderItems(order.id);
      setSelectedOrderDetail(order);
      if (fullItems.length > 0) {
        setSelectedOrderDetail((prev) =>
          prev ? { ...prev, items: fullItems } : prev,
        );
      }
      setRightPanelMode("order");
      setShowCart(true);
      resetOrderPaymentForm();
      await loadOrderPayments(order.id);
    },
    [loadOrderItems, loadOrderPayments, resetOrderPaymentForm, setShowCart],
  );

  const handleEditOrderPayment = useCallback((payment: OrderPaymentEntry) => {
    if (payment.locked_at) return;
    setEditingPaymentId(payment.id);
    setEditingPaymentAmount((payment.amount_gross || 0).toFixed(2));
  }, []);

  useEffect(() => {
    if (!editingPaymentId) return;
    const timeout = window.setTimeout(() => {
      const input = editingPaymentInputRef.current;
      if (!input) return;
      input.focus();
      input.select();
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [editingPaymentId]);


  const getOrderPaymentsTotalPaid = useCallback(() => {
    return orderPayments.reduce((sum, p) => sum + (p.amount_gross || 0), 0);
  }, [orderPayments]);

  const parseMoneyInput = useCallback((value: string): number | null => {
    const normalized = value.trim().replace(",", ".");
    if (!normalized) return null;
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) return null;
    return Math.round(parsed * 100) / 100;
  }, []);

  const getRemainingPreview = useCallback(() => {
    if (!selectedOrderDetail) return 0;
    const totalAmount = selectedOrderDetail.total_amount || 0;
    const totalPaid = getOrderPaymentsTotalPaid();
    if (editingPaymentId) {
      const parsedEditAmount = parseMoneyInput(editingPaymentAmount);
      const safeDraftAmount =
        parsedEditAmount !== null && parsedEditAmount >= 0
          ? parsedEditAmount
          : 0;
      const editingAmount =
        orderPayments.find((p) => p.id === editingPaymentId)?.amount_gross || 0;
      return totalAmount - (totalPaid - editingAmount + safeDraftAmount);
    }

    const draftNewAmount = parseMoneyInput(newPaymentAmount);
    const safeNewAmount =
      draftNewAmount !== null && draftNewAmount >= 0
        ? draftNewAmount
        : 0;
    return totalAmount - (totalPaid + safeNewAmount);
  }, [
    selectedOrderDetail,
    getOrderPaymentsTotalPaid,
    parseMoneyInput,
    editingPaymentAmount,
    newPaymentAmount,
    editingPaymentId,
    orderPayments,
  ]);

  const handleSaveOrderPayment = useCallback(async () => {
    if (!selectedOrderDetail || !companyId) {
      toast.error(t("orderPanel.errors.missingOrderOrCompany"));
      return;
    }

    setIsSavingOrderPayment(true);
    try {
      const supabase = createClient();

      if (editingPaymentId) {
        if (!editingPaymentAmount.trim()) {
          toast.error(tPos("orders.error.invalidAmount"));
          return;
        }

        const amount = parseMoneyInput(editingPaymentAmount);
        if (amount === null || amount <= 0) {
          toast.error(tPos("orders.error.invalidAmount"));
          return;
        }

        const originalAmount =
          orderPayments.find((p) => p.id === editingPaymentId)?.amount_gross || 0;
        if (Math.abs(originalAmount - amount) < 0.0001) {
          return;
        }

        const { data: updatedPayment, error: updateError } = await supabase
          .from("payment")
          .update({
            amount,
            amount_gross: amount,
          })
          .eq("id", editingPaymentId)
          .eq("order_id", selectedOrderDetail.id)
          .eq("company_id", companyId)
          .select("id, amount_gross")
          .single();

        if (updateError) {
          toast.error(
            `${tPos("orders.error.paymentFailed")}: ${updateError.message}`,
          );
          return;
        }

        if (!updatedPayment) {
          toast.error(t("orderPanel.errors.updateNotApplied"));
          return;
        }
      } else {
        if (!newPaymentAmount.trim()) {
          toast.error(tPos("orders.error.invalidAmount"));
          return;
        }

        const amount = parseMoneyInput(newPaymentAmount);
        if (amount === null || amount <= 0) {
          toast.error(tPos("orders.error.invalidAmount"));
          return;
        }

        // location_id falls back to the salon's primary location (sync_company_id_from_location).
        const { error: insertError } = await supabase
          .from("payment")
          .insert({
            order_id: selectedOrderDetail.id,
            company_id: companyId,
            payment_method: newPaymentMethod,
            amount,
            amount_gross: amount,
            status: "succeeded",
            payment_status: "paid",
            paid_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
          } as TablesInsert<"payment">);

        if (insertError) {
          toast.error(
            `${tPos("orders.error.paymentFailed")}: ${insertError.message}`,
          );
          return;
        }
      }

      await loadOrderPayments(selectedOrderDetail.id);

      const supabaseAfter = createClient();
      const { data: refreshedPayments } = await supabaseAfter
        .from("payment")
        .select("amount_gross")
        .eq("order_id", selectedOrderDetail.id);

      const totalPaid = (refreshedPayments || []).reduce(
        (sum, p) => sum + (p.amount_gross || 0),
        0,
      );
      const totalAmount = selectedOrderDetail.total_amount || 0;
      const nextPaymentStatus = totalPaid >= totalAmount ? "paid" : "partial";

      await supabaseAfter
        .from("order")
        .update({
          amount_paid: totalPaid,
          payment_status: nextPaymentStatus,
        })
        .eq("id", selectedOrderDetail.id);

      setSelectedOrderDetail((prev) =>
        prev
          ? {
              ...prev,
              payment_status: nextPaymentStatus,
            }
          : prev,
      );

      resetOrderPaymentForm();
      if (clientEmail.trim()) {
        await fetchClientHistory(clientEmail);
      }
    } catch (error) {
      console.error("Error saving order payment:", error);
      toast.error(tPos("orders.error.paymentFailed"));
    } finally {
      setIsSavingOrderPayment(false);
    }
  }, [
    selectedOrderDetail,
    companyId,
    editingPaymentAmount,
    newPaymentAmount,
    editingPaymentId,
    newPaymentMethod,
    orderPayments,
    t,
    tPos,
    parseMoneyInput,
    loadOrderPayments,
    resetOrderPaymentForm,
    clientEmail,
    fetchClientHistory,
  ]);

  const handleDeleteOrderPayment = useCallback(
    async (paymentId: string) => {
      if (!selectedOrderDetail || !companyId) {
        toast.error(t("orderPanel.errors.missingOrderOrCompany"));
        return;
      }

      setDeletingPaymentId(paymentId);
      try {
        const supabase = createClient();
        const { error: deleteError } = await supabase
          .from("payment")
          .delete()
          .eq("id", paymentId)
          .eq("order_id", selectedOrderDetail.id)
          .eq("company_id", companyId);

        if (deleteError) {
          toast.error(
            `${t("orderPanel.errors.deletePaymentFailed")}: ${deleteError.message}`,
          );
          return;
        }

        await loadOrderPayments(selectedOrderDetail.id);

        const { data: refreshedPayments } = await supabase
          .from("payment")
          .select("amount_gross")
          .eq("order_id", selectedOrderDetail.id);

        const totalPaid = (refreshedPayments || []).reduce(
          (sum, p) => sum + (p.amount_gross || 0),
          0,
        );
        const totalAmount = selectedOrderDetail.total_amount || 0;
        const nextPaymentStatus = totalPaid >= totalAmount ? "paid" : "partial";

        await supabase
          .from("order")
          .update({
            amount_paid: totalPaid,
            payment_status: nextPaymentStatus,
          })
          .eq("id", selectedOrderDetail.id);

        setSelectedOrderDetail((prev) =>
          prev
            ? {
                ...prev,
                payment_status: nextPaymentStatus,
              }
            : prev,
        );

        if (editingPaymentId === paymentId) {
          setEditingPaymentId(null);
          setEditingPaymentAmount("");
        }

        if (clientEmail.trim()) {
          await fetchClientHistory(clientEmail);
        }
      } catch (error) {
        console.error("Error deleting payment:", error);
        toast.error(t("orderPanel.errors.deletePaymentFailed"));
      } finally {
        setDeletingPaymentId(null);
      }
    },
    [
      selectedOrderDetail,
      companyId,
      t,
      loadOrderPayments,
      editingPaymentId,
      clientEmail,
      fetchClientHistory,
    ],
  );

  const handleDeleteOrder = useCallback(async () => {
    if (!selectedOrderDetail || !companyId) {
      toast.error(t("orderPanel.errors.missingOrderOrCompany"));
      return;
    }

    setIsDeletingOrder(true);
    try {
      const supabase = createClient();

      const { error: paymentsDeleteError } = await supabase
        .from("payment")
        .delete()
        .eq("order_id", selectedOrderDetail.id)
        .eq("company_id", companyId);

      if (paymentsDeleteError) {
        toast.error(
          `${t("orderPanel.errors.deleteOrderFailed")}: ${paymentsDeleteError.message}`,
        );
        return;
      }

      const { error: orderItemsDeleteError } = await supabase
        .from("order_item")
        .delete()
        .eq("order_id", selectedOrderDetail.id);

      if (orderItemsDeleteError) {
        toast.error(
          `${t("orderPanel.errors.deleteOrderFailed")}: ${orderItemsDeleteError.message}`,
        );
        return;
      }

      const { error: orderDeleteError } = await supabase
        .from("order")
        .delete()
        .eq("id", selectedOrderDetail.id)
        .eq("company_id", companyId);

      if (orderDeleteError) {
        toast.error(
          `${t("orderPanel.errors.deleteOrderFailed")}: ${orderDeleteError.message}`,
        );
        return;
      }

      setOrderPayments([]);
      setSelectedOrderDetail(null);
      setCurrentAppointmentOrder(null);
      setHasOrder(false);
      setRightPanelMode("cart");
      setShowCart(false);
      resetOrderPaymentForm();

      onRefresh?.();
      if (clientEmail.trim()) {
        await fetchClientHistory(clientEmail);
      }
    } catch (error) {
      console.error("Error deleting order:", error);
      toast.error(t("orderPanel.errors.deleteOrderFailed"));
    } finally {
      setIsDeletingOrder(false);
    }
  }, [
    selectedOrderDetail,
    companyId,
    t,
    resetOrderPaymentForm,
    onRefresh,
    clientEmail,
    fetchClientHistory,
    setShowCart,
  ]);

  // Cart management functions
  const removeFromCart = useCallback((index: number) => {
    setCart((prev) => {
      const target = prev[index];
      if (target?.appointmentSegmentId || target?.isAppointmentItem) return prev;
      return prev.filter((_, i) => i !== index);
    });
  }, []);

  const updateQuantity = useCallback(
    (index: number, newQuantity: number) => {
      if (newQuantity <= 0) {
        setCart((prev) => {
          const target = prev[index];
          if (target?.appointmentSegmentId || target?.isAppointmentItem) return prev;
          return prev.filter((_, i) => i !== index);
        });
      } else {
        setCart((prev) =>
          prev.map((item, i) =>
            i === index ? { ...item, quantity: newQuantity } : item,
          ),
        );
      }
    },
    [],
  );

  const updatePrice = useCallback((index: number, newPrice: number) => {
    if (newPrice < 0) return;
    const roundedPrice = Math.round(newPrice * 100) / 100;
    setCart((prev) =>
      prev.map((item, i) =>
        i === index ? { ...item, price: roundedPrice } : item,
      ),
    );
  }, []);

  const updateDiscount = useCallback(
    (
      index: number,
      discountValue: number,
      discountType: "percentage" | "fixed",
    ) => {
      setCart((prev) => {
        const item = prev[index];
        if (!item) return prev;

        if (discountType === "percentage") {
          if (discountValue < 0 || discountValue > 100) return prev;
          const roundedDiscount = Math.round(discountValue * 10) / 10;
          return prev.map((item, i) =>
            i === index
              ? {
                  ...item,
                  discountType: "percentage",
                  discountPercentage: roundedDiscount,
                  discountAmount: undefined,
                }
              : item,
          );
        } else {
          // Fixed amount - cannot exceed item price
          const maxDiscount = item.price * item.quantity;
          if (discountValue < 0 || discountValue > maxDiscount) return prev;
          const roundedDiscount = Math.round(discountValue * 100) / 100;
          return prev.map((item, i) =>
            i === index
              ? {
                  ...item,
                  discountType: "fixed",
                  discountAmount: roundedDiscount,
                  discountPercentage: undefined,
                }
              : item,
          );
        }
      });
    },
    [],
  );

  const clearCart = useCallback(() => {
    setCart((prev) =>
      prev.filter((item) => item.appointmentSegmentId || item.isAppointmentItem),
    );
  }, []);

  // Fetch products and treatments for Add Items dialog
  const fetchItems = useCallback(async () => {
    if (!companyId) return;

    setLoadingItems(true);
    try {
      const supabase = createClient();
      const offeredIds = await offeredServiceIdsForLocation(
        asLocationClient(supabase),
        locationId,
      );

      const servicesQuery = supabase
        .from("service")
        .select(
          `
          id,
          name,
          service_variants:service_variant(id, name, price, client_duration_minutes, vat_rate, is_active, is_deleted)
        `,
        )
        .eq("is_active", true)
        .eq("is_deleted", false)
        .eq("company_id", companyId);

      const [productsRes, treatmentsRes] = await Promise.all([
        inventoryClient(supabase)
          .from("product")
          .select(
            "id, name, price_gross, stock_qty, sku, vat_rate, barcode, kind, product_line_id, product_category_id, product_line(id, name), product_category(id, name)",
          )
          .eq("active", true)
          .eq("company_id", companyId)
          .order("name"),
        offeredIds && offeredIds.length === 0
          ? Promise.resolve({ data: [] })
          : offeredIds
            ? servicesQuery.in("id", offeredIds)
            : servicesQuery,
      ]);

      setPosProducts(
        ((productsRes.data || []) as Array<AppointmentPickerProduct & { kind?: string | null }>).filter(
          (product) =>
            product.kind !== "professional" &&
            product.price_gross != null &&
            Number.isFinite(product.price_gross),
        ),
      );
      // Transform treatments data to match POSService type
      const transformedTreatments: POSService[] = (
        treatmentsRes.data || []
      ).map(
        (t: {
          id: string;
          name: string;
          price_options?: Array<{
            id: string;
            name: string;
            price: number;
            client_duration_minutes?: number;
            duration_in_minutes?: number;
            vat_rate: number | null;
            is_active?: boolean | null;
            is_deleted?: boolean | null;
          }>;
          service_variants?: Array<{
            id: string;
            name: string;
            price: number;
            client_duration_minutes: number;
            vat_rate: number | null;
            is_active?: boolean | null;
            is_deleted?: boolean | null;
          }>;
        }) => ({
          id: t.id,
          name: t.name,
          service_variants: (t.service_variants || t.price_options || [])
            .filter(
              (option) =>
                option.is_deleted !== true && option.is_active !== false,
            )
            .map((option) => ({
              id: option.id,
              name: option.name,
              price: option.price,
              vat_rate: option.vat_rate,
              duration_in_minutes: Number(
                option.client_duration_minutes ??
                  ("duration_in_minutes" in option
                    ? option.duration_in_minutes
                    : 0) ??
                  0,
              ),
            })),
        }),
      );
      setPosServices(transformedTreatments);
    } catch (error) {
      console.error("Error fetching items:", error);
      toast.error("Failed to load items");
    } finally {
      setLoadingItems(false);
    }
  }, [companyId, locationId]);

  // Add product to cart
  const handleAddProductToCart = useCallback(
    (product: AppointmentPickerProduct) => {
      if (product.price_gross == null || !Number.isFinite(product.price_gross)) {
        return;
      }
      const grossPrice = Math.round(product.price_gross * 100) / 100;

      const existingItem = cart.find(
        (item) => item.id === product.id && item.type === "product",
      );

      if (existingItem) {
        const index = cart.findIndex(
          (item) => item.id === product.id && item.type === "product",
        );
        updateQuantity(index, existingItem.quantity + 1);
      } else {
        setCart((prev) => [
          ...prev,
          {
            id: product.id,
            name: product.name || t("sheet.unnamedProduct"),
            price: grossPrice,
            quantity: 1,
            type: "product",
            stockQty: product.stock_qty || 0,
            vatRate: product.vat_rate || 21,
          },
        ]);
      }

    },
    [cart, updateQuantity, t],
  );

  // Add treatment to cart
  const handleAddServiceToCart = useCallback(
    (
      treatment: POSService,
      serviceVariant: {
        id: string;
        name: string;
        price: number;
        vat_rate?: number | null;
      },
    ) => {
      const grossPrice = Math.round((serviceVariant.price || 0) * 100) / 100;

      const existingItem = cart.find(
        (item) => item.serviceVariantId === serviceVariant.id,
      );

      if (existingItem) {
        const index = cart.findIndex(
          (item) => item.serviceVariantId === serviceVariant.id,
        );
        updateQuantity(index, existingItem.quantity + 1);
      } else {
        setCart((prev) => [
          ...prev,
          {
            id: treatment.id,
            name: `${treatment.name} - ${serviceVariant.name}`,
            price: grossPrice,
            quantity: 1,
            type: "service",
            serviceVariantId: serviceVariant.id,
            vatRate: serviceVariant.vat_rate || 21,
            appointmentId: appointmentRecordId || undefined,
          },
        ]);
      }
    },
    [cart, updateQuantity, event?.id],
  );

  // Cart calculation functions
  const getSubtotal = useCallback(() => {
    return calculateSubtotal(cart);
  }, [cart]);

  const getTax = useCallback(() => {
    return calculateTax(cart);
  }, [cart]);

  const getDiscount = useCallback(() => {
    return calculateDiscount(cart);
  }, [cart]);

  const getTotal = useCallback(() => {
    return calculateTotal(cart);
  }, [cart]);

  const cartTotal = getTotal();
  const previousCartTotalRef = useRef<number | null>(null);

  useEffect(() => {
    if (previousCartTotalRef.current === null) {
      previousCartTotalRef.current = cartTotal;
      return;
    }

    const totalChanged =
      Math.abs(previousCartTotalRef.current - cartTotal) > 0.0001;
    previousCartTotalRef.current = cartTotal;
    if (!totalChanged) return;

    setSplitPayments((prev) => {
      if (prev.length !== 1) return prev;
      const current = prev[0];
      if (!current) return prev;
      if (Math.abs((current.amount || 0) - cartTotal) < 0.0001) return prev;
      return [{ ...current, amount: cartTotal }];
    });
  }, [cartTotal]);

  // Payment processing functions
  const handleCompleteSale = useCallback(async () => {
    if (!companyId) {
      toast.error("Company ID not found. Please try refreshing the page.");
      return;
    }

    if (cart.length === 0) {
      toast.error("Cart is empty");
      return;
    }

    const { splitHasPayLinkAmount: saleHasPayLink } = await import(
      "@/app/[locale]/pos/components/payment-methods"
    );
    if (saleHasPayLink(splitPayments) && !clientEmail.trim()) {
      toast.error("A client email is required to send a pay link.");
      return;
    }

    setProcessing(true);
    try {
      const { createOrderWithPaymentV3 } =
        await import("@/lib/api/pos/mutations/create-order");

      const getItemDiscountAmount = (item: CartItemType): number => {
        const lineBase = (item.price || 0) * (item.quantity || 0);
        if (lineBase <= 0) return 0;

        const discount =
          item.discountType === "percentage"
            ? lineBase * ((item.discountPercentage || 0) / 100)
            : item.discountType === "fixed"
              ? item.discountAmount || 0
              : 0;

        const clamped = Math.min(Math.max(discount, 0), lineBase);
        return Math.round(clamped * 100) / 100;
      };

      // Prepare treatments - use stored gross prices directly
      const treatments = cart
        .filter((item) => item.type === "service")
        .map((item) => ({
          appointment_segment_id: item.appointmentSegmentId,
          service_id: item.id,
          service_variant_id: item.serviceVariantId!,
          quantity: item.quantity,
          unit_price: item.price,
          vat_rate: item.vatRate,
          discount_amount: getItemDiscountAmount(item),
        }));

      // Prepare products - use stored gross prices directly
      const products = cart
        .filter((item) => item.type === "product")
        .map((item) => ({
          product_id: item.id,
          quantity: item.quantity,
          unit_price: item.price,
          vat_rate: item.vatRate,
          discount_amount: getItemDiscountAmount(item),
        }));

      const payments = buildOrderCreatePayments(splitPayments);

      if (payments.length === 0) {
        toast.error("Please add at least one payment amount greater than 0.");
        return;
      }

      if (treatments.length === 0 && products.length === 0) {
        toast.error("Please add at least one treatment or product.");
        return;
      }

      const result = await createOrderWithPaymentV3({
        company_id: companyId,
        ...(locationId ? { location_id: locationId } : {}),
        date: getDefaultOrderDateTime(),
        appointment_id: appointmentRecordId || undefined,
        treatments: treatments.length > 0 ? treatments : undefined,
        products: products.length > 0 ? products : undefined,
        payments,
        currency: "eur",
      });

      if (result.success && result.data) {
        setOrderResult(result);
        // Update hasOrder status if order was created for this appointment
        if (appointmentRecordId) {
          setHasOrder(true);
        }
        const { resolveCardSaleFollowup } = await import(
          "@/lib/api/pos/card-checkout"
        );
        const {
          splitHasPayLinkAmount,
          splitHasTerminalAmount,
          splitPayLinkAmount,
        } = await import("@/app/[locale]/pos/components/payment-methods");
        const {
          buildPayLinkReturnUrls,
          createPaymentCheckout,
          isClientEmailRequiredError,
          readClientEmail,
        } = await import("@/lib/api/pos/mutations/payment-create-checkout");

        const email = readClientEmail(clientEmail);
        if (splitHasPayLinkAmount(splitPayments)) {
          if (!email) {
            toast.error("A client email is required to send a pay link.");
            return;
          }
          const locale = window.location.pathname.split("/").filter(Boolean)[0] || "nl";
          const urls = buildPayLinkReturnUrls(window.location.origin, locale);
          const checkout = await createPaymentCheckout({
            company_id: companyId,
            order_id: result.data.order_id,
            success_url: urls.success_url,
            cancel_url: urls.cancel_url,
            amount: splitPayLinkAmount(splitPayments),
            client_email: email,
            ...(locationId ? { location_id: locationId } : {}),
          });
          if (isClientEmailRequiredError(checkout)) {
            toast.error("A client email is required to send a pay link.");
            return;
          }
          if (!checkout.success) {
            toast.error(
              checkout.message || checkout.error || "Could not send the pay link.",
            );
            return;
          }
        }

        const followup = resolveCardSaleFollowup({
          requestedTerminal: splitHasTerminalAmount(splitPayments),
          data: result.data,
        });

        if (followup.kind === "terminal") {
          setPendingCardIntentIds(followup.intentIds);
          setShowProcessButton(true);
          return;
        }

        clearCart();
        setOrderResult(null);
        setPendingCardIntentIds([]);
        if (onRefresh) onRefresh();
        onClose();
      } else {
        toast.error(
          `Error creating order: ${result.error}${
            result.message ? ` - ${result.message}` : ""
          }`,
        );
      }
    } catch (error) {
      console.error("Error creating order:", error);
      toast.error("Failed to create order. Please try again.");
    } finally {
      setProcessing(false);
    }
  }, [
    cart,
    companyId,
    event?.id,
    splitPayments,
    clientEmail,
    locationId,
    clearCart,
    onRefresh,
    onClose,
    setOrderResult,
  ]);

  const handleProcessPayment = useCallback(async () => {
    if (!orderResult?.data?.order_id) {
      toast.error("Missing order ID");
      return;
    }

    if (pendingCardIntentIds.length === 0) {
      setShowProcessButton(false);
      return;
    }

    setProcessing(true);
    try {
      const { processPayment } =
        await import("@/lib/api/pos/mutations/create-order");

      if (!companyReaderId) {
        toast.error("No terminal reader configured for this company.");
        return;
      }

      const failedIntentIds: string[] = [];

      for (const paymentIntentId of pendingCardIntentIds) {
        const result = await processPayment(companyReaderId, paymentIntentId);

        if (!result.success) {
          failedIntentIds.push(paymentIntentId);
          continue;
        }

        const readerData = result.data as { id?: string } | undefined;
        if (readerData?.id) {
          setReaderId(readerData.id);
        } else {
          setReaderId(companyReaderId);
        }
      }

      setPendingCardIntentIds(failedIntentIds);

      if (failedIntentIds.length > 0) {
        setShowProcessButton(true);
        toast.error(
          `${failedIntentIds.length} card payment(s) failed to start. Please retry processing.`,
        );
        return;
      }

      clearCart();
      setShowProcessButton(false);
      setShowSimulateButton(false);
      setOrderResult(null);
      setPendingCardIntentIds([]);
      if (onRefresh) onRefresh();
      onClose();
    } catch (error) {
      console.error("Error processing payment:", error);
      toast.error("Failed to process payment. Please try again.");
    } finally {
      setProcessing(false);
    }
  }, [
    orderResult,
    pendingCardIntentIds,
    companyReaderId,
    clearCart,
    onRefresh,
    onClose,
    setShowSimulateButton,
    setReaderId,
    setShowProcessButton,
    setOrderResult,
  ]);

  const handleSimulatePayment = useCallback(async () => {
    if (!readerId || pendingCardIntentIds.length === 0) {
      toast.error("Reader ID not found");
      return;
    }

    if (!companyId) {
      toast.error("Company ID not found. Please try refreshing the page.");
      return;
    }

    const cardNumber = prompt(
      "Enter test card number (e.g., 4242424242424242):",
    );
    if (!cardNumber) {
      return;
    }

    setProcessing(true);
    try {
      const { simulatePayment } =
        await import("@/lib/api/pos/mutations/create-order");

      const result = await simulatePayment(
        companyId,
        readerId,
        pendingCardIntentIds[0]!,
        cardNumber,
      );

      if (result.success) {
        // Update hasOrder status
        if (appointmentRecordId) {
          setHasOrder(true);
        }
        clearCart();
        setShowProcessButton(false);
        setShowSimulateButton(false);
        setReaderId("");
        setOrderResult(null);
        setPendingCardIntentIds([]);
        if (onRefresh) onRefresh();
        onClose();
      } else {
        let errorMessage = "Payment simulation failed. Please try again.";
        if (result.code) {
          errorMessage = `Error: ${result.code}${
            result.message ? ` - ${result.message}` : ""
          }`;
        } else if (result.message) {
          errorMessage = result.message;
        }
        toast.error(errorMessage);
      }
    } catch (error) {
      console.error("Error simulating payment:", error);
      toast.error("Failed to simulate payment. Please try again.");
    } finally {
      setProcessing(false);
    }
  }, [
    readerId,
    pendingCardIntentIds,
    companyId,
    event?.id,
    clearCart,
    onRefresh,
    onClose,
    setShowProcessButton,
    setShowSimulateButton,
    setReaderId,
    setOrderResult,
  ]);

  const resetForm = () => {
    setStartDate(new Date());
    setEndDate(new Date());
    setStartTime(`${DefaultStartHour}:00`);
    setEndTime("");
    setError(null);
    setFieldErrors({});
    setSelectedStaffId("");
    isStaffPickedRef.current = false;
    setAppointmentServices([
      {
        id: `new-${Date.now()}-0`,
        serviceId: "",
        serviceVariantId: "",
        staffId: "",
        service: null as unknown as Service,
        serviceVariant: null as unknown as ServiceVariant,
      },
    ]);
    setEditingIndex(0);
    setIsTreatmentEditorOpen(false);
    setClientEmail("");
    setClientFirstName("");
    setClientLastName("");
    setClientPhone("");
    phoneFetchedForClientIdRef.current = null;
    setPickedClient(null);
    setIsWalkIn(false);
    setNotes("");
    setStaffNotes("");
    setStaffImagePath(null);
    setClientImagePath(null);
    setIsLoading(false);
    // Clear any uploaded files
    if (files.length > 0) {
      removeFile(files[0].id);
    }
    setLastSaveTime(0);
    setLastFormData("");

    // Reset client search states
    clientSearch.clear();

    // Reset history states
    setClientHistory(null);
    setIsLoadingHistory(false);
    setHistoryReady(false);
    setClientPhoneReady(false);
    setHistoryPage(0);
    setHistoryHasMore(false);
    historyClientIdRef.current = null;

    // Reset cart states
    setCart([]);
    setShowCart(false);
    setRightPanelMode("cart");
    setSelectedOrderDetail(null);
    setCurrentAppointmentOrder(null);
    setOrderPayments([]);
    setEditingPaymentId(null);
    setEditingPaymentAmount("");

    // Reset appointment POS / product picker state (prevent leakage on reopen)
    setShowAddItemsDialog(false);
    setSelectedItemCategory("products");
    setSelectedServiceNav(null);
    setLoadingItems(false);
    setPosProducts([]);
    setPosServices([]);
  };

  // Update current treatment with selected values. Staff who cannot do it make
  // place for the first who can.
  const updateCurrentTreatment = (
    serviceId?: string,
    serviceVariantId?: string,
  ) => {
    const current = appointmentServices[editingIndex];
    const nextServiceId = serviceId ?? current?.serviceId ?? "";
    const nextVariantId = serviceVariantId ?? current?.serviceVariantId ?? "";
    const service = services.find((item) => item.id === nextServiceId);
    const variant = service?.service_variant.find((item) => item.id === nextVariantId);
    const row: SelectedService = {
      id: current?.id ?? `treatment-${editingIndex}`,
      serviceId: nextServiceId,
      serviceVariantId: nextVariantId,
      staffId: current?.staffId || selectedStaffId,
      service: service ?? (null as unknown as Service),
      serviceVariant: variant ?? (null as unknown as ServiceVariant),
    };

    let updated = [...appointmentServices];
    updated[editingIndex] = row;
    if (appointmentRecordId) {
      // On a saved visit only this treatment can change hands.
      const [staffId] = assignVisitStaff([eligibleStaffIds(row)], [row.staffId]);
      updated[editingIndex] = { ...row, staffId };
      if (!isMultiStaffVisit) setSelectedStaffId(staffId);
    } else {
      updated = assignNewVisitStaff(updated, editingIndex);
    }
    setAppointmentServices(updated);
    calculateEndTime(updated);
  };

  // Calculate end time based on selected treatments
  const calculateEndTime = useCallback(
    (segments: SelectedService[]) => {
      const validServices = segments.filter(
        (t) => t.serviceId && t.serviceVariantId && t.serviceVariant,
      );

      if (validServices.length === 0) {
        // If no valid treatments, leave end time empty
        setEndTime("");
        return;
      }

      const totalDuration = visitMinutes(treatmentsOfServices(validServices), customLength);

      // Parse start time
      const [startHours, startMinutes] = startTime.split(":").map(Number);
      const startDateTime = new Date(startDate);
      startDateTime.setHours(startHours, startMinutes, 0, 0);

      // Add total duration
      const endDate = new Date(startDateTime.getTime() + totalDuration * 60000);

      // Format end time
      const endHours = endDate.getHours().toString().padStart(2, "0");
      const endMinutes = endDate.getMinutes().toString().padStart(2, "0");
      setEndTime(`${endHours}:${endMinutes}`);

      // Also update the end date if the treatment spans multiple days
      setEndDate(endDate);
    },
    [startTime, startDate, customLength],
  );

  const changeEndTime = (value: string) => {
    setEndTime(value);
    clearFieldError("endTime");
    if (!validateTimeFormat(value) || !validateTimeFormat(startTime)) return;
    const length = visitLength(
      treatmentsOfServices(completedServices),
      minutesBetween(startTime, value),
    );
    if (length) setCustomLength(length);
    else setFieldErrors((prev) => ({ ...prev, endTime: t("error.endTooEarly") }));
  };

  const visitCatalog: VisitCatalog = {
    services,
    staffList,
    serviceLinks: staffServiceLinks,
    variantLinks: staffServiceVariantLinks,
  };

  const pickNewVisitInCalendar = () => {
    const name = `${clientFirstName} ${clientLastName}`.trim();
    onPickInCalendar?.(
      {
        title: name ? `${t("create")} · ${name}` : t("create"),
        lines: completedServices.map((item) => ({
          key: item.id,
          service: item.service,
          variant: item.serviceVariant,
          staffId: item.staffId || selectedStaffId,
        })),
        catalog: visitCatalog,
        day: format(startDate, "yyyy-MM-dd"),
        time: validateTimeFormat(startTime) ? startTime : null,
        length: customLength,
      },
      (draft, columnStaffId) => {
        const staffId = draft.lines[0]?.staffId || columnStaffId || selectedStaffId;
        const rows = draft.lines.flatMap((line) => {
          const service = services.find((item) => item.id === line.service.id);
          const serviceVariant = service?.service_variant.find(
            (item) => item.id === line.variant.id,
          );
          if (!service || !serviceVariant) return [];
          return [
            {
              id: line.key,
              serviceId: service.id,
              serviceVariantId: serviceVariant.id,
              staffId: line.staffId,
              service,
              serviceVariant,
            },
          ];
        });
        // Without any, the form puts back an empty row to pick into.
        setAppointmentServices(rows);
        setEditingIndex(0);
        setIsTreatmentEditorOpen(false);
        if (staffId !== selectedStaffId) isStaffPickedRef.current = true;
        setSelectedStaffId(staffId);
        changeStartDate(parseISO(draft.day));
        if (draft.time) setStartTime(draft.time);
        setCustomLength(draft.length);
        clearFieldError("startTime");
        clearFieldError("endTime");
        if (staffId) clearFieldError("staff");
        if (rows.length > 0) {
          clearFieldError("treatment");
          clearFieldError("variant");
        }
      },
    );
  };

  // Add a new treatment slot
  const addNewTreatment = () => {
    const newIndex = appointmentServices.length;
    setAppointmentServices((prev) => {
      const updated = [
        ...prev,
        {
          id: `new-${Date.now()}-${newIndex}`,
          serviceId: "",
          serviceVariantId: "",
          staffId: selectedStaffId,
          service: null as unknown as Service,
          serviceVariant: null as unknown as ServiceVariant,
        },
      ];
      // Recalculate end time with new treatment
      calculateEndTime(updated);
      return updated;
    });
    setEditingIndex(newIndex);
    setIsTreatmentEditorOpen(true);
  };

  // Remove a treatment; the last remaining one is cleared instead so the
  // form always keeps a row to pick into.
  const removeTreatment = (index: number) => {
    if (appointmentServices.length <= 1) {
      const empty = [
        {
          id: `new-${Date.now()}-0`,
          serviceId: "",
          serviceVariantId: "",
          staffId: selectedStaffId,
          service: null as unknown as Service,
          serviceVariant: null as unknown as ServiceVariant,
        },
      ];
      const updated = appointmentRecordId ? empty : assignNewVisitStaff(empty, 0);
      setAppointmentServices(updated);
      calculateEndTime(updated);
      setEditingIndex(0);
      setIsTreatmentEditorOpen(false);
      return;
    }

    const remaining = appointmentServices.length - 1;
    const rows = appointmentServices.filter((_, i) => i !== index);
    const updated = appointmentRecordId
      ? rows
      : assignNewVisitStaff(
          rows,
          index < editingIndex ? editingIndex - 1 : Math.min(editingIndex, remaining - 1),
        );
    setAppointmentServices(updated);
    calculateEndTime(updated);

    if (index < editingIndex) {
      setEditingIndex(editingIndex - 1);
    } else if (editingIndex >= remaining) {
      setEditingIndex(remaining - 1);
    }
  };

  // Set which treatment is being edited
  const setEditingTreatment = (index: number) => {
    setEditingIndex(index);
    setIsTreatmentEditorOpen(true);
  };

  // Handle client selection
  const selectClient = async (client: ClientSearchResult) => {
    setIsWalkIn(false);
    setPickedClient({ id: client.id, email: client.email });
    setClientEmail(client.email);
    setClientFirstName(client.first_name || "");
    setClientLastName(client.last_name || "");
    clientSearch.setSearchTerm(client.email);
    clientSearch.setShowDropdown(false);
    clientSearch.setResults([]);

    // Fetch client phone number
    try {
      const supabase = createClient();
      const { data: clientData } = await supabase
        .from("client")
        .select("phone")
        .eq("id", client.id)
        .single();

      if (clientData?.phone) {
        setClientPhone(clientData.phone);
      }
    } catch (error) {
      console.error("Error fetching client phone:", error);
    }
  };

  // Toggle between a real client and a walk-in visit.
  const switchWalkIn = (walkIn: boolean) => {
    if (walkIn === isWalkIn) return;
    setIsWalkIn(walkIn);
    if (walkIn) {
      // A walk-in carries no contact details; the name stays on the visit.
      setPickedClient(null);
      setClientEmail("");
      setClientPhone("");
      setClientHistory(null);
      clientSearch.setSearchTerm("");
      clientSearch.setShowDropdown(false);
    }
    setPhoneMatch(null);
    setFieldErrors((prev) =>
      prev.client ? { ...prev, client: undefined } : prev,
    );
  };

  useEffect(() => {
    if (isWalkIn || appointmentRecordId || pickedClient || !companyId) {
      setPhoneMatch(null);
      return;
    }
    const digits = clientPhone.replace(/\D/g, "");
    if (digits.length < 6) {
      setPhoneMatch(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const supabase = createClient();
        const { data } = await supabase.functions.invoke("client-search", {
          body: { search_term: clientPhone.trim(), company_id: companyId },
        });
        const match = ((data as ClientSearchResult[]) || [])[0] ?? null;
        setPhoneMatch(match);
      } catch {
        setPhoneMatch(null);
      }
    }, 450);
    return () => window.clearTimeout(timer);
  }, [appointmentRecordId, clientPhone, companyId, isWalkIn, pickedClient]);

  // Helper function to ensure time strings are properly formatted
  const formatTimeString = (timeString: string): string => {
    const [hours, minutes] = timeString.split(":");
    return `${hours.padStart(2, "0")}:${minutes.padStart(2, "0")}`;
  };

  // Validation function to ensure time format is correct
  const validateTimeFormat = (timeString: string): boolean => {
    const timeRegex = /^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/;
    return timeRegex.test(timeString);
  };

  // Copy to clipboard function
  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch (error) {
      console.error("Failed to copy:", error);
      toast.error("Failed to copy to clipboard");
    }
  };

  const handleSave = async () => {
    if (isLoading) return;

    const validServices = appointmentServices.filter(
      (t) => t.serviceId && t.serviceVariantId && t.service && t.serviceVariant,
    );
    const missingTreatment = appointmentServices.some((t) => !t.serviceId);
    const missingVariant = appointmentServices.some(
      (t) => t.serviceId && !t.serviceVariantId,
    );
    const missingStaff =
      !selectedStaffId ||
      appointmentServices.some((t) => !(t.staffId || selectedStaffId));
    const nextFieldErrors: typeof fieldErrors = {};

    if (appointmentServices.length === 0 || missingTreatment) {
      nextFieldErrors.treatment = t("error.selectTreatment");
    } else if (missingVariant) {
      nextFieldErrors.variant = t("error.selectVariant");
    }
    if (missingStaff) {
      nextFieldErrors.staff = t("error.selectStaff");
    }
    const clientContact = clientEmail.trim();
    if (
      !isWalkIn &&
      !pickedClientId(pickedClient, clientContact) &&
      !clientContact &&
      !clientPhone.trim()
    ) {
      // Client mode needs an email or phone to find or create the client;
      // without one staff should pick Walk-in instead.
      nextFieldErrors.client = t("error.clientContactRequired");
    }
    if (!startTime || !validateTimeFormat(startTime)) {
      nextFieldErrors.startTime = t("error.enterStartTime");
    }
    if (endTime && !validateTimeFormat(endTime)) {
      nextFieldErrors.endTime = t("error.enterEndTime");
    } else if (endTime && fieldErrors.endTime) {
      nextFieldErrors.endTime = fieldErrors.endTime;
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setError(null);
      const incompleteIndex = appointmentServices.findIndex(
        (item) => !item.serviceId || !item.serviceVariantId,
      );
      if (incompleteIndex >= 0) {
        setEditingIndex(incompleteIndex);
      }
      const focusId =
        nextFieldErrors.treatment || nextFieldErrors.variant
          ? "appointment-treatment"
          : nextFieldErrors.staff
            ? "appointment-staff"
            : nextFieldErrors.client
              ? "appointment-client-search"
              : nextFieldErrors.startTime
                ? "start-time"
                : "end-time";
      requestAnimationFrame(() => {
        document.getElementById(focusId)?.focus();
      });
      return;
    }

    setFieldErrors({});

    // Prevent rapid successive saves (debounce)
    const now = Date.now();
    if (now - lastSaveTime < 2000) {
      // 2 second debounce
      console.warn("Save attempt blocked by debounce");
      toast.error("Please wait before saving again.");
      return;
    }
    setLastSaveTime(now);

    // Check if form data has actually changed
    const currentFormData = JSON.stringify({
      selectedStaffId,
      selectedServiceId,
      selectedServiceVariantId,
      isWalkIn,
      clientEmail,
      clientFirstName,
      clientLastName,
      clientPhone,
      notes,
      staffNotes,
      startDate: startDate.toISOString(),
      startTime,
      endTime,
    });

    if (currentFormData === lastFormData && appointmentRecordId) {
      console.warn("Form data unchanged, skipping save");
      return;
    }
    setLastFormData(currentFormData);

    // Clear previous errors and set loading
    setError(null);
    setIsLoading(true);

    // Calculate endTime if it's empty but we have valid treatments
    let finalEndTime = endTime;
    if (!finalEndTime && validServices.length > 0) {
      // Calculate end time from treatments
      const totalDuration = validServices.reduce(
        (sum, t) => sum + (t.serviceVariant?.duration_in_minutes || 0),
        0,
      );
      const [startHours, startMinutes] = startTime.split(":").map(Number);
      const startDateTime = new Date(startDate);
      startDateTime.setHours(startHours, startMinutes, 0, 0);
      const calculatedEndDate = new Date(
        startDateTime.getTime() + totalDuration * 60000,
      );
      const endHours = calculatedEndDate.getHours().toString().padStart(2, "0");
      const endMinutes = calculatedEndDate
        .getMinutes()
        .toString()
        .padStart(2, "0");
      finalEndTime = `${endHours}:${endMinutes}`;
    }

    const start = new Date(startDate);
    const end = new Date(endDate);

    // Validate time format
    if (
      !validateTimeFormat(startTime) ||
      (finalEndTime && !validateTimeFormat(finalEndTime))
    ) {
      setError(t("error.timeError", { start: 0, end: 23 }));
      setIsLoading(false);
      return;
    }

    if (!finalEndTime) {
      setError("End time is required");
      setIsLoading(false);
      return;
    }

    const [startHours = 0, startMinutes = 0] = startTime.split(":").map(Number);
    const [endHours = 0, endMinutes = 0] = finalEndTime.split(":").map(Number);

    if (startHours < 0 || startHours > 23 || endHours < 0 || endHours > 23) {
      setError(t("error.timeError", { start: 0, end: 23 }));
      setIsLoading(false);
      return;
    }

    start.setHours(startHours, startMinutes, 0);
    end.setHours(endHours, endMinutes, 0);

    // Validate that end date is not before start date
    if (isBefore(end, start)) {
      setError(t("error.dateError"));
      setIsLoading(false);
      return;
    }

    try {
      const supabase = createClient();
      const firstName = clientFirstName.trim() || "";
      const lastName = clientLastName.trim() || "";
      const email = clientEmail.trim() || "";
      const clientId = pickedClientId(pickedClient, email);

      if (!companyId) {
        toast.error(t("error.companyIdNotFound"));
        setIsLoading(false);
        return;
      }

      const chosenMinutes = customMinutes(
        treatmentsOfServices(validServices),
        customLength,
      );
      const chosenEnd =
        chosenMinutes === null ? undefined : addMinutes(start, chosenMinutes);
      const visitStaffId =
        validServices[0].staffId || selectedStaffId;
      const totalPrice = validServices.reduce(
        (sum, t) => sum + t.serviceVariant.price,
        0,
      );
      const segments = validServices.map((segment) => ({
        serviceId: segment.serviceId,
        serviceVariantId: segment.serviceVariantId,
        staffId: segment.staffId || selectedStaffId,
        price: segment.serviceVariant.price,
        clientDurationMinutes: segment.serviceVariant.duration_in_minutes,
        staffDurationMinutes: segment.serviceVariant.actual_duration_in_minutes,
      }));

      const saveResult = appointmentRecordId
        ? await saveStaffAppointment({
            appointmentId: appointmentRecordId,
            companyId,
            locationId: locationId || event?.locationId || null,
            client: {
              id: clientId ?? event?.client?.id,
              email,
              firstName,
              lastName,
              phone: clientPhone,
            },
            walkIn: isWalkIn,
            firstName,
            lastName,
            start,
            end: chosenEnd,
            notes,
            staffNotes,
            staffImagePath,
            segments,
          })
        : await createStaffAppointment({
            start,
            end: chosenEnd,
            staffId: visitStaffId,
            companyId,
            locationId: locationId || event?.locationId || undefined,
            services: segments.map((segment) => ({
              serviceId: segment.serviceId,
              serviceVariantId: segment.serviceVariantId,
              staffId: segment.staffId,
            })),
            price: totalPrice,
            clientId,
            walkIn: isWalkIn,
            firstName,
            lastName,
            email,
            phone: clientPhone,
            notes,
            staffNotes,
            imageData:
              files[0]?.file && files[0].file instanceof File
                ? await fileToImageData(files[0].file)
                : null,
          });

      const { data: saved, error: saveError } = saveResult;
      if (saveError || !saved) {
        console.error("Error saving appointment:", saveError);
        const errorKey = staffEditErrorKey(
          (saveResult as { errorCode?: string | null }).errorCode,
        );
        toast.error(errorKey ? t(errorKey) : saveError || t("error.createFailed"));
        setIsLoading(false);
        return;
      }

      if (
        appointmentRecordId &&
        files[0]?.file &&
        files[0].file instanceof File &&
        saved.id
      ) {
        try {
          const fileExtension =
            files[0].file.name.split(".").pop()?.toLowerCase() || "jpg";
          const imagePath = `${companyId}/appointments/${saved.id}.${fileExtension}`;
          const { error: uploadError } = await supabase.storage
            .from("company")
            .upload(imagePath, files[0].file, {
              cacheControl: "3600",
              upsert: true,
            });
          if (uploadError) {
            console.error("Error uploading image:", uploadError);
            toast.error(t("error.resultImageUploadFailed"));
          } else {
            await supabase
              .from("appointment")
              .update({ staff_image_path: imagePath })
              .eq("id", saved.id);
          }
        } catch (uploadError) {
          console.error("Error during image upload:", uploadError);
          toast.error("Result image upload failed");
        }
      }

      const startDateString = saved.start;
      const endDateString = saved.end;

      // Create timezone-naive Date objects for the calendar
      const calendarStartDate = new Date(startDateString);
      const calendarEndDate = new Date(endDateString);

      // Create/update event object
      const primaryTreatment = validServices[0];
      const visitStaff = staffList.find((s) => s.id === visitStaffId);
      const treatmentNames = validServices
        .map((t) => t.service.name)
        .join(", ");

      const updatedEvent: CalendarEvent = {
        id: saved.id,
        appointmentId: saved.id,
        locationId: locationId || event?.locationId || null,
        title: `${treatmentNames}`,
        description: `Client: ${[firstName, lastName].filter(Boolean).join(" ") || "-"}\nTreatment${
          validServices.length > 1 ? "s" : ""
        }: ${treatmentNames}\nTotal Price: €${totalPrice}${
          notes ? `\nNotes: ${notes}` : ""
        }${staffNotes ? `\nStaff Notes: ${staffNotes}` : ""}`,
        staff_notes: staffNotes || null,
        start: calendarStartDate,
        end: calendarEndDate,
        color: "blue",
        location: visitStaff?.first_name || t("form.staff"),
        serviceId: primaryTreatment.serviceId,
        serviceIds: validServices.map((t) => t.serviceId),
        staff: {
          id: visitStaffId,
          first_name: visitStaff?.first_name || "",
          last_name: visitStaff?.last_name || "",
        },
        client: isWalkIn
          ? undefined
          : {
              id: saved.clientId || event?.client?.id || "",
              email: email,
              first_name: firstName,
              last_name: lastName,
            },
        clientName:
          [firstName, lastName].filter(Boolean).join(" ").trim() ||
          (isWalkIn ? t("walkIn") : ""),
        isWalkIn,
        bookedContact: isWalkIn
          ? { first_name: firstName || null, last_name: lastName || null }
          : null,
        service: {
          id: primaryTreatment.serviceId,
          name: primaryTreatment.service.name,
          serviceVariant: {
            id: primaryTreatment.serviceVariantId,
            name: primaryTreatment.serviceVariant.name,
            price: primaryTreatment.serviceVariant.price,
            durationInMinutes: primaryTreatment.serviceVariant.duration_in_minutes,
          },
        },
        services: validServices.map((t) => ({
          id: t.serviceId,
          name: t.service.name,
          staffId: t.staffId || selectedStaffId,
          serviceVariant: {
            id: t.serviceVariantId,
            name: t.serviceVariant.name,
            price: t.serviceVariant.price,
            durationInMinutes: t.serviceVariant.duration_in_minutes,
          },
        })),
      };

      // Call onSave with the updated event data
      onSave(updatedEvent);

      // Refresh calendar data to show the updated appointment
      if (onRefresh) {
        onRefresh();
      }

      // Close the sheet immediately on success
      setIsLoading(false);
      handleClose();
    } catch (error) {
      console.error("Error saving appointment:", error);
      toast.error(t("error.createFailed"));
      setIsLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!appointmentRecordId) {
      toast.error(t("error.deleteFailed"));
      return;
    }
    if (!companyId) {
      toast.error(t("error.companyIdNotFound"));
      return;
    }

    try {
      setIsLoading(true);

      const { error } = await cancelStaffAppointment({
        appointmentId: appointmentRecordId,
        companyId,
        clientId: event?.client?.id,
        locationId: locationId || event?.locationId || null,
      });

      if (error) {
        console.error("Error canceling appointment:", error);
        toast.error(t("error.deleteFailed"));
        setIsLoading(false);
        return;
      }

      toast.success(t("success.cancelled"));
      onDelete(appointmentRecordId);

      if (onRefresh) {
        onRefresh();
      }

      setIsLoading(false);
      handleClose();
    } catch (error) {
      console.error("Error canceling appointment:", error);
      toast.error(t("error.deleteFailed"));
      setIsLoading(false);
    }
  };

  const handleClose = () => {
    setPosSession(null);
    setIsFollowUpOpen(false);
    resetForm();
    onClose();
  };

  // Fetch staff and treatments when sheet opens
  useEffect(() => {
    async function fetchData() {
      if (!companyId) {
        setStaffList([]);
        setServices([]);
        return;
      }
      const supabase = createClient();

      let staffQuery = supabase
        .from("staff")
        .select("id, first_name, last_name, image_path, user_id, status")
        .eq("company_id", companyId);
      let skipStaffQuery = false;
      if (locationId) {
        const scopedIds = await resolveLocationScopeIds(
          () => fetchStaffIdsForLocation(asLocationClient(supabase), locationId),
          "appointment staff location scope",
        );
        if (scopedIds) {
          if (scopedIds.length === 0) {
            setStaffList([]);
            skipStaffQuery = true;
          } else {
            staffQuery = staffQuery.in("id", scopedIds);
          }
        }
      }
      if (!skipStaffQuery) {
        const { data: staff, error: staffError } = await staffQuery;
        if (!staffError && staff) {
          setStaffList(staff);
        }
      }

      const [{ data: serviceLinks }, { data: variantLinks }] = await Promise.all([
        withLocationId(
          supabase.from("staff_service").select("staff_id, service_id"),
          locationId,
        ),
        withLocationId(
          supabase
            .from("staff_service_variant")
            .select("staff_id, service_variant_id"),
          locationId,
        ),
      ]);
      setStaffServiceLinks((serviceLinks || []) as StaffServiceLink[]);
      setStaffServiceVariantLinks(
        (variantLinks || []) as StaffServiceVariantLink[],
      );

      let servicesQuery = supabase
        .from("service")
        .select(
          `
          id,
          name,
          description,
          company_id,
          service_variant (
            id,
            name,
            price,
            client_duration_minutes,
            staff_duration_minutes,
            is_active,
            is_deleted
          )
        `,
        )
        .eq("is_active", true)
        .eq("is_deleted", false)
        .eq("company_id", companyId)
        .order("name");

      if (locationId) {
        const offeredIds = await resolveLocationScopeIds(
          () =>
            fetchServiceIdsForLocation(asLocationClient(supabase), locationId),
          "appointment service location scope",
        );
        if (offeredIds) {
          if (offeredIds.length === 0) {
            setServices([]);
            return;
          }
          servicesQuery = servicesQuery.in("id", offeredIds);
        }
      }

      const { data: treatmentsData, error: treatmentsError } = await servicesQuery;

      if (!treatmentsError && treatmentsData) {
        setServices(
          treatmentsData.flatMap((service) => {
            const service_variant = (service.service_variant || [])
              .filter(
                (option) =>
                  option.is_deleted !== true && option.is_active !== false,
              )
              .map((option) => ({
                id: option.id,
                name: option.name,
                price: Number(option.price),
                duration_in_minutes: Number(option.client_duration_minutes),
                actual_duration_in_minutes: option.staff_duration_minutes,
              }));
            if (service_variant.length === 0) return [];
            return [{ ...service, service_variant }];
          }),
        );
      }
    }
    if (isOpen) {
      void fetchData();
    }
  }, [companyId, isOpen, locationId]);

  // A new visit cannot start on someone inactive (their calendar column still shows).
  useEffect(() => {
    if (!isOpen || appointmentRecordId || !selectedStaffId) return;
    const selected = staffList.find((staff) => staff.id === selectedStaffId);
    if (!selected || bookableStaff([selected]).length > 0) return;
    setSelectedStaffId("");
    setAppointmentServices((prev) =>
      prev.map((item) =>
        item.staffId === selected.id ? { ...item, staffId: "" } : item,
      ),
    );
  }, [isOpen, appointmentRecordId, selectedStaffId, staffList]);

  // New visits start on the signed-in staff member when they belong to this salon.
  useEffect(() => {
    if (!isOpen || appointmentRecordId || selectedStaffId || !user?.id) return;
    const mine = bookableStaff(staffList).find((staff) => staff.user_id === user.id);
    if (!mine) return;
    setSelectedStaffId(mine.id);
    setAppointmentServices((prev) =>
      prev.map((item) => (item.staffId ? item : { ...item, staffId: mine.id })),
    );
  }, [
    isOpen,
    appointmentRecordId,
    selectedStaffId,
    user?.id,
    staffList,
  ]);

  // The form always needs a row to pick into; events without (resolvable)
  // services would otherwise leave only the "add treatment" button.
  useEffect(() => {
    if (appointmentRecordId && !isEditMode) return;
    if (appointmentServices.length > 0) return;
    setAppointmentServices([
      {
        id: `new-${Date.now()}-0`,
        serviceId: "",
        serviceVariantId: "",
        staffId: selectedStaffId,
        service: null as unknown as Service,
        serviceVariant: null as unknown as ServiceVariant,
      },
    ]);
    setEditingIndex(0);
  }, [appointmentServices.length, appointmentRecordId, isEditMode, selectedStaffId]);

  // Recalculate end time when start time or services change in the editor.
  // View mode keeps the stored visit window (do not add catalog minutes onto
  // the clicked segment's start — that produced 10:45–13:45 on multi-segment).
  useEffect(() => {
    if (appointmentRecordId && !isEditMode) return;
    if (appointmentServices.length > 0) {
      calculateEndTime(appointmentServices);
      // Whatever was wrong with the end time is gone with it.
      setFieldErrors((prev) => (prev.endTime ? { ...prev, endTime: undefined } : prev));
    }
  }, [
    startTime,
    calculateEndTime,
    appointmentServices,
    appointmentRecordId,
    isEditMode,
  ]);

  // Set selected staff and treatment when event changes
  useEffect(() => {
    if (event) {
      const loadedTreatments = selectedServicesFromEvent(event, services);
      if (loadedTreatments.length > 0) {
        setAppointmentServices(loadedTreatments);
        setEditingIndex(0);
        setIsTreatmentEditorOpen(false);
      }

      // Set staff if available
      if (event.staff?.id) {
        setSelectedStaffId(event.staff.id);
      }

      setPickedClient(
        event.client?.id
          ? { id: event.client.id, email: event.client.email ?? null }
          : null,
      );

      // Only a saved visit without a client is a walk-in; new ones start on client.
      if (appointmentRecordId) setIsWalkIn(!event.client?.id);
      // A walk-in keeps only the name typed for the visit.
      if (!event.client?.id) {
        setClientFirstName(event.bookedContact?.first_name || "");
        setClientLastName(event.bookedContact?.last_name || "");
        setClientEmail("");
        setClientPhone("");
        clientSearch.setSearchTerm("");
      }

      // Set client email if available
      if (event.client?.email) {
        setClientEmail(event.client.email);
        clientSearch.setSearchTerm(event.client.email);
      }

      // Set client names if available
      if (event.client?.first_name) {
        setClientFirstName(event.client.first_name);
      }
      if (event.client?.last_name) {
        setClientLastName(event.client.last_name);
      }

      if (event.client?.phone) {
        setClientPhone(event.client.phone);
        setClientPhoneReady(true);
      }

      // Phone is already on the calendar event. Fetch only when this client
      // was opened without one, and never hide a number that is already shown.
      if (event.client?.id) {
        if (phoneFetchedForClientIdRef.current !== event.client.id) {
          phoneFetchedForClientIdRef.current = event.client.id;
          if (!event.client.phone) {
            setClientPhoneReady(false);
          }
          const clientId = event.client.id;
          const fetchClientPhone = async () => {
            try {
              const supabase = createClient();
              const { data } = await supabase
                .from("client")
                .select("phone")
                .eq("id", clientId)
                .single();

              if (data?.phone) {
                setClientPhone(data.phone);
              }
            } catch (error: unknown) {
              console.error("Error fetching client phone:", error);
            } finally {
              setClientPhoneReady(true);
            }
          };
          void fetchClientPhone();
        }
      } else {
        phoneFetchedForClientIdRef.current = null;
        setClientPhone("");
        setClientPhoneReady(true);
      }

      // Fetch notes, staff_notes, staff_image_path, and image_path directly from database if event has an ID
      if (appointmentRecordId) {
        const fetchAppointmentData = async () => {
          try {
            const supabase = createClient();
            const { data } = await supabase
              .from("appointment")
              .select("notes, staff_notes, staff_image_path, image_path")
              .eq("id", appointmentRecordId)
              .single();

            if (data) {
              setNotes(data.notes || "");
              setStaffNotes(data.staff_notes || "");
              setSavedNotes({
                client: Boolean(data.notes),
                staff: Boolean(data.staff_notes),
              });
              setStaffImagePath(data.staff_image_path || null);
              setClientImagePath(data.image_path || null);
            }
          } catch (error) {
            console.error("Error fetching appointment data:", error);
            // Fallback to event data if database fetch fails
            const eventData = event as CalendarEvent & {
              notes?: string | null;
              staff_notes?: string | null;
              staff_image_path?: string | null;
              image_path?: string | null;
            };
            if (eventData.notes) {
              setNotes(eventData.notes);
            }
            if (eventData.staff_notes) {
              setStaffNotes(eventData.staff_notes);
            }
            if (eventData.staff_image_path) {
              setStaffImagePath(eventData.staff_image_path);
            }
            if (eventData.image_path) {
              setClientImagePath(eventData.image_path);
            }
          }
        };
        fetchAppointmentData();
      } else {
        // For new appointments, clear all
        setNotes("");
        setStaffNotes("");
        setStaffImagePath(null);
        setClientImagePath(null);
        // Clear any uploaded files
        if (files.length > 0) {
          removeFile(files[0].id);
        }
      }
    }
  }, [event, services]);

  return (
    <Sheet open={isOpen && !isHidden} onOpenChange={(open) => !open && handleClose()}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        onOpenAutoFocus={(event) => {
          if (appointmentRecordId) return;
          // The first button is the walk-in toggle: Enter should not switch it.
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => {
          if ((event.target as Element | null)?.closest?.(
              "[data-fiche-search], [data-treatment-search]",
            )) {
            // Inside a panel's own search, Escape closes the search only.
            event.preventDefault();
          } else if (clientSearch.showDropdown) {
            event.preventDefault();
            clientSearch.setShowDropdown(false);
          }
        }}
        className={cn(
          "outline-none [&>button:first-of-type]:hidden",
          isMobile
            ? "h-[90vh] max-h-[90vh] rounded-t-xl border-t-2 border-t-gray-200 bg-white/95 backdrop-blur-sm w-full"
            : "sm:top-4 sm:bottom-4 sm:right-4 sm:h-auto sm:max-h-[calc(100vh-2rem)] sm:rounded-2xl sm:border sm:border-border sm:overflow-hidden transition-all duration-300 ease-out",
          isMobile
            ? "w-full max-w-full"
            : posSession || showFollowUp
              ? "w-[864px] sm:max-w-[864px]"
              : "w-full sm:w-[480px] sm:max-w-[480px]",
          "!gap-0 !p-0",
        )}
      >
        {/* Dual Panel Container */}
        <div className="flex h-full min-h-0 overflow-hidden bg-white">
          {/* Appointment Details Panel */}
          <div
            className={cn(
              "flex flex-col h-full min-h-0 overflow-hidden bg-white flex-shrink-0",
              isMobile ? "w-full" : "w-full sm:w-[480px]",
              isMobile && showFollowUp && "hidden",
            )}
          >
            <div
              className={cn(
                "shrink-0 border-b border-gray-200",
                !isMobile && "h-20",
              )}
            >
              {isMobile && (
                <div className="flex justify-center pt-3 pb-2">
                  <div className="w-12 h-1 bg-gray-300 rounded-full"></div>
                </div>
              )}
              <SheetHeader
                className={cn(
                  "gap-0 p-0",
                  isMobile ? "px-4 py-3" : "h-full justify-center px-6",
                )}
              >
                <div className="flex w-full items-center justify-between">
                  <SheetTitle className="text-xl font-semibold text-gray-900">
                    {appointmentRecordId && !isEditMode
                      ? t("sheet.titleDetails")
                      : appointmentRecordId
                        ? t("edit")
                        : t("create")}
                  </SheetTitle>

                  <div className="flex items-center gap-2">
                    {(isEditMode || !appointmentRecordId) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-pressed={isWalkIn}
                        aria-label={t("form.walkInOption")}
                        title={t("form.walkInOption")}
                        onClick={() => switchWalkIn(!isWalkIn)}
                        className={cn(
                          "size-8",
                          isWalkIn
                            ? "bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
                            : "text-gray-500 hover:bg-gray-100 hover:text-gray-900",
                        )}
                      >
                        <RiWalkLine size={18} aria-hidden="true" />
                      </Button>
                    )}
                    {appointmentRecordId && !isEditMode && (
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={async () => {
                            if (posSession) {
                              setPosSession(null);
                              return;
                            }

                            if (!orderStatus.hasOrder) {
                              const treatments = mapAppointmentSegmentsToInput(
                                appointmentServices
                                  .filter(
                                    (tr) =>
                                      tr.serviceId &&
                                      tr.serviceVariantId &&
                                      tr.service &&
                                      tr.serviceVariant,
                                  )
                                  .map((tr) => ({
                                    serviceId: tr.serviceId,
                                    service: {
                                      id: tr.service.id,
                                      name: tr.service.name,
                                    },
                                    serviceVariant: {
                                      id: tr.serviceVariant.id,
                                      name: tr.serviceVariant.name,
                                      price: tr.serviceVariant.price,
                                      vat_rate: tr.serviceVariant.vat_rate,
                                    },
                                  })),
                              );
                              setPosSession({ mode: "checkout", services: treatments });
                              return;
                            }

                            if (orderStatus.currentAppointmentOrder) {
                              setPosSession({
                                mode: "order",
                                order: orderStatus.currentAppointmentOrder,
                              });
                              return;
                            }

                            const fetched = await orderStatus.fetchOrderForAppointment(
                              appointmentRecordId,
                            );
                            if (fetched) {
                              setPosSession({ mode: "order", order: fetched });
                            } else {
                              toast.error(t("orderPanel.errors.orderNotFound"));
                            }
                          }}
                          className={cn(
                            "h-8 w-8",
                            orderStatus.hasOrder &&
                              orderStatus.currentAppointmentOrder?.payment_status ===
                                "paid"
                              ? "text-green-600 hover:text-green-700 hover:bg-green-100"
                              : orderStatus.hasOrder
                                ? "text-yellow-600 hover:text-yellow-700 hover:bg-yellow-100"
                                : "text-gray-500 hover:text-gray-900 hover:bg-gray-100",
                          )}
                          aria-label={t("sheet.actions.viewCart")}
                          title={
                            orderStatus.hasOrder
                              ? t("orderPanel.actions.openOrder")
                              : t("orderPanel.actions.viewOrderItems")
                          }
                        >
                          <RiCashLine size={18} aria-hidden="true" />
                        </Button>
                        {orderStatus.hasOrder && (
                          <span
                            className={cn(
                              "text-xs font-medium",
                              orderStatus.currentAppointmentOrder?.payment_status ===
                                "paid"
                                ? "text-green-600"
                                : "text-yellow-600",
                            )}
                          >
                            {orderStatus.currentAppointmentOrder?.payment_status ===
                            "paid"
                              ? tPos("orders.statusLabels.paid")
                              : tPos("orders.statusLabels.partial")}
                          </span>
                        )}
                      </div>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={handleClose}
                      className="h-8 w-8 text-gray-500 hover:text-gray-900 hover:bg-gray-100"
                      aria-label={t("sheet.actions.close")}
                    >
                      <RiCloseLargeLine size={18} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </SheetHeader>
            </div>

            {error && (
              <div
                role="alert"
                className="bg-destructive/15 text-destructive rounded-md px-3 py-2 text-sm mx-4"
              >
                {error}
              </div>
            )}

            {appointmentRecordId && !isEditMode ? (
              <>
                <div className={cn("shrink-0", isMobile ? "px-4 pt-4 pb-4" : "px-6 pt-5 pb-4")}>
                  <div className="flex items-start gap-3">
                    <div
                      aria-hidden="true"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gray-200 text-sm font-semibold text-gray-700"
                    >
                      {(clientFirstName || event?.client?.first_name)?.[0]?.toUpperCase() || ""}
                      {(clientLastName || event?.client?.last_name)?.[0]?.toUpperCase() || ""}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4 className="truncate text-base font-semibold text-gray-900">
                        {clientFirstName || event?.client?.first_name}{" "}
                        {clientLastName || event?.client?.last_name}
                      </h4>
                      <div className="mt-0.5 flex items-center gap-2 text-sm text-gray-500">
                        {(() => {
                          const headerPhone = clientPhone || event?.client?.phone || "";
                          const headerEmail = clientEmail || event?.client?.email || "";
                          return (
                            <>
                              {!headerPhone && !clientPhoneReady && event?.client?.id ? (
                                <Skeleton className="h-4 w-28" />
                              ) : headerPhone ? (
                                <button
                                  type="button"
                                  onClick={() => copyToClipboard(headerPhone)}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-sm hover:text-gray-900"
                                >
                                  <RiPhoneLine size={14} aria-hidden="true" />
                                  {headerPhone}
                                </button>
                              ) : null}
                              {headerPhone && headerEmail ? (
                                <span aria-hidden="true">·</span>
                              ) : null}
                              {headerEmail ? (
                                <button
                                  type="button"
                                  onClick={() => copyToClipboard(headerEmail)}
                                  className="inline-flex min-w-0 cursor-pointer items-center gap-1 truncate rounded-sm hover:text-gray-900"
                                >
                                  <RiMailLine size={14} className="shrink-0" aria-hidden="true" />
                                  <span className="truncate">{headerEmail}</span>
                                </button>
                              ) : null}
                            </>
                          );
                        })()}
                      </div>
                    </div>
                  </div>
                </div>
                <Tabs
                  value={detailTab}
                  onValueChange={(value) =>
                    setDetailTab(value as "overview" | "history" | "fiche" | "payment")
                  }
                  className={cn("shrink-0 border-b border-gray-200", isMobile ? "px-4" : "px-6")}
                >
                  <TabsList variant="line" className="w-full justify-start gap-5">
                    <TabsTrigger variant="line" value="overview">
                      {t("sheet.tabs.overview")}
                    </TabsTrigger>
                    <TabsTrigger variant="line" value="history">
                      {t("sheet.tabs.history")}
                    </TabsTrigger>
                    <TabsTrigger variant="line" value="fiche">
                      {t("sheet.tabs.fiche")}
                      <FicheCountBadge session={fiche} />
                    </TabsTrigger>
                    <TabsTrigger variant="line" value="payment">
                      {t("sheet.tabs.payment")}
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              </>
            ) : null}

            <div
              className={cn(
                "flex-1 overflow-y-auto min-h-0",
                isMobile ? "px-4" : "px-6",
              )}
            >
              {appointmentRecordId && !isEditMode ? (
                // Summary/View Mode - Clean Layout
                <div className={cn("space-y-6", isMobile ? "py-4" : "py-5")}>
                  {detailTab === "overview" ? (
                  <>
                  <div className="space-y-3">
                    <div className="flex items-start gap-3">
                      <RiCalendarLine
                        size={18}
                        className="text-gray-400 mt-0.5 flex-shrink-0"
                        aria-hidden="true"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-gray-900">
                          {startDate
                            ? format(startDate, "EEE, MMM d, yyyy", {
                                locale: dateFnsLocale,
                              })
                            : ""}
                        </p>
                        <p className="text-sm text-gray-600 mt-0.5">
                          {startTime} - {endTime}
                        </p>
                      </div>
                    </div>
                    {assignedStaffIds.map((staffId) => {
                      const staff = staffList.find((item) => item.id === staffId);
                      return (
                        <div key={staffId} className="flex items-center gap-3">
                          {staff ? (
                            <StaffSelectAvatar staff={staff} />
                          ) : (
                            <Avatar className="size-6 shrink-0 ring-1 ring-border">
                              <AvatarFallback className="bg-accent text-[10px] font-semibold">
                                {staffDisplayName(staffId).slice(0, 1).toUpperCase()}
                              </AvatarFallback>
                            </Avatar>
                          )}
                          <p className="text-sm font-semibold text-gray-900">
                            {staffDisplayName(staffId)}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  <div>
                    <h3 className="text-xs font-medium text-gray-500 mb-2">
                      {t("sheet.treatment")}
                    </h3>
                    <div className="space-y-2">
                      {viewTreatments.length > 0 ? (
                        viewTreatments.map((treatment) => (
                          <div
                            key={treatment.id}
                            className="flex items-start justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-gray-900">
                                {treatment.service?.name || t("sheet.noTreatment")}
                              </p>
                              {treatment.serviceVariant ? (
                                <p className="text-sm text-gray-500">
                                  {treatment.serviceVariant.name}
                                </p>
                              ) : null}
                            </div>
                            {treatment.serviceVariant ? (
                              <div className="shrink-0 text-right">
                                <p className="text-sm font-semibold text-gray-900">
                                  €{treatment.serviceVariant.price}
                                </p>
                                <p className="text-xs text-gray-500">
                                  {treatment.serviceVariant.duration_in_minutes} min
                                </p>
                              </div>
                            ) : null}
                          </div>
                        ))
                      ) : event?.services?.length || event?.segments?.length || event?.service ? (
                        <div
                          className="space-y-2"
                          role="status"
                          aria-busy="true"
                          aria-label={tPos("common.loading")}
                        >
                          {(
                            (event.services?.length ||
                              event.segments?.length ||
                              1) > 1
                              ? [0, 1]
                              : [0]
                          ).map((index) => (
                            <div
                              key={index}
                              className="flex items-start justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3"
                            >
                              <div className="min-w-0 flex-1 space-y-2">
                                <Skeleton className="h-4 w-32" />
                                <Skeleton className="h-4 w-24" />
                              </div>
                              <div className="space-y-2">
                                <Skeleton className="ml-auto h-4 w-12" />
                                <Skeleton className="ml-auto h-3 w-10" />
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-gray-500">
                          {t("sheet.noServicesSelected")}
                        </p>
                      )}
                    </div>
                  </div>

                  {nextVisit ? (
                    <div className="border-t border-gray-200 pt-4">
                      <h3 className="mb-2 text-xs font-medium text-gray-500">
                        {t("followUp.title")}
                      </h3>
                      <p className="text-sm font-medium text-gray-900">
                        {nextVisit.title || t("sheet.noTreatment")}
                      </p>
                      <p className="mt-1 text-xs text-gray-500">
                        {format(nextVisit.start, "EEE d MMM yyyy", {
                          locale: dateFnsLocale,
                        })}{" "}
                        {t("sheet.at")} {format(nextVisit.start, "HH:mm")}
                      </p>
                    </div>
                  ) : null}

                  <div className="border-t border-gray-200 pt-4">
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <h3 className="text-xs font-medium text-gray-500">
                        {t("sheet.lastVisit")}
                      </h3>
                      <button
                        type="button"
                        className="cursor-pointer text-xs font-medium text-gray-700 hover:text-gray-900"
                        onClick={() => setDetailTab("history")}
                      >
                        {t("sheet.allVisits")}
                      </button>
                    </div>
                    {(() => {
                      if (
                        !historyReady &&
                        Boolean(event?.client?.email || clientEmail.trim())
                      ) {
                        return (
                          <div
                            className="space-y-2"
                            role="status"
                            aria-busy="true"
                            aria-label={tPos("common.loading")}
                          >
                            <Skeleton className="h-4 w-40" />
                            <Skeleton className="h-3 w-52" />
                          </div>
                        );
                      }
                      const lastVisit = clientHistory?.appointments.find(
                        (appointment) =>
                          appointment.id !== appointmentRecordId &&
                          !appointment.is_canceled &&
                          new Date(appointment.start) < thisVisitStart,
                      );
                      if (!lastVisit) {
                        return (
                          <p className="text-sm text-gray-500">
                            {t("sheet.noAppointmentHistory")}
                          </p>
                        );
                      }
                      const visitStart = new Date(lastVisit.start);
                      const visitEnd = new Date(lastVisit.end);
                      return (
                        <div>
                          <p className="text-sm font-medium text-gray-900">
                            {formatHistoryAppointmentTitle(
                              lastVisit,
                              t("sheet.noTreatment"),
                            )}
                          </p>
                          <p className="text-xs text-gray-500 mt-1">
                            {format(visitStart, "MMM d, yyyy", {
                              locale: dateFnsLocale,
                            })}{" "}
                            {t("sheet.at")} {format(visitStart, "HH:mm")} -{" "}
                            {format(visitEnd, "HH:mm")}
                          </p>
                        </div>
                      );
                    })()}
                  </div>
                  </>
                  ) : null}

                  {detailTab === "fiche" ? <FichePanel session={fiche} /> : null}

                  {detailTab === "overview" ? (
                  <>
                  {/* Result Image */}
                  {staffImagePath && (
                    <Collapsible
                      open={isStaffImageOpen}
                      onOpenChange={setIsStaffImageOpen}
                    >
                      <CollapsibleTrigger className="flex cursor-pointer items-center gap-2 w-full text-left">
                        {isStaffImageOpen ? (
                          <RiArrowDownSLine
                            className="h-4 w-4 text-gray-500"
                            aria-hidden="true"
                          />
                        ) : (
                          <RiArrowRightSLine
                            className="h-4 w-4 text-gray-500"
                            aria-hidden="true"
                          />
                        )}
                        <span className="text-xs font-medium text-gray-500">
                          {t("form.resultImage")}
                        </span>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <div className="relative w-full max-w-md mt-2">
                          <img
                            src={`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/company/${staffImagePath}`}
                            alt={t("form.resultImage")}
                            className="w-full h-auto rounded-lg border border-gray-200"
                          />
                        </div>
                      </CollapsibleContent>
                    </Collapsible>
                  )}

                  {/* Client Image */}
                  {clientImagePath && (
                    <Collapsible
                      open={isClientImageOpen}
                      onOpenChange={setIsClientImageOpen}
                    >
                      <CollapsibleTrigger className="flex cursor-pointer items-center gap-2 w-full text-left">
                        {isClientImageOpen ? (
                          <RiArrowDownSLine
                            className="h-4 w-4 text-gray-500"
                            aria-hidden="true"
                          />
                        ) : (
                          <RiArrowRightSLine
                            className="h-4 w-4 text-gray-500"
                            aria-hidden="true"
                          />
                        )}
                        <span className="text-xs font-medium text-gray-500">
                          {t("form.clientImage")}
                        </span>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <div className="relative w-full max-w-md mt-2">
                          <img
                            src={`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/company/${clientImagePath}`}
                            alt={t("form.clientImage")}
                            className="w-full h-auto rounded-lg border border-gray-200"
                          />
                        </div>
                      </CollapsibleContent>
                    </Collapsible>
                  )}
                  </>
                  ) : null}

                  {detailTab === "history" ? (
                  <>
                  {/* History Section */}
                  {clientEmail.trim() && (
                    <div>
                      <h3 className="text-base font-semibold text-gray-900 mb-4">
                        {t("sheet.clientHistory")}
                      </h3>
                      {!historyReady || isLoadingHistory ? (
                        <div
                          className="space-y-5"
                          role="status"
                          aria-busy="true"
                          aria-label={tPos("common.loading")}
                        >
                          {[0, 1, 2].map((i) => (
                            <div key={i} className="flex gap-3">
                              <Skeleton className="w-5 h-5 rounded-full mt-1 shrink-0" />
                              <div className="flex-1 space-y-2">
                                <Skeleton className="h-4 w-3/4" />
                                <Skeleton className="h-3 w-1/3" />
                                <Skeleton className="h-14 w-full rounded-md" />
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : clientHistory ? (
                        <div
                          role="list"
                          aria-label={t("sheet.clientHistory")}
                          className="space-y-1"
                        >
                          {clientHistory.timeline.length > 0 ? (
                            clientHistory.timeline.map((entry, index) => {
                              if (entry.type === "order") {
                                const order = entry.order;
                                const orderDate = new Date(order.date);
                                const formattedDate = format(orderDate, "d MMM yyyy", {
                                  locale: dateFnsLocale,
                                });
                                const formattedTime = format(orderDate, "HH:mm");
                                const paymentVisual =
                                  getHistoryOrderPaymentVisualState({ order });
                                const itemSummary = order.orderItems
                                  .map((item) =>
                                    formatHistoryOrderItemName(
                                      item,
                                      tPos("common.unknown"),
                                    ),
                                  )
                                  .filter(Boolean)
                                  .join(", ");

                                return (
                                  <div
                                    key={`order-${order.id}`}
                                    role="listitem"
                                    className="relative"
                                  >
                                    {index < clientHistory.timeline.length - 1 && (
                                      <div
                                        aria-hidden="true"
                                        className="absolute left-2.5 top-8 bottom-0 w-px bg-gray-200"
                                      />
                                    )}
                                    <div className="flex gap-3 min-w-0">
                                      <div
                                        aria-hidden="true"
                                        className="relative z-10 mt-1"
                                      >
                                        <div
                                          className={cn(
                                            "w-5 h-5 rounded-full border-2 flex items-center justify-center",
                                            paymentVisual.dotContainer,
                                          )}
                                        >
                                          <div
                                            className={cn(
                                              "w-1.5 h-1.5 rounded-full",
                                              paymentVisual.dot,
                                            )}
                                          />
                                        </div>
                                      </div>
                                      <div className="flex-1 min-w-0 pb-6">
                                        <div className="text-sm font-medium text-gray-900 mb-1 break-words">
                                          {itemSummary || t("sheet.standaloneSale")}
                                        </div>
                                        <div className="text-xs text-gray-500 mb-2">
                                          {formattedDate} {t("sheet.at")}{" "}
                                          {formattedTime}
                                        </div>
                                        <div
                                          role="button"
                                          tabIndex={0}
                                          onKeyDown={activateWithKeyboard}
                                          className="mt-2 cursor-pointer rounded-lg border border-gray-200 bg-gray-50 p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                          onClick={() =>
                                            setPosSession({
                                              mode: "order",
                                              order: {
                                                id: order.id,
                                                order_number: order.order_number,
                                                total_amount: order.total_amount,
                                                payment_status: order.payment_status,
                                                items: order.orderItems.map(
                                                  (item) => ({
                                                    ...item,
                                                    discount_amount:
                                                      item.discount_amount ??
                                                      null,
                                                  }),
                                                ),
                                              },
                                            })
                                          }
                                        >
                                          {order.order_number && (
                                            <div className="text-[9px] text-gray-500 break-all">
                                              {order.order_number}
                                            </div>
                                          )}
                                          {order.orderItems.length > 0 && (
                                            <div className="mt-2 space-y-1">
                                              <div className="text-xs font-medium text-gray-700 mb-1">
                                                {t("sheet.items")}:
                                              </div>
                                              {order.orderItems.map((item, idx) => {
                                                const itemName =
                                                  formatHistoryOrderItemName(
                                                    item,
                                                    tPos("common.unknown"),
                                                  );
                                                const quantity = item.quantity || 1;
                                                const unitPrice = item.unit_price || 0;
                                                const discountAmount =
                                                  item.discount_amount || 0;
                                                const total =
                                                  item.total || unitPrice * quantity;
                                                return (
                                                  <div key={item.id || idx}>
                                                    <div className="text-xs text-gray-600 flex justify-between items-center gap-2 min-w-0">
                                                      <span className="min-w-0 break-words">
                                                        {quantity}x {itemName}
                                                      </span>
                                                      <span className="font-medium shrink-0">
                                                        €{total.toFixed(2)}
                                                      </span>
                                                    </div>
                                                    {discountAmount > 0 && (
                                                      <div className="text-[11px] text-green-700 flex justify-between items-center gap-2 pl-4 min-w-0">
                                                        <span>{tPos("pos.discount")}</span>
                                                        <span className="shrink-0">
                                                          -€{discountAmount.toFixed(2)}
                                                        </span>
                                                      </div>
                                                    )}
                                                  </div>
                                                );
                                              })}
                                            </div>
                                          )}
                                          <div className="mt-2 space-y-1 border-t border-gray-200 pt-2">
                                            <div className="flex items-center justify-between text-xs text-gray-700">
                                              <span>{t("sheet.total")}</span>
                                              <span className="font-medium tabular-nums">
                                                €
                                                {order.total_amount?.toFixed(2) ||
                                                  t("common.notAvailable")}
                                              </span>
                                            </div>
                                            <div className="flex items-center justify-between text-xs text-gray-500">
                                              <span>{t("orderPanel.summary.paid")}</span>
                                              <span className="tabular-nums">
                                                €{order.amount_paid.toFixed(2)}
                                              </span>
                                            </div>
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                );
                              }

                              const appointment = entry.appointment;
                              const appointmentDate = new Date(
                                appointment.start,
                              );
                              const appointmentEnd = new Date(
                                appointment.end,
                              );
                              const formattedDate = format(
                                appointmentDate,
                                "d MMM yyyy",
                                { locale: dateFnsLocale },
                              );
                              const formattedTime = format(
                                appointmentDate,
                                "HH:mm",
                              );
                              const formattedEndTime = format(
                                appointmentEnd,
                                "HH:mm",
                              );
                              const paymentVisual =
                                getHistoryPaymentVisualState(appointment);
                              const bookedAs = formatBookedAsName(
                                appointment.booked_contact,
                                clientHistory.client,
                              );

                                return (
                                  <div
                                    key={appointment.id}
                                    role="listitem"
                                    className="relative"
                                  >
                                    {index < clientHistory.timeline.length - 1 && (
                                      <div
                                        aria-hidden="true"
                                        className="absolute left-2.5 top-8 bottom-0 w-px bg-gray-200"
                                      />
                                    )}
                                    <div className="flex gap-3 min-w-0">
                                      <div
                                        aria-hidden="true"
                                        className="relative z-10 mt-1"
                                      >
                                        <div
                                          className={cn(
                                            "w-5 h-5 rounded-full border-2 flex items-center justify-center",
                                            paymentVisual.dotContainer,
                                          )}
                                        >
                                          <div
                                            className={cn(
                                              "w-1.5 h-1.5 rounded-full",
                                              paymentVisual.dot,
                                            )}
                                          />
                                        </div>
                                      </div>
                                      <div className="flex-1 min-w-0 pb-6">
                                        <div className="text-sm font-medium text-gray-900 mb-1 break-words">
                                          {formatHistoryAppointmentTitle(
                                            appointment,
                                            t("sheet.noTreatment"),
                                          )}
                                        </div>
                                        <div className="text-xs text-gray-500 mb-2">
                                          {formattedDate} {t("sheet.at")} {formattedTime} -{" "}
                                          {formattedEndTime}
                                        </div>
                                        {bookedAs && (
                                          <div className="text-xs text-gray-500 mb-2">
                                            {t("sheet.bookedAs", { name: bookedAs })}
                                          </div>
                                        )}
                                        {appointment.staff && (
                                          <div className="text-xs text-gray-500 mb-2">
                                            {t("form.staff")}:{" "}
                                            {appointment.staff.first_name}{" "}
                                            {appointment.staff.last_name}
                                          </div>
                                        )}
                                        {appointment.order && (
                                          <div
                                            role="button"
                                            tabIndex={0}
                                            onKeyDown={activateWithKeyboard}
                                            className="mt-2 cursor-pointer rounded-lg border border-gray-200 bg-gray-50 p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                            onClick={() =>
                                              setPosSession({
                                                mode: "order",
                                                order: {
                                                  id: appointment.order!.id,
                                                  order_number:
                                                    appointment.order!
                                                      .order_number,
                                                  total_amount:
                                                    appointment.order!
                                                      .total_amount,
                                                  payment_status:
                                                    appointment.order!
                                                      .payment_status,
                                                  fallback_item_labels:
                                                    appointment.services.map(
                                                      (treatment) =>
                                                        treatment.serviceVariant?.name
                                                          ? `${treatment.serviceName} - ${treatment.serviceVariant.name}`
                                                          : treatment.serviceName,
                                                    ),
                                                  items: (appointment.orderItems || []).map(
                                                    (item) => ({
                                                      ...item,
                                                      discount_amount:
                                                        item.discount_amount ??
                                                        null,
                                                    }),
                                                  ),
                                                },
                                              })
                                            }
                                          >
                                            {appointment.order.order_number && (
                                              <div className="text-[9px] text-gray-500 break-all">
                                                {appointment.order.order_number}
                                              </div>
                                            )}
                                            {/* Order Items */}
                                            {appointment.orderItems &&
                                              appointment.orderItems.length >
                                                0 && (
                                                <div className="mt-2 space-y-1">
                                                  <div className="text-xs font-medium text-gray-700 mb-1">
                                                    {t("sheet.items")}:
                                                  </div>
                                                  {appointment.orderItems.map(
                                                    (
                                                      item: {
                                                        id: string;
                                                        quantity: number | null;
                                                        unit_price:
                                                          | number
                                                          | null;
                                                        total: number | null;
                                                        discount_amount:
                                                          | number
                                                          | null;
                                                        product: {
                                                          id: string;
                                                          name: string | null;
                                                        } | null;
                                                        service: {
                                                          id: string;
                                                          name: string | null;
                                                        } | null;
                                                        service_variant: {
                                                          id: string;
                                                          name: string | null;
                                                          service?: {
                                                            id: string;
                                                            name:
                                                              | string
                                                              | null;
                                                          } | null;
                                                        } | null;
                                                      },
                                                      idx: number,
                                                    ) => {
                                                      const itemName =
                                                        item.product?.name ||
                                                        (item.service?.name &&
                                                        item.service_variant?.name
                                                          ? `${item.service.name} - ${item.service_variant.name}`
                                                          : item.service_variant
                                                                ?.service
                                                                ?.name &&
                                                              item
                                                                .service_variant
                                                                ?.name
                                                            ? `${item.service_variant.service.name} - ${item.service_variant.name}`
                                                          : item.service?.name ||
                                                            item.service_variant?.name) ||
                                                        tPos("common.unknown");
                                                      const quantity =
                                                        item.quantity || 1;
                                                      const unitPrice =
                                                        item.unit_price || 0;
                                                      const discountAmount =
                                                        item.discount_amount || 0;
                                                      const total =
                                                        item.total ||
                                                        unitPrice * quantity;

                                                      return (
                                                        <div key={item.id || idx}>
                                                          <div
                                                            className="text-xs text-gray-600 flex justify-between items-center gap-2 min-w-0"
                                                          >
                                                            <span className="min-w-0 break-words">
                                                              {quantity}x{" "}
                                                              {itemName}
                                                            </span>
                                                            <span className="font-medium shrink-0">
                                                              €{total.toFixed(2)}
                                                            </span>
                                                          </div>
                                                          {discountAmount > 0 && (
                                                            <div className="text-[11px] text-green-700 flex justify-between items-center gap-2 pl-4 min-w-0">
                                                              <span>
                                                                {tPos(
                                                                  "pos.discount",
                                                                )}
                                                              </span>
                                                              <span className="shrink-0">
                                                                -€
                                                                {discountAmount.toFixed(
                                                                  2,
                                                                )}
                                                              </span>
                                                            </div>
                                                          )}
                                                        </div>
                                                      );
                                                    },
                                                  )}
                                                </div>
                                              )}
                                            <div className="mt-2 space-y-1 border-t border-gray-200 pt-2">
                                              <div className="flex items-center justify-between text-xs text-gray-700">
                                                <span>{t("sheet.total")}</span>
                                                <span className="font-medium tabular-nums">
                                                  €
                                                  {appointment.order.total_amount?.toFixed(
                                                    2,
                                                  ) || t("common.notAvailable")}
                                                </span>
                                              </div>
                                              <div className="flex items-center justify-between text-xs text-gray-500">
                                                <span>{t("orderPanel.summary.paid")}</span>
                                                <span className="tabular-nums">
                                                  €
                                                  {(appointment.order.amount_paid || 0).toFixed(2)}
                                                </span>
                                              </div>
                                              {appointment.order.payment_status && (
                                                <div className="flex items-center justify-between text-xs">
                                                  <span className="text-gray-500">
                                                    {t("sheet.status")}
                                                  </span>
                                                  <span
                                                    className={cn(
                                                      "font-medium",
                                                      paymentVisual.labelClass,
                                                    )}
                                                  >
                                                    {paymentVisual.label}
                                                  </span>
                                                </div>
                                              )}
                                            </div>
                                          </div>
                                        )}
                                        {appointment.notes && (
                                          <div className="mt-2">
                                            <div className="text-xs font-medium text-gray-500 mb-1">
                                              {t("form.clientNotes")}:
                                            </div>
                                            <div className="text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">
                                              {appointment.notes}
                                            </div>
                                          </div>
                                        )}
                                        {appointment.staff_notes && (
                                          <div className="mt-2">
                                            <div className="text-xs font-medium text-gray-500 mb-1">
                                              {t("form.staffNotes")}:
                                            </div>
                                            <div className="text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">
                                              {appointment.staff_notes}
                                            </div>
                                          </div>
                                        )}
                                        {appointment.staff_image_path && (
                                          <Collapsible
                                            open={expandedHistoryImages.has(
                                              appointment.id,
                                            )}
                                            onOpenChange={(open) => {
                                              const newSet = new Set(
                                                expandedHistoryImages,
                                              );
                                              if (open) {
                                                newSet.add(appointment.id);
                                              } else {
                                                newSet.delete(appointment.id);
                                              }
                                              setExpandedHistoryImages(newSet);
                                            }}
                                          >
                                            <CollapsibleTrigger className="flex cursor-pointer items-center gap-2 w-full text-left mt-2">
                                              {expandedHistoryImages.has(
                                                appointment.id,
                                              ) ? (
                                                <RiArrowDownSLine
                            className="h-4 w-4 text-gray-500"
                            aria-hidden="true"
                          />
                                              ) : (
                                                <RiArrowRightSLine
                            className="h-4 w-4 text-gray-500"
                            aria-hidden="true"
                          />
                                              )}
                                              <div className="text-xs font-medium text-gray-500">
                                                {t("form.resultImage")}
                                              </div>
                                            </CollapsibleTrigger>
                                            <CollapsibleContent>
                                              <div className="relative mt-2 h-40 w-40">
                                                <img
                                                  src={`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/company/${appointment.staff_image_path}`}
                                                  alt={t("form.resultImage")}
                                                  className="h-full w-full rounded-lg border border-gray-200 object-cover"
                                                />
                                              </div>
                                            </CollapsibleContent>
                                          </Collapsible>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              },
                            )
                          ) : (
                            <div className="text-center py-8 text-gray-500 text-sm">
                              {t("sheet.noClientHistory")}
                            </div>
                          )}
                          {historyHasMore && (
                            <div className="pt-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="w-full"
                                onClick={loadMoreHistory}
                                disabled={isLoadingMoreHistory}
                                aria-busy={isLoadingMoreHistory || undefined}
                              >
                                {isLoadingMoreHistory ? (
                                  <RiLoader4Line
                                    size={14}
                                    className="animate-spin"
                                    aria-hidden="true"
                                  />
                                ) : null}
                                {t("sheet.loadMoreHistory")}
                              </Button>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center justify-center py-8">
                          <div className="text-center text-gray-500">
                            <p className="text-sm">
                              {t("sheet.noClientData")}
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  </>
                  ) : null}

                  {detailTab === "payment" ? (
                    <div className="space-y-4">
                      <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
                        <p className="text-xs font-medium text-gray-500 mb-1">
                          {t("sheet.status")}
                        </p>
                        {orderStatus.isLoading ? (
                          <div
                            className="space-y-2"
                            role="status"
                            aria-busy="true"
                            aria-label={tPos("common.loading")}
                          >
                            <Skeleton className="h-4 w-24" />
                            <Skeleton className="h-4 w-16" />
                          </div>
                        ) : (
                          <>
                            <p className="text-sm font-semibold text-gray-900">
                              {orderStatus.hasOrder
                                ? orderStatus.currentAppointmentOrder?.payment_status ||
                                  t("sheet.paymentUnknown")
                                : t("sheet.paymentUnpaid")}
                            </p>
                            {orderStatus.currentAppointmentOrder?.total_amount != null ? (
                              <p className="text-sm text-gray-600 mt-1">
                                €{Number(orderStatus.currentAppointmentOrder.total_amount).toFixed(2)}
                              </p>
                            ) : null}
                          </>
                        )}
                      </div>
                      <Button
                        type="button"
                        className="w-full"
                        onClick={async () => {
                          if (!orderStatus.hasOrder) {
                            const treatments = mapAppointmentSegmentsToInput(
                              appointmentServices
                                .filter(
                                  (tr) =>
                                    tr.serviceId &&
                                    tr.serviceVariantId &&
                                    tr.service &&
                                    tr.serviceVariant,
                                )
                                .map((tr) => ({
                                  serviceId: tr.serviceId,
                                  service: {
                                    id: tr.service.id,
                                    name: tr.service.name,
                                  },
                                  serviceVariant: {
                                    id: tr.serviceVariant.id,
                                    name: tr.serviceVariant.name,
                                    price: tr.serviceVariant.price,
                                    vat_rate: tr.serviceVariant.vat_rate,
                                  },
                                })),
                            );
                            setPosSession({ mode: "checkout", services: treatments });
                            return;
                          }
                          if (orderStatus.currentAppointmentOrder) {
                            setPosSession({
                              mode: "order",
                              order: orderStatus.currentAppointmentOrder,
                            });
                            return;
                          }
                          const fetched = await orderStatus.fetchOrderForAppointment(
                            appointmentRecordId,
                          );
                          if (fetched) {
                            setPosSession({ mode: "order", order: fetched });
                          } else {
                            toast.error(t("orderPanel.errors.orderNotFound"));
                          }
                        }}
                      >
                        {orderStatus.hasOrder
                          ? t("orderPanel.actions.openOrder")
                          : t("sheet.actions.viewCart")}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : (
                // Edit Mode (Form)
                <div className={cn("space-y-6", isMobile ? "py-4" : "py-6")}>
                  {/* Treatments Section */}
                  <div data-treatments className="space-y-2 min-w-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <Label id="appointment-treatments-label">
                        {t("form.treatments")}
                      </Label>
                      {treatmentSummary && (
                        <span className="text-xs text-gray-500 truncate">
                          {t("form.treatmentSummary", treatmentSummary)}
                        </span>
                      )}
                    </div>
                    <div
                      role="group"
                      aria-labelledby="appointment-treatments-label"
                      className="space-y-2 min-w-0"
                    >
                      {appointmentServices.map((treatment, index) =>
                        index === editingIndex &&
                        (isTreatmentEditorOpen ||
                          !(
                            treatment.serviceId &&
                            treatment.serviceVariantId &&
                            treatment.serviceVariant
                          )) ? (
                          <div
                            key={treatment.id}
                            className="flex items-start gap-2 min-w-0"
                          >
                            <TreatmentPicker
                              inputId="appointment-treatment"
                              className="min-w-0 flex-1"
                              treatments={services}
                              selectedTreatmentId={treatment.serviceId}
                              defaultOpen={isTreatmentEditorOpen}
                              isInvalid={Boolean(
                                fieldErrors.treatment || fieldErrors.variant,
                              )}
                              describedBy={
                                fieldErrors.treatment
                                  ? "appointment-treatment-error"
                                  : fieldErrors.variant
                                    ? "appointment-variant-error"
                                    : undefined
                              }
                              onSelect={(serviceId, variantId) => {
                                updateCurrentTreatment(serviceId, variantId);
                                setIsTreatmentEditorOpen(false);
                                clearFieldError("treatment");
                                clearFieldError("variant");
                              }}
                              onClose={() => setIsTreatmentEditorOpen(false)}
                            />
                            {appointmentServices.length > 1 && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => removeTreatment(index)}
                                className="h-9 w-9 shrink-0 p-0 text-gray-400 hover:text-red-600"
                                aria-label={t("form.removeTreatment")}
                              >
                                <RiCloseLargeLine size={14} aria-hidden="true" />
                              </Button>
                            )}
                          </div>
                        ) : (
                          <div
                            key={treatment.id}
                            className="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 pl-3 pr-1 py-1.5 min-w-0"
                          >
                            <button
                              type="button"
                              className="flex flex-1 items-center justify-between gap-3 min-w-0 cursor-pointer text-left"
                              onClick={() => setEditingTreatment(index)}
                            >
                              <div className="min-w-0">
                                <div
                                  className="font-medium text-sm truncate"
                                  title={treatment.service?.name}
                                >
                                  {treatment.service?.name ||
                                    t("form.selectTreatment")}
                                </div>
                                {treatment.serviceVariant && (
                                  <div className="text-xs text-gray-500 truncate">
                                    {treatment.serviceVariant.name} ·{" "}
                                    {treatment.serviceVariant.duration_in_minutes}{" "}
                                    min
                                    {isMultiStaffVisit && treatment.staffId
                                      ? ` · ${staffDisplayName(treatment.staffId)}`
                                      : ""}
                                  </div>
                                )}
                              </div>
                              {treatment.serviceVariant && (
                                <span className="shrink-0 text-sm text-gray-700">
                                  €{treatment.serviceVariant.price}
                                </span>
                              )}
                            </button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => removeTreatment(index)}
                              className="h-8 w-8 shrink-0 p-0 text-gray-400 hover:text-red-600"
                              aria-label={t("form.removeTreatment")}
                            >
                              <RiCloseLargeLine size={14} aria-hidden="true" />
                            </Button>
                          </div>
                        ),
                      )}
                    </div>
                    {canAddTreatment && (
                      <Button
                        data-add-treatment
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="-ml-2.5 text-gray-600"
                        onClick={addNewTreatment}
                      >
                        <RiAddLine size={16} aria-hidden="true" />
                        {t("sheet.actions.addTreatment")}
                      </Button>
                    )}
                    {fieldErrors.treatment && (
                      <p
                        id="appointment-treatment-error"
                        role="alert"
                        className="text-sm text-destructive"
                      >
                        {fieldErrors.treatment}
                      </p>
                    )}
                    {fieldErrors.variant && (
                      <p
                        id="appointment-variant-error"
                        role="alert"
                        className="text-sm text-destructive"
                      >
                        {fieldErrors.variant}
                      </p>
                    )}
                  </div>

                  {!isWalkIn && (
                  <div className="relative *:not-first:mt-1.5">
                    <Label htmlFor="appointment-client-search">
                      {t("form.clientEmail")}
                    </Label>
                    <div className="relative">
                      <Input
                        id="appointment-client-search"
                        type="email"
                        placeholder={t("form.searchPlaceholder")}
                        {...clientSearch.getInputProps(selectClient)}
                        value={clientSearch.searchTerm}
                        onChange={(e) => {
                          const value = e.target.value;
                          clientSearch.handleChange(value);
                          setClientEmail(value);
                        }}
                        onFocus={() => {
                          if (clientSearch.results.length > 0) {
                            clientSearch.setShowDropdown(true);
                          }
                        }}
                        onBlur={() => clientSearch.setShowDropdown(false)}
                        className="text-base"
                      />
                      {clientSearch.isSearching && (
                        <div
                          role="status"
                          className="absolute right-3 top-1/2 transform -translate-y-1/2"
                        >
                          <RiLoader4Line
                            size={16}
                            className="animate-spin text-gray-400"
                            aria-hidden="true"
                          />
                          <span className="sr-only">
                            {tPos("common.loading")}
                          </span>
                        </div>
                      )}
                    </div>

                    <ClientSearchListbox
                      search={clientSearch}
                      label={tPos("clients.searchResults")}
                      onSelect={selectClient}
                    />

                    {clientSearch.showDropdown &&
                      !clientSearch.isSearching &&
                      clientSearch.searchError && (
                      <div
                        role="status"
                        className="absolute z-50 w-full mt-1 rounded-md border border-gray-200 bg-white px-4 py-3 text-sm text-gray-500 shadow-lg"
                      >
                        {t("form.clientSearchFailed")}
                      </div>
                    )}
                    {fieldErrors.client && (
                      <p
                        id="appointment-client-error"
                        role="alert"
                        className="text-sm text-destructive"
                      >
                        {fieldErrors.client}
                      </p>
                    )}
                  </div>
                  )}

                  <div className="grid grid-cols-2 gap-4">
                    <div className="*:not-first:mt-1.5">
                      <Label htmlFor="appointment-client-first-name">
                        {t("form.clientFirstName")}
                      </Label>
                      <Input
                        id="appointment-client-first-name"
                        type="text"
                        autoComplete="given-name"
                        placeholder={t("form.firstNamePlaceholder")}
                        value={clientFirstName}
                        onChange={(e) => setClientFirstName(e.target.value)}
                        readOnly={clientNamesLocked}
                        className="text-base read-only:cursor-default"
                      />
                    </div>
                    <div className="*:not-first:mt-1.5">
                      <Label htmlFor="appointment-client-last-name">
                        {t("form.clientLastName")}
                      </Label>
                      <Input
                        id="appointment-client-last-name"
                        type="text"
                        autoComplete="family-name"
                        placeholder={t("form.lastNamePlaceholder")}
                        value={clientLastName}
                        onChange={(e) => setClientLastName(e.target.value)}
                        readOnly={clientNamesLocked}
                        className="text-base read-only:cursor-default"
                      />
                    </div>
                  </div>

                  {!isWalkIn && !appointmentRecordId && (
                    <div className="*:not-first:mt-1.5">
                      <Label htmlFor="client-phone">
                        {t("form.clientPhone")}
                      </Label>
                      <Input
                        id="client-phone"
                        type="tel"
                        autoComplete="tel"
                        placeholder={t("form.phonePlaceholder")}
                        value={clientPhone}
                        onChange={(e) => setClientPhone(e.target.value)}
                        className="text-base"
                      />
                      {phoneMatch && (
                        <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/40 px-3 py-2">
                          <p className="text-sm">
                            {t("form.phoneMatchFound", {
                              name:
                                [phoneMatch.first_name, phoneMatch.last_name]
                                  .filter(Boolean)
                                  .join(" ")
                                  .trim() || phoneMatch.email,
                            })}
                          </p>
                          <button
                            type="button"
                            className="text-sm font-medium underline"
                            onClick={() => selectClient(phoneMatch)}
                          >
                            {t("form.useExistingClient")}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="*:not-first:mt-1.5">
                    <Label htmlFor="appointment-staff">{t("form.staff")}</Label>
                    <Select
                      value={selectedStaffId || undefined}
                      onValueChange={(value) => {
                        setSelectedStaffId(value);
                        isStaffPickedRef.current = true;
                        setAppointmentServices((prev) =>
                          prev.map((item) =>
                            // A split new visit: only what this person can do.
                            appointmentRecordId || eligibleStaffIds(item).includes(value)
                              ? { ...item, staffId: value }
                              : item,
                          ),
                        );
                        clearFieldError("staff");
                      }}
                    >
                      <SelectTrigger
                        id="appointment-staff"
                        className="h-10 [&>span]:line-clamp-none"
                        aria-invalid={Boolean(fieldErrors.staff)}
                        aria-describedby={
                          fieldErrors.staff
                            ? "appointment-staff-error"
                            : undefined
                        }
                      >
                        <SelectValue placeholder={t("form.selectStaff")} />
                      </SelectTrigger>
                      <SelectContent>
                        {visitStaffOptions.map((staff) => (
                          <SelectItem
                            key={staff.id}
                            value={staff.id}
                            className="py-2"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <StaffSelectAvatar staff={staff} />
                              <span className="truncate">
                                {staffFullName(staff)}
                              </span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {fieldErrors.staff && (
                      <p
                        id="appointment-staff-error"
                        role="alert"
                        className="text-sm text-destructive"
                      >
                        {fieldErrors.staff}
                      </p>
                    )}
                  </div>

                  {appointmentRecordId && (
                    <div className="*:not-first:mt-1.5">
                      <Label htmlFor="date-picker" className="px-1">
                        {t("form.startDate")}
                      </Label>
                      <Popover open={startDateOpen} onOpenChange={setStartDateOpen}>
                        <PopoverTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            id="date-picker"
                            className="w-full justify-between font-normal"
                          >
                            {startDate
                              ? format(startDate, "EEEE d MMMM yyyy", {
                                  locale: dateFnsLocale,
                                })
                              : t("form.selectDate")}
                            <RiCalendarLine size={16} aria-hidden="true" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-2" align="start">
                          <Calendar
                            mode="single"
                            locale={dateFnsLocale}
                            weekStartsOn={1}
                            selected={startDate}
                            defaultMonth={startDate}
                            onSelect={(date) => {
                              if (date) {
                                changeStartDate(date);
                                setStartDateOpen(false);
                              }
                            }}
                          />
                        </PopoverContent>
                      </Popover>
                    </div>
                  )}

                  {appointmentRecordId && (
                    <div className="grid grid-cols-2 gap-4">
                      <div className="*:not-first:mt-1.5">
                        <Label htmlFor="start-time" className="px-1">
                          {t("form.startTime")}
                        </Label>
                        <TimeField
                          id="start-time"
                          value={startTime}
                          onChange={(value) => {
                            setStartTime(value);
                            clearFieldError("startTime");
                          }}
                          invalid={Boolean(fieldErrors.startTime)}
                          describedBy={
                            fieldErrors.startTime
                              ? "appointment-start-time-error"
                              : undefined
                          }
                        />
                        {fieldErrors.startTime && (
                          <p
                            id="appointment-start-time-error"
                            role="alert"
                            className="text-sm text-destructive"
                          >
                            {fieldErrors.startTime}
                          </p>
                        )}
                      </div>
                      <div className="*:not-first:mt-1.5">
                        <Label htmlFor="end-time" className="px-1">
                          {t("form.endTime")}
                        </Label>
                        <TimeField
                          id="end-time"
                          value={endTime}
                          onChange={changeEndTime}
                          invalid={Boolean(fieldErrors.endTime)}
                          describedBy={
                            fieldErrors.endTime
                              ? "appointment-end-time-error"
                              : undefined
                          }
                        />
                        {fieldErrors.endTime && (
                          <p
                            id="appointment-end-time-error"
                            role="alert"
                            className="text-sm text-destructive"
                          >
                            {fieldErrors.endTime}
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {!appointmentRecordId && (
                    <MomentPicker
                      timeId="start-time"
                      date={startDate}
                      time={startTime}
                      endTimeId="end-time"
                      endTime={
                        validateTimeFormat(startTime) && completedServices.length > 0
                          ? endTime
                          : null
                      }
                      search={slotSearch}
                      timeError={fieldErrors.startTime}
                      endTimeError={fieldErrors.endTime}
                      onEndTimeChange={changeEndTime}
                      onDateChange={changeStartDate}
                      onTimeChange={(time) => {
                        setStartTime(time);
                        clearFieldError("startTime");
                      }}
                      onPickInCalendar={
                        onPickInCalendar ? pickNewVisitInCalendar : undefined
                      }
                    />
                  )}

                  {savedNotes.client && (
                  <div className="*:not-first:mt-1.5">
                    <Label htmlFor="appointment-client-notes">
                      {t("form.clientNotes")}
                    </Label>
                    <Input
                      id="appointment-client-notes"
                      placeholder={t("form.notesPlaceholder")}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      className="text-base"
                    />
                  </div>
                  )}

                  {savedNotes.staff && (
                  <div className="*:not-first:mt-1.5">
                    <Label htmlFor="appointment-staff-notes">
                      {t("form.staffNotes")}
                    </Label>
                    <Input
                      id="appointment-staff-notes"
                      placeholder={t("form.staffNotesPlaceholder")}
                      value={staffNotes}
                      onChange={(e) => setStaffNotes(e.target.value)}
                      className="text-base"
                    />
                  </div>
                  )}

                  {/* Result photos belong on an existing visit, after the work. */}
                  {appointmentRecordId && (
                  <div className="*:not-first:mt-1.5">
                    <Label htmlFor="appointment-result-image">
                      {t("form.resultImage")}
                    </Label>
                    <div className="space-y-2">
                      {/* Image Upload Area */}
                      {/* The sr-only file input is the keyboard target; the zone is for mouse and drag-and-drop. */}
                      <div
                        onClick={openFileDialog}
                        onDragEnter={handleDragEnter}
                        onDragLeave={handleDragLeave}
                        onDragOver={handleDragOver}
                        onDrop={handleDrop}
                        data-dragging={isDragging || undefined}
                        className={cn(
                          "relative flex h-32 w-full cursor-pointer items-center justify-center overflow-hidden rounded-lg border-2 border-dashed border-gray-300 bg-gray-50 transition-colors hover:border-gray-400 hover:bg-gray-100 has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring data-[dragging=true]:border-blue-400 data-[dragging=true]:bg-blue-50",
                        )}
                      >
                        <input
                          {...getInputProps()}
                          id="appointment-result-image"
                          className="sr-only"
                          aria-describedby={
                            uploadErrors.length > 0
                              ? "appointment-result-image-error"
                              : undefined
                          }
                        />

                        {/* Show uploaded image preview */}
                        {files[0]?.preview ? (
                          <img
                            src={files[0].preview}
                            alt={t("form.resultImage")}
                            className="h-full w-full object-cover"
                          />
                        ) : staffImagePath ? (
                          /* Show existing image from database */
                          <img
                            src={`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/company/${staffImagePath}`}
                            alt={t("form.resultImage")}
                            className="h-full w-full object-cover"
                            onError={(e) => {
                              const target = e.target as HTMLImageElement;
                              target.style.display = "none";
                            }}
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center text-gray-500">
                            <ImagePlusIcon
                              className="h-8 w-8 mb-2"
                              aria-hidden="true"
                            />
                            <span className="text-sm">
                              {t("form.resultImageUpload")}
                            </span>
                            <span className="text-xs text-gray-400 mt-1">
                              {t("form.resultImageMaxSize", {
                                size: maxSizeMB,
                              })}
                            </span>
                          </div>
                        )}

                        {/* Upload icon overlay */}
                        {!files[0]?.preview && staffImagePath && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/20 opacity-0 transition-opacity hover:opacity-100">
                            <ImagePlusIcon
                              className="h-6 w-6 text-white"
                              aria-hidden="true"
                            />
                          </div>
                        )}
                      </div>

                      {/* Remove button for uploaded files */}
                      {(files[0]?.preview || staffImagePath) && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={async () => {
                            // Remove from UI state
                            if (files[0]?.preview) {
                              removeFile(files[0].id);
                            }

                            // Delete from storage if there's an existing image path
                            if (staffImagePath && appointmentRecordId) {
                              try {
                                const supabase = createClient();
                                const { error: deleteError } =
                                  await supabase.storage
                                    .from("company")
                                    .remove([staffImagePath]);

                                if (deleteError) {
                                  console.warn(
                                    "Could not delete image from storage:",
                                    deleteError,
                                  );
                                  toast.error(
                                    t("error.resultImageDeleteFailed"),
                                  );
                                } else {
                                  // Update the appointment to remove the image path
                                  await supabase
                                    .from("appointment")
                                    .update({ staff_image_path: null })
                                    .eq("id", appointmentRecordId);
                                }
                              } catch (error) {
                                console.error("Error deleting image:", error);
                                toast.error(t("error.resultImageDeleteError"));
                              }
                            }

                            setStaffImagePath(null);
                          }}
                          className="w-full"
                        >
                          <XIcon className="h-4 w-4 mr-2" aria-hidden="true" />
                          {t("form.removeImage")}
                        </Button>
                      )}

                      {/* Upload errors */}
                      {uploadErrors.length > 0 && (
                        <div
                          id="appointment-result-image-error"
                          role="alert"
                          className="text-destructive text-xs"
                        >
                          {uploadErrors[0]}
                        </div>
                      )}
                    </div>
                  </div>
                  )}
                </div>
              )}
            </div>

            {isEditMode || !appointmentRecordId ? (
              <SheetFooter
                className={cn(
                  "flex-row items-center sm:justify-between flex-shrink-0 border-t border-gray-200",
                  isMobile ? "px-4 py-4" : "h-20 px-6 py-0",
                )}
              >
                {appointmentRecordId && (
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={handleDelete}
                    disabled={isLoading}
                    aria-label={t("delete")}
                  >
                    {isLoading ? (
                      <RiLoader4Line
                        size={16}
                        className="animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <RiDeleteBinLine size={16} aria-hidden="true" />
                    )}
                  </Button>
                )}
                <div
                  className={cn(
                    "flex flex-1 justify-end gap-2",
                    isMobile ? "gap-3" : "",
                  )}
                >
                  <Button
                    variant="outline"
                    onClick={() => {
                      if (appointmentRecordId) {
                        setIsEditMode(false);
                      } else {
                        handleClose();
                      }
                    }}
                  >
                    {tPos("common.cancel")}
                  </Button>
                  <Button
                    variant="default"
                    onClick={handleSave}
                    aria-disabled={isLoading || undefined}
                    aria-busy={isLoading || undefined}
                    className="min-w-20"
                  >
                    {isLoading ? (
                      <RiLoader4Line
                        size={16}
                        className="animate-spin mr-2"
                        aria-hidden="true"
                      />
                    ) : null}
                    {tPos("common.save")}
                  </Button>
                </div>
              </SheetFooter>
            ) : (
              // View Mode Footer
              <SheetFooter
                className={cn(
                  "flex-row items-center sm:justify-between flex-shrink-0 border-t border-gray-200",
                  isMobile ? "px-4 py-4" : "h-20 px-6 py-0",
                )}
              >
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={handleDelete}
                    disabled={isLoading}
                    aria-label={t("delete")}
                  >
                    {isLoading ? (
                      <RiLoader4Line
                        size={16}
                        className="animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <RiDeleteBinLine size={16} aria-hidden="true" />
                    )}
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => setIsEditMode(true)}
                    aria-label={t("edit")}
                  >
                    <RiEditLine size={16} aria-hidden="true" />
                  </Button>
                </div>
                <Button
                  ref={followUpButtonRef}
                  variant={nextVisit || showFollowUp ? "outline" : "default"}
                  disabled={services.length === 0}
                  aria-expanded={showFollowUp}
                  onClick={() => {
                    setPosSession(null);
                    if (showFollowUp) setResumedDraft(null);
                    setIsFollowUpOpen(!showFollowUp);
                  }}
                >
                  <RiCalendarScheduleLine size={16} aria-hidden="true" />
                  {t("followUp.title")}
                </Button>
              </SheetFooter>
            )}
          </div>

          {posSession && appointmentRecordId && !isMobile && (
            <EmbeddedPosSession
              key={`${appointmentRecordId}-${posSession.mode}`}
              companyId={companyId}
              appointmentId={appointmentRecordId}
              clientId={clientHistory?.client?.id}
              clientEmail={clientEmail}
              clientDisplayName={clientDisplayName}
              mode={posSession.mode}
              services={
                posSession.mode === "checkout" ? posSession.services : undefined
              }
              order={posSession.mode === "order" ? posSession.order : undefined}
              onSaleComplete={() => {
                onRefresh?.();
                void orderStatus.refreshOrderStatus();
                handleClose();
              }}
              onHistoryRefresh={async () => {
                if (clientEmail.trim()) {
                  await fetchClientHistory(clientEmail);
                }
                await orderStatus.refreshOrderStatus();
              }}
              onRequestClose={() => setPosSession(null)}
            />
          )}

          {showFollowUp && companyId ? (
            <FollowUpPanel
              companyId={companyId}
              locationId={event?.locationId || locationId || null}
              visitStart={thisVisitStart}
              treatments={viewTreatments.map((treatment) => ({
                serviceId: treatment.serviceId,
                serviceVariantId: treatment.serviceVariantId,
                staffId: treatment.staffId || selectedStaffId,
              }))}
              person={{
                clientId: event?.client?.id,
                firstName: clientFirstName.trim(),
                lastName: clientLastName.trim(),
                email: clientEmail.trim(),
                phone: clientPhone.trim(),
              }}
              catalog={visitCatalog}
              isMobile={isMobile}
              draft={resumedDraft}
              onPickInCalendar={onPickInCalendar}
              onClose={closeFollowUp}
              onBooked={() => {
                closeFollowUp();
                setDetailTab("overview");
                void refreshClientVisits();
                onRefresh?.();
              }}
            />
          ) : null}
        </div>
      </SheetContent>

      {/* Add Items Dialog */}
      <Dialog open={showAddItemsDialog} onOpenChange={setShowAddItemsDialog}>
        <DialogContent className="!w-[1000px] !max-w-[1000px] h-[850px] overflow-hidden flex flex-col p-0">
          <DialogHeader className="px-6 pt-6 pb-4">
            <DialogTitle>{t("sheet.addItemsDialog.title")}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col flex-1 min-h-0">
            {/* Main Category Navigation */}
            <div className="flex items-center gap-2 px-6 pb-4 border-b">
              <Button
                variant={
                  selectedItemCategory === "products" ? "default" : "outline"
                }
                size="sm"
                className={cn(
                  "flex items-center gap-2",
                  selectedItemCategory === "products" &&
                    "bg-primary text-primary-foreground",
                )}
                onClick={() => setSelectedItemCategory("products")}
                aria-pressed={selectedItemCategory === "products"}
              >
                <span aria-hidden="true">🛍️</span>
                <span>{t("sheet.addItemsDialog.products")}</span>
              </Button>
              <Button
                variant={
                  selectedItemCategory === "treatments" ? "default" : "outline"
                }
                size="sm"
                className={cn(
                  "flex items-center gap-2",
                  selectedItemCategory === "treatments" &&
                    "bg-primary text-primary-foreground",
                )}
                onClick={() => setSelectedItemCategory("treatments")}
                aria-pressed={selectedItemCategory === "treatments"}
              >
                <span aria-hidden="true">💆</span>
                <span>{t("sheet.addItemsDialog.treatments")}</span>
              </Button>
            </div>

            {/* Treatment Navigation Bar - Horizontal Scrollable */}
            {selectedItemCategory === "treatments" &&
              posServices.length > 0 && (
                <div className="flex items-center gap-2 px-6 py-3 border-b bg-gray-50 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
                  {posServices.map((treatment) => (
                    <button
                      key={treatment.id}
                      type="button"
                      aria-pressed={selectedServiceNav === treatment.id}
                      onClick={() => {
                        setSelectedServiceNav(treatment.id);
                        const element = treatmentScrollRefs.current.get(
                          treatment.id,
                        );
                        if (element) {
                          element.scrollIntoView({
                            behavior: "smooth",
                            block: "start",
                          });
                        }
                      }}
                      className={cn(
                        "flex-shrink-0 cursor-pointer px-4 py-2 rounded-full text-sm font-medium transition-colors whitespace-nowrap",
                        selectedServiceNav === treatment.id
                          ? "bg-primary text-primary-foreground"
                          : "bg-white text-gray-700 hover:bg-gray-100 border border-gray-200",
                      )}
                    >
                      {treatment.name}
                    </button>
                  ))}
                </div>
              )}

            {/* Content Area */}
            <div className="flex-1 overflow-y-auto px-6 py-4 min-h-0">
              {loadingItems ? (
                <div
                  role="status"
                  className="flex items-center justify-center py-12"
                >
                  <RiLoader4Line
                    className="animate-spin text-gray-400"
                    size={24}
                    aria-hidden="true"
                  />
                  <span className="sr-only">{tPos("common.loading")}</span>
                </div>
              ) : selectedItemCategory === "products" ? (
                posProducts.length === 0 ? (
                  <div className="text-center text-gray-500 py-12">
                    <div className="text-4xl mb-4" aria-hidden="true">
                    🔍
                  </div>
                    <p className="text-sm">
                      {t("sheet.addItemsDialog.noProductsFound")}
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                    {posProducts.map((product) => {
                      const hasPrice =
                        product.price_gross != null &&
                        Number.isFinite(product.price_gross);
                      const grossPrice = hasPrice
                        ? Math.round(product.price_gross! * 100) / 100
                        : null;
                      const stockQty = product.stock_qty || 0;

                      return (
                        <button
                          key={product.id}
                          type="button"
                          className="block w-full text-left bg-white rounded-lg border border-gray-200 hover:border-primary hover:shadow-md transition-all cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => handleAddProductToCart(product)}
                        >
                          <span
                            aria-hidden="true"
                            className="aspect-square bg-gray-50 rounded-t-lg flex items-center justify-center"
                          >
                            <span className="text-3xl">🛍️</span>
                          </span>
                          <span className="block p-4">
                            <span className="block font-semibold text-sm mb-1 line-clamp-2">
                              {product.name || t("sheet.unnamedProduct")}
                            </span>
                            <span className="block text-xs text-gray-500 mb-2">
                              {product.sku || t("common.notAvailable")}
                            </span>
                            <span className="flex items-center justify-between">
                              <span className="text-lg font-bold text-primary">
                                {grossPrice == null
                                  ? "—"
                                  : `€${grossPrice.toFixed(2)}`}
                              </span>
                              <span className="flex items-center gap-1.5">
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    "w-1.5 h-1.5 rounded-full",
                                    stockQty <= 0
                                      ? "bg-red-500"
                                      : stockQty <= 5
                                        ? "bg-orange-500"
                                        : "bg-green-500",
                                  )}
                                />
                                <span className="sr-only">
                                  {t("sheet.addItemsDialog.stock")}:
                                </span>
                                <span
                                  className={cn(
                                    "text-xs",
                                    stockQty <= 0
                                      ? "text-red-600"
                                      : stockQty <= 5
                                        ? "text-orange-600"
                                        : "text-gray-600",
                                  )}
                                >
                                  {stockQty}
                                </span>
                              </span>
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )
              ) : posServices.length === 0 ? (
                <div className="text-center text-gray-500 py-12">
                  <div className="text-4xl mb-4" aria-hidden="true">
                    🔍
                  </div>
                  <p className="text-sm">
                    {t("sheet.addItemsDialog.noTreatmentsFound")}
                  </p>
                </div>
              ) : (
                <div className="space-y-6">
                  {posServices.map((treatment) => {
                    const hasPriceOptions =
                      treatment.service_variants &&
                      treatment.service_variants.length > 0;
                    if (!hasPriceOptions) return null;

                    return (
                      <div
                        key={treatment.id}
                        ref={(el) => {
                          if (el) {
                            treatmentScrollRefs.current.set(treatment.id, el);
                          } else {
                            treatmentScrollRefs.current.delete(treatment.id);
                          }
                        }}
                        className="scroll-mt-4"
                      >
                        <h3 className="font-semibold text-base text-gray-900 mb-3 px-1">
                          {treatment.name}
                        </h3>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                          {treatment.service_variants?.map((option) => {
                            const grossPrice =
                              Math.round((option.price || 0) * 100) / 100;

                            return (
                              <button
                                key={option.id}
                                type="button"
                                className="block w-full text-left bg-white rounded-lg border border-gray-200 hover:border-primary hover:shadow-md transition-all cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                onClick={() =>
                                  handleAddServiceToCart(treatment, option)
                                }
                              >
                                <span
                                  aria-hidden="true"
                                  className="aspect-square bg-gray-50 rounded-t-lg flex items-center justify-center"
                                >
                                  <span className="text-3xl">💆</span>
                                </span>
                                <span className="block p-4">
                                  <span className="block font-semibold text-sm mb-1 line-clamp-2">
                                    {option.name}
                                  </span>
                                  <span className="block text-xs text-gray-500 mb-2">
                                    {option.duration_in_minutes} min
                                  </span>
                                  <span className="text-lg font-bold text-primary">
                                    €{grossPrice.toFixed(2)}
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </Sheet>
  );
}
